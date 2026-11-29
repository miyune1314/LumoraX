use crate::Service;
use axum::{
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use lumorax_protocol::*;
use std::time::{Duration, Instant};
use tokio::sync::broadcast;
use uuid::Uuid;

pub(crate) async fn socket_upgrade(
    State(service): State<Service>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.max_message_size(64 * 1024)
        .on_upgrade(move |socket| socket_session(service, socket))
}
pub(crate) fn valid_frame(frame: &DriveFrame, id: &str) -> bool {
    frame.version == 1
        && frame.session_id == id
        && frame.timestamp.is_finite()
        && frame.mouth.is_finite()
        && (0.0..=1.0).contains(&frame.mouth)
        && frame.expressions.len() <= 32
        && frame.bones.len() <= 64
        && frame
            .expressions
            .iter()
            .all(|(k, v)| k.len() < 80 && v.is_finite() && (0.0..=1.0).contains(v))
        && frame.bones.iter().all(|(k, q)| {
            k.len() < 80 && q.iter().all(|v| v.is_finite()) && {
                let n: f32 = q.iter().map(|v| v * v).sum();
                (0.9..=1.1).contains(&n)
            }
        })
        && frame
            .gesture
            .as_deref()
            .is_none_or(|g| ["wave", "greet", "none"].contains(&g))
}
async fn socket_session(service: Service, socket: WebSocket) {
    let connection = Uuid::new_v4().to_string();
    let (mut tx, mut rx) = socket.split();
    let mut events = service.0.events.subscribe();
    let mut frames = service.0.recent.subscribe();
    let mut shutting_down = service.0.shutting_down.subscribe();
    let mut id: Option<String> = None;
    let initial = service.0.project.lock().await.clone();
    let controller = service
        .0
        .controller
        .lock()
        .await
        .as_ref()
        .map(|(id, _)| id.clone());
    let mut pending = vec![
        ServerEvent::Snapshot(initial),
        ServerEvent::Controller(controller),
    ];
    if let Some((frame, time)) = frames.borrow().as_ref()
        && time.elapsed() < Duration::from_millis(500)
    {
        pending.push(ServerEvent::Frame(frame.clone()));
    }
    for event in pending {
        if tx
            .send(Message::Text(serde_json::to_string(&event).unwrap().into()))
            .await
            .is_err()
        {
            return;
        }
    }
    let mut last_sequence = None;
    let mut last_frame = Instant::now() - Duration::from_secs(1);
    loop {
        tokio::select! {
            _ = shutting_down.changed() => break,
            incoming = rx.next() => {
                let text = match incoming {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break,
                };
                let message = match serde_json::from_str::<ClientMessage>(&text) { Ok(v) => v, Err(_) => continue };
                match message {
                    ClientMessage::Authenticate(auth) => {
                        if auth.token != service.0.token || Uuid::parse_str(&auth.controller_id).is_err() { let _ = tx.send(Message::Text(serde_json::to_string(&ServerEvent::Error("控制凭据无效，请重新打开启动时的控制地址".into())).unwrap().into())).await; continue; }
                        id = Some(auth.controller_id.clone());
                        let mut owner = service.0.controller.lock().await;
                        if owner.is_none() || auth.takeover || owner.as_ref().is_some_and(|(current, _)| current == &auth.controller_id) {
                            *owner = Some((auth.controller_id.clone(), connection.clone()));
                            last_sequence = None;
                            service.0.recent.send_replace(None);
                            let _ = service.0.events.send(ServerEvent::Controller(Some(auth.controller_id)));
                            let _ = service.0.events.send(ServerEvent::Snapshot(service.0.project.lock().await.clone()));
                        }
                        let _ = tx.send(Message::Text(serde_json::to_string(&ServerEvent::Authenticated).unwrap().into())).await;
                    }
                    ClientMessage::Frame(frame) => {
                        if let Some(ref id) = id {
                            let owns = service.0.controller.lock().await.as_ref().is_some_and(|(owner, conn)| owner == id && conn == &connection);
                            if owns && valid_frame(&frame, id) && last_sequence.is_none_or(|seq| frame.sequence > seq) && last_frame.elapsed() >= Duration::from_millis(14) {
                                last_sequence = Some(frame.sequence); last_frame = Instant::now();
                                service.0.recent.send_replace(Some((frame, last_frame)));
                            }
                        }
                    }
                }
            }
            changed = frames.changed() => {
                if changed.is_err() { break; }
                let recent = frames.borrow_and_update().clone();
                if let Some((frame, time)) = recent && time.elapsed() < Duration::from_millis(400)
                    && tx.send(Message::Text(serde_json::to_string(&ServerEvent::Frame(frame)).unwrap().into())).await.is_err() { break; }
            }
            event = events.recv() => {
                let event = match event {
                    Ok(event) => event,
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        events = service.0.events.subscribe();
                        let controller = service.0.controller.lock().await.as_ref().map(|(id, _)| id.clone());
                        if tx.send(Message::Text(serde_json::to_string(&ServerEvent::Controller(controller)).unwrap().into())).await.is_err() { break; }
                        ServerEvent::Snapshot(service.0.project.lock().await.clone())
                    }
                    Err(_) => break,
                };
                if tx.send(Message::Text(serde_json::to_string(&event).unwrap().into())).await.is_err() { break; }
            }
        }
    }
    let mut owner = service.0.controller.lock().await;
    if owner.as_ref().is_some_and(|(_, conn)| conn == &connection) {
        *owner = None;
        service.0.recent.send_replace(None);
        let _ = service.0.events.send(ServerEvent::Controller(None));
    }
}
