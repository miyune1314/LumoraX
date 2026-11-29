#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use lumorax_protocol::{Asset, AssetKind};
use lumorax_server::{Config, RunningServer, Service};
use serde::Serialize;
use std::{collections::HashSet, path::PathBuf, sync::Mutex};
use tauri::{Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, FilePath};

struct DesktopState {
    service: Service,
    base_url: String,
    token: String,
    dropped: Mutex<HashSet<PathBuf>>,
    server: Mutex<Option<RunningServer>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionInfo {
    base_url: String,
    token: String,
}

#[tauri::command]
fn connection_info(
    window: tauri::Window,
    state: State<'_, DesktopState>,
) -> Result<ConnectionInfo, String> {
    require_main(&window)?;
    Ok(ConnectionInfo {
        base_url: state.base_url.clone(),
        token: state.token.clone(),
    })
}
fn require_main(window: &tauri::Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("该窗口没有桌面控制权限".into());
    }
    Ok(())
}
#[tauri::command]
async fn choose_asset(
    window: tauri::Window,
    app: tauri::AppHandle,
    state: State<'_, DesktopState>,
    kind: AssetKind,
    controller_id: String,
) -> Result<Option<Asset>, String> {
    require_main(&window)?;
    state
        .service
        .verify_controller(&controller_id)
        .await
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let picker = app.dialog().file();
    let picker = if kind == AssetKind::Model {
        picker.add_filter("VRM 1.0", &["vrm"])
    } else {
        picker.add_filter("背景图片", &["png", "jpg", "jpeg", "webp"])
    };
    picker.pick_file(move |file| {
        let _ = tx.send(file);
    });
    let file = rx.await.map_err(|_| "文件选择已取消")?;
    let Some(FilePath::Path(path)) = file else {
        return Ok(None);
    };
    state
        .service
        .verify_controller(&controller_id)
        .await
        .map_err(|e| e.to_string())?;
    state
        .service
        .import_path(&path, kind)
        .await
        .map(Some)
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn import_dropped_asset(
    window: tauri::Window,
    state: State<'_, DesktopState>,
    path: PathBuf,
    kind: AssetKind,
    controller_id: String,
) -> Result<Asset, String> {
    require_main(&window)?;
    state
        .service
        .verify_controller(&controller_id)
        .await
        .map_err(|e| e.to_string())?;
    let allowed = state
        .dropped
        .lock()
        .map_err(|_| "拖拽状态不可用")?
        .remove(&path);
    if !allowed {
        return Err("只能导入本次拖入窗口的文件".into());
    }
    state
        .service
        .import_path(&path, kind)
        .await
        .map_err(|e| e.to_string())
}

fn main() {
    let result = tauri::Builder::default()
        .on_permission_request(|webview, kind| {
            use tauri::webview::{PermissionKind, PermissionResponse};
            let trusted = webview.label() == "main"
                && webview.url().is_ok_and(|url| {
                    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (["http", "https"].contains(&url.scheme())
                            && url.host_str() == Some("tauri.localhost"))
                        || (cfg!(debug_assertions)
                            && url.as_str().starts_with("http://127.0.0.1:5173/"))
                });
            if trusted && matches!(kind, PermissionKind::Camera | PermissionKind::Microphone) {
                PermissionResponse::Allow
            } else {
                PermissionResponse::Deny
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            connection_info,
            choose_asset,
            import_dropped_asset
        ])
        .setup(|app| {
            let mut config = Config::from_env()?;
            config.data_dir = app.path().app_local_data_dir()?;
            if !cfg!(debug_assertions) {
                config.web_dir = app.path().resource_dir()?.join("web");
            } else {
                config.web_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web/dist");
            }
            let server = tauri::async_runtime::block_on(lumorax_server::start(config))?;
            let token = server
                .control_url
                .split("#key=")
                .nth(1)
                .ok_or("控制凭据初始化失败")?
                .to_owned();
            app.manage(DesktopState {
                service: server.service.clone(),
                base_url: server.base_url.clone(),
                token,
                dropped: Mutex::new(HashSet::new()),
                server: Mutex::new(Some(server)),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event
                && let Some(state) = window.app_handle().try_state::<DesktopState>()
                && let Ok(mut allowed) = state.dropped.lock()
            {
                allowed.clear();
                allowed.extend(paths.iter().cloned());
            }
        })
        .build(tauri::generate_context!());
    let app = match result {
        Ok(app) => app,
        Err(error) => {
            eprintln!("LumoraX 启动失败：{error}");
            std::process::exit(1);
        }
    };
    app.run(|app, event| {
        if let tauri::RunEvent::Exit = event
            && let Some(state) = app.try_state::<DesktopState>()
            && let Ok(mut server) = state.server.lock()
            && let Some(server) = server.take()
        {
            tauri::async_runtime::spawn(async move {
                server.shutdown().await;
            });
        }
    });
}
