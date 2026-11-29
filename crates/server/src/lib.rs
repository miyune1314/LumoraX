mod assets;
mod socket;

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, HeaderValue, Method, Request, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use directories::ProjectDirs;
use lumorax_protocol::*;
use serde::Deserialize;
use std::{
    path::{Path as FsPath, PathBuf},
    sync::Arc,
    time::Instant,
};
use tokio::{
    net::TcpListener,
    sync::{Mutex, broadcast, oneshot, watch},
    task::JoinHandle,
};
use tower_http::services::{ServeDir, ServeFile};
use uuid::Uuid;

#[derive(Clone)]
pub struct Config {
    pub port: u16,
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Result<Self, Box<dyn std::error::Error>> {
        let default_data = ProjectDirs::from("org", "lumorax", "LumoraX")
            .ok_or("找不到用户数据目录")?
            .data_local_dir()
            .to_path_buf();
        Ok(Self {
            port: std::env::var("LUMORAX_PORT")
                .unwrap_or_else(|_| "3939".into())
                .parse()?,
            data_dir: std::env::var_os("LUMORAX_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or(default_data),
            web_dir: std::env::var_os("LUMORAX_WEB_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("apps/web/dist")),
        })
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(String),
    #[error("需要控制权限，请使用启动时显示的控制地址")]
    Unauthorized,
    #[error("控制权已被其他页面接管")]
    NotController,
    #[error("找不到资源")]
    NotFound,
    #[error("本地存储失败：{0}")]
    Io(#[from] std::io::Error),
    #[error("配置数据损坏：{0}")]
    Json(#[from] serde_json::Error),
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::NotController => StatusCode::CONFLICT,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Invalid(_) => StatusCode::BAD_REQUEST,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        if status.is_server_error() {
            eprintln!("{self}");
        }
        let text = if status.is_server_error() {
            "本地数据读写失败，请检查磁盘空间和目录权限".into()
        } else {
            self.to_string()
        };
        (status, Json(serde_json::json!({"error":text}))).into_response()
    }
}

#[derive(Clone)]
pub struct Service(Arc<Inner>);
struct Inner {
    config: Config,
    token: String,
    project: Mutex<ProjectState>,
    controller: Mutex<Option<(String, String)>>,
    recent: watch::Sender<Option<(DriveFrame, Instant)>>,
    events: broadcast::Sender<ServerEvent>,
    shutting_down: watch::Sender<bool>,
}

pub struct RunningServer {
    pub base_url: String,
    pub control_url: String,
    pub service: Service,
    stop: oneshot::Sender<()>,
    task: JoinHandle<std::io::Result<()>>,
}
impl RunningServer {
    pub async fn shutdown(self) {
        self.service.0.shutting_down.send_replace(true);
        let _ = self.stop.send(());
        let _ = self.task.await;
    }
}

pub async fn start(mut config: Config) -> Result<RunningServer, Box<dyn std::error::Error>> {
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, config.port))
        .await
        .map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!(
                    "无法监听 127.0.0.1:{}，请检查端口占用或设置 LUMORAX_PORT：{e}",
                    config.port
                ),
            )
        })?;
    config.port = listener.local_addr()?.port();
    let service = Service::new(config).await?;
    let base_url = format!("http://127.0.0.1:{}", service.0.config.port);
    let control_url = format!("{base_url}/#key={}", service.0.token);
    let router = service.router();
    let (stop, done) = oneshot::channel();
    let task = tokio::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = done.await;
            })
            .await
    });
    Ok(RunningServer {
        base_url,
        control_url,
        service,
        stop,
        task,
    })
}

