use super::*;
use crate::socket::valid_frame;
use futures_util::{SinkExt, StreamExt};
use http_body_util::BodyExt;
use image::{DynamicImage, ImageBuffer, ImageFormat, Rgb};
use std::io::Cursor;
use std::time::Duration;
use tower::ServiceExt;

fn config(dir: &FsPath) -> Config {
    Config {
        port: 3939,
        data_dir: dir.to_owned(),
        web_dir: dir.join("web"),
    }
}
fn picture() -> Vec<u8> {
    let image = DynamicImage::ImageRgb8(ImageBuffer::<Rgb<u8>, _>::from_pixel(
        4,
        3,
        Rgb([10, 20, 30]),
    ));
    let mut bytes = Cursor::new(Vec::new());
    image.write_to(&mut bytes, ImageFormat::Png).unwrap();
    bytes.into_inner()
}
async fn owner(service: &Service) -> String {
    let id = Uuid::new_v4().to_string();
    *service.0.controller.lock().await = Some((id.clone(), "test".into()));
    id
}
fn write_request(
    service: &Service,
    id: &str,
    method: Method,
    uri: &str,
    body: Vec<u8>,
) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:3939")
        .header("origin", "http://127.0.0.1:3939")
        .header("authorization", format!("Bearer {}", service.0.token))
        .header("x-controller-id", id)
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap()
}
#[tokio::test]
async fn imported_assets_and_scene_survive_restart() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(config(dir.path())).await.unwrap();
    let asset = service
        .import_bytes(AssetKind::Background, "../photo.png".into(), picture())
        .await
        .unwrap();
    assert_eq!(asset.name, "photo.png");
    let id = owner(&service).await;
    let settings = SceneSettings {
        background_id: Some(asset.id.clone()),
        background_mode: BackgroundMode::Image,
        output_background: true,
        ..Default::default()
    };
    let response = service
        .router()
        .oneshot(write_request(
            &service,
            &id,
            Method::PUT,
            "/api/settings",
            serde_json::to_vec(&settings).unwrap(),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    drop(service);
    let restarted = Service::new(config(dir.path())).await.unwrap();
    let state = restarted.0.project.lock().await.clone();
    assert_eq!(state.assets.len(), 1);
    assert_eq!(state.settings.background_id, Some(asset.id.clone()));
    assert!(state.settings.output_background);
    let response = restarted
        .router()
        .oneshot(
            Request::builder()
                .uri(&asset.url)
                .header("host", "127.0.0.1:3939")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.into_body().collect().await.unwrap().to_bytes(),
        picture()
    );
}
#[tokio::test]
async fn writes_require_ownership_and_reject_cross_origin_requests() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(config(dir.path())).await.unwrap();
    let id = owner(&service).await;
    let body = serde_json::to_vec(&SceneSettings::default()).unwrap();
    let mut request = write_request(&service, &id, Method::PUT, "/api/settings", body.clone());
    request.headers_mut().remove(header::AUTHORIZATION);
    assert_eq!(
        service.router().oneshot(request).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let request = write_request(
        &service,
        "other",
        Method::PUT,
        "/api/settings",
        body.clone(),
    );
    assert_eq!(
        service.router().oneshot(request).await.unwrap().status(),
        StatusCode::CONFLICT
    );
    let mut request = write_request(&service, &id, Method::PUT, "/api/settings", body);
    request.headers_mut().insert(
        header::ORIGIN,
        HeaderValue::from_static("https://other.example"),
    );
    assert_eq!(
        service.router().oneshot(request).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
}
#[tokio::test]
async fn invalid_import_or_selection_keeps_existing_scene() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(config(dir.path())).await.unwrap();
    let asset = service
        .import_bytes(AssetKind::Background, "one.png".into(), picture())
        .await
        .unwrap();
    assert!(
        service
            .import_bytes(AssetKind::Background, "bad.png".into(), b"broken".to_vec())
            .await
            .is_err()
    );
    let id = owner(&service).await;
    let settings = SceneSettings {
        model_id: Some(asset.id.clone()),
        ..Default::default()
    };
    let response = service
        .router()
        .oneshot(write_request(
            &service,
            &id,
            Method::PUT,
            "/api/settings",
            serde_json::to_vec(&settings).unwrap(),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let state = service.0.project.lock().await;
    assert_eq!(state.assets.len(), 1);
    assert!(state.settings.model_id.is_none());
}
#[test]
fn drive_frames_reject_invalid_rotations_and_versions() {
    let mut frame = DriveFrame {
        version: 1,
        session_id: "a".into(),
        sequence: 1,
        timestamp: 1.0,
        mouth: 0.5,
        expressions: Default::default(),
        bones: Default::default(),
        gesture: None,
        gesture_id: 0,
    };
    assert!(valid_frame(&frame, "a"));
    assert!(!valid_frame(&frame, "b"));
    frame.bones.insert("head".into(), [0.0, 0.0, 0.0, 0.0]);
    assert!(!valid_frame(&frame, "a"));
}
type TestSocket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
async fn next_event(socket: &mut TestSocket, kind: &str) -> serde_json::Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let data = socket.next().await.unwrap().unwrap();
            if let tokio_tungstenite::tungstenite::Message::Text(text) = data {
                let event: serde_json::Value = serde_json::from_str(&text).unwrap();
                if event["type"] == kind {
                    return event;
                }
            }
        }
    })
    .await
    .expect("expected websocket event")
}
async fn authenticate(socket: &mut TestSocket, token: &str, id: &str, takeover: bool) {
    let data = serde_json::json!({"type":"authenticate","data":{"token":token,"controllerId":id,"takeover":takeover}});
    socket
        .send(tokio_tungstenite::tungstenite::Message::Text(
            data.to_string().into(),
        ))
        .await
        .unwrap();
    next_event(socket, "authenticated").await;
}
async fn send_frame(socket: &mut TestSocket, id: &str, sequence: u32, mouth: f32) {
    let data = serde_json::json!({"type":"frame","data":{"version":1,"sessionId":id,"sequence":sequence,"timestamp":1,"mouth":mouth,"expressions":{},"bones":{},"gesture":null,"gestureId":0}});
    socket
        .send(tokio_tungstenite::tungstenite::Message::Text(
            data.to_string().into(),
        ))
        .await
        .unwrap();
}
#[tokio::test]
async fn websocket_takeover_reconnect_and_shutdown() {
    let dir = tempfile::tempdir().unwrap();
    let mut config = config(dir.path());
    config.port = 0;
    let server = start(config).await.unwrap();
    let url = format!("{}/api/ws", server.base_url.replace("http", "ws"));
    let (mut a, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    assert_eq!(next_event(&mut a, "snapshot").await["data"]["version"], 1);
    let a_id = Uuid::new_v4().to_string();
    let b_id = Uuid::new_v4().to_string();
    authenticate(&mut a, &server.service.0.token, &a_id, false).await;
    send_frame(&mut a, &a_id, 100, 0.3).await;
    assert_eq!(next_event(&mut a, "frame").await["data"]["sequence"], 100);
    let (mut b, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    next_event(&mut b, "snapshot").await;
    assert_eq!(next_event(&mut b, "controller").await["data"], a_id);
    authenticate(&mut b, &server.service.0.token, &b_id, false).await;
    assert!(server.service.verify_controller(&b_id).await.is_err());
    authenticate(&mut b, &server.service.0.token, &b_id, true).await;
    assert_eq!(next_event(&mut a, "controller").await["data"], b_id);
    assert!(server.service.verify_controller(&a_id).await.is_err());
    send_frame(&mut a, &a_id, 101, 0.9).await;
    send_frame(&mut b, &b_id, 1, 0.6).await;
    let frame = next_event(&mut a, "frame").await;
    assert_eq!(frame["data"]["sessionId"], b_id);
    // Taking back the same connection must restart sequence validation.
    authenticate(&mut a, &server.service.0.token, &a_id, true).await;
    tokio::time::sleep(Duration::from_millis(16)).await;
    send_frame(&mut a, &a_id, 1, 0.1).await;
    assert_eq!(next_event(&mut a, "frame").await["data"]["sequence"], 1);
    let (mut output, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    next_event(&mut output, "snapshot").await;
    assert_eq!(next_event(&mut output, "controller").await["data"], a_id);
    let frame = next_event(&mut output, "frame").await;
    assert_eq!(frame["data"]["sequence"], 1);
    tokio::time::timeout(Duration::from_secs(5), server.shutdown())
        .await
        .expect("shutdown must close websocket sessions");
}