impl Service {
    async fn new(config: Config) -> Result<Self, Error> {
        tokio::fs::create_dir_all(config.data_dir.join("assets")).await?;
        let project = match tokio::fs::read(config.data_dir.join("project.json")).await {
            Ok(data) => {
                let project: ProjectState = serde_json::from_slice(&data)?;
                if project.version != 1 {
                    return Err(Error::Invalid(
                        "项目版本不受支持，请使用匹配的 LumoraX 版本".into(),
                    ));
                }
                assets::validate_settings(&project.settings).map_err(Error::Invalid)?;
                project
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => ProjectState::default(),
            Err(e) => return Err(e.into()),
        };
        let (events, _) = broadcast::channel(64);
        let (recent, _) = watch::channel(None);
        let (shutting_down, _) = watch::channel(false);
        Ok(Self(Arc::new(Inner {
            config,
            token: Uuid::new_v4().to_string(),
            project: Mutex::new(project),
            controller: Mutex::new(None),
            recent,
            events,
            shutting_down,
        })))
    }
    pub fn router(&self) -> Router {
        let web_dir = self.0.config.web_dir.clone();
        Router::new()
            .route("/api/state", get(snapshot))
            .route("/api/settings", put(update_settings))
            .route("/api/assets", post(upload_asset))
            .route("/api/assets/{id}", get(asset_file).delete(remove_asset))
            .route("/api/ws", get(socket::socket_upgrade))
            .fallback_service(
                ServeDir::new(&web_dir).fallback(ServeFile::new(web_dir.join("index.html"))),
            )
            .layer(DefaultBodyLimit::max(128 * 1024 * 1024))
            .layer(middleware::from_fn_with_state(self.clone(), guard))
            .with_state(self.clone())
    }
    async fn save(&self, project: &ProjectState) -> Result<(), Error> {
        let content = serde_json::to_vec_pretty(project)?;
        let directory = self.0.config.data_dir.clone();
        tokio::task::spawn_blocking(move || -> Result<(), std::io::Error> {
            use std::io::Write;
            let mut file = tempfile::NamedTempFile::new_in(&directory)?;
            file.write_all(&content)?;
            file.as_file().sync_all()?;
            file.persist(directory.join("project.json"))
                .map_err(|e| e.error)?;
            Ok(())
        })
        .await
        .map_err(|e| Error::Invalid(e.to_string()))??;
        Ok(())
    }
    async fn authorize(&self, headers: &HeaderMap) -> Result<(), Error> {
        let token = headers
            .get(header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok());
        if token != Some(&format!("Bearer {}", self.0.token)) {
            return Err(Error::Unauthorized);
        }
        let controller = headers.get("x-controller-id").and_then(|h| h.to_str().ok());
        if self
            .0
            .controller
            .lock()
            .await
            .as_ref()
            .map(|(id, _)| id.as_str())
            != controller
            || controller.is_none()
        {
            return Err(Error::NotController);
        }
        Ok(())
    }
    pub async fn verify_controller(&self, id: &str) -> Result<(), Error> {
        if self
            .0
            .controller
            .lock()
            .await
            .as_ref()
            .is_some_and(|(owner, _)| owner == id)
        {
            Ok(())
        } else {
            Err(Error::NotController)
        }
    }
    pub async fn import_bytes(
        &self,
        kind: AssetKind,
        name: String,
        bytes: Vec<u8>,
    ) -> Result<Asset, Error> {
        if bytes.len() > 128 * 1024 * 1024 {
            return Err(Error::Invalid("模型不能超过 128 MiB".into()));
        }
        let kind_copy = kind.clone();
        let (info, bytes) = tokio::task::spawn_blocking(move || {
            assets::inspect(&kind_copy, &bytes).map(|info| (info, bytes))
        })
        .await
        .map_err(|e| Error::Invalid(e.to_string()))?
        .map_err(Error::Invalid)?;
        let id = format!("{}.{}", Uuid::new_v4(), info.extension);
        let name = name
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("未命名")
            .chars()
            .take(200)
            .collect();
        let asset = Asset {
            id: id.clone(),
            name,
            kind,
            mime: info.mime.into(),
            url: format!("/api/assets/{id}"),
            width: info.width,
            height: info.height,
            author: info.author,
            license: info.license,
        };
        let path = self.0.config.data_dir.join("assets").join(&id);
        tokio::fs::write(&path, bytes).await?;
        let mut current = self.0.project.lock().await;
        let mut next = current.clone();
        next.assets.push(asset.clone());
        if let Err(error) = self.save(&next).await {
            let _ = tokio::fs::remove_file(path).await;
            return Err(error);
        }
        *current = next;
        let _ = self.0.events.send(ServerEvent::Snapshot(current.clone()));
        Ok(asset)
    }
    pub async fn import_path(&self, path: &FsPath, kind: AssetKind) -> Result<Asset, Error> {
        let meta = tokio::fs::metadata(path).await?;
        if !meta.is_file() || meta.len() > 128 * 1024 * 1024 {
            return Err(Error::Invalid("所选文件无效或超过 128 MiB".into()));
        }
        self.import_bytes(
            kind,
            path.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
            tokio::fs::read(path).await?,
        )
        .await
    }
}

async fn guard(State(service): State<Service>, request: Request<Body>, next: Next) -> Response {
    let expected = format!("127.0.0.1:{}", service.0.config.port);
    if request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        != Some(expected.as_str())
    {
        return (StatusCode::FORBIDDEN, "不允许的 Host").into_response();
    }
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let own_origin = format!("http://{expected}");
    if let Some(ref origin) = origin
        && ![
            own_origin.as_str(),
            "http://127.0.0.1:5173",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ]
        .contains(&origin.as_str())
    {
        return (StatusCode::FORBIDDEN, "不允许的 Origin").into_response();
    }
    let preflight = request.method() == Method::OPTIONS;
    let mut response = if preflight {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(request).await
    };
    let headers = response.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Some(origin) = origin {
        if let Ok(value) = HeaderValue::from_str(&origin) {
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
        }
        headers.insert(header::VARY, HeaderValue::from_static("Origin"));
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("authorization, content-type, x-controller-id"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, PUT, DELETE, OPTIONS"),
        );
    }
    response
}
async fn snapshot(State(service): State<Service>) -> Json<ProjectState> {
    Json(service.0.project.lock().await.clone())
}

async fn update_settings(
    State(service): State<Service>,
    headers: HeaderMap,
    Json(settings): Json<SceneSettings>,
) -> Result<Json<ProjectState>, Error> {
    service.authorize(&headers).await?;
    assets::validate_settings(&settings).map_err(Error::Invalid)?;
    let mut current = service.0.project.lock().await;
    for (id, kind) in [
        (&settings.model_id, AssetKind::Model),
        (&settings.background_id, AssetKind::Background),
    ] {
        if let Some(id) = id
            && !current.assets.iter().any(|a| &a.id == id && a.kind == kind)
        {
            return Err(Error::Invalid("选择的资源不存在或类型错误".into()));
        }
    }
    let mut next = current.clone();
    next.settings = settings;
    service.save(&next).await?;
    *current = next;
    let _ = service
        .0
        .events
        .send(ServerEvent::Snapshot(current.clone()));
    Ok(Json(current.clone()))
}
#[derive(Deserialize)]
struct Upload {
    kind: AssetKind,
    name: String,
}
async fn upload_asset(
    State(service): State<Service>,
    headers: HeaderMap,
    Query(query): Query<Upload>,
    body: Bytes,
) -> Result<Json<Asset>, Error> {
    service.authorize(&headers).await?;
    Ok(Json(
        service
            .import_bytes(query.kind, query.name, body.to_vec())
            .await?,
    ))
}
async fn asset_file(
    State(service): State<Service>,
    Path(id): Path<String>,
) -> Result<Response, Error> {
    let project = service.0.project.lock().await;
    let asset = project
        .assets
        .iter()
        .find(|a| a.id == id)
        .ok_or(Error::NotFound)?
        .clone();
    drop(project);
    let bytes = tokio::fs::read(service.0.config.data_dir.join("assets").join(&asset.id))
        .await
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                Error::NotFound
            } else {
                Error::Io(e)
            }
        })?;
    Ok(([(header::CONTENT_TYPE, asset.mime)], bytes).into_response())
}
async fn remove_asset(
    State(service): State<Service>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, Error> {
    service.authorize(&headers).await?;
    let mut current = service.0.project.lock().await;
    if !current.assets.iter().any(|a| a.id == id) {
        return Err(Error::NotFound);
    }
    let mut next = current.clone();
    next.assets.retain(|a| a.id != id);
    if next.settings.model_id.as_ref() == Some(&id) {
        next.settings.model_id = None;
    }
    if next.settings.background_id.as_ref() == Some(&id) {
        next.settings.background_id = None;
        next.settings.background_mode = BackgroundMode::Transparent;
    }
    service.save(&next).await?;
    *current = next;
    let _ = service
        .0
        .events
        .send(ServerEvent::Snapshot(current.clone()));
    drop(current);
    if let Err(e) = tokio::fs::remove_file(service.0.config.data_dir.join("assets").join(id)).await
    {
        eprintln!("移除资源文件失败：{e}");
    }
    Ok(StatusCode::NO_CONTENT)
}
#[cfg(test)]
mod tests;
