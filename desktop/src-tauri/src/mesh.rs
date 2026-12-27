// Транспорт для зашифрованных пакетов MUSICH Mesh. Нет доступа к файлам и API сервера.
// Открывается только по запросу пользователя и только на частном IPv4-адресе.
use serde::Serialize;
use mdns_sd::{ServiceDaemon, ServiceInfo};
use std::collections::HashMap;
use std::net::ToSocketAddrs;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Semaphore};
use tokio::time::timeout;

type Replies = Arc<Mutex<HashMap<String, oneshot::Sender<String>>>>;

#[derive(Default)]
pub struct Listener {
    task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    replies: Replies,
    announcement: Mutex<Option<ServiceDaemon>>,
}

#[derive(Serialize, Clone)]
pub struct Request {
    id: String,
    body: String,
}

#[tauri::command]
pub fn mesh_stop(state: State<'_, Listener>) {
    if let Some(service) = state.announcement.lock().unwrap().take() { let _ = service.shutdown(); }
    if let Some(task) = state.task.lock().unwrap().take() {
        task.abort();
    }
    state.replies.lock().unwrap().clear();
}

#[tauri::command]
pub fn mesh_reply(state: State<'_, Listener>, id: String, body: String) {
    if let Some(sender) = state.replies.lock().unwrap().remove(&id) {
        let _ = sender.send(body);
    }
}

#[tauri::command]
pub async fn mesh_listen(state: State<'_, Listener>, on_request: Channel<Request>, node: String) -> Result<String, String> {
    if !node.starts_with("mesh-") || node.len() != 41 || !node.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return Err("Invalid node".into());
    }
    let host = gethostname::gethostname().to_string_lossy().to_string();
    let addr = (host.as_str(), 2291).to_socket_addrs().map_err(|e| e.to_string())?
        .find(|a| matches!(a.ip(), std::net::IpAddr::V4(ip) if ip.is_private()))
        .ok_or("LAN unavailable")?;
    let tcp = TcpListener::bind(addr).await.map_err(|e| e.to_string())?;
    // В объявлении только открытый номер узла. Ключ и название библиотеки не передаются.
    let ip = addr.ip().to_string();
    let props = [("node", node.as_str()), ("addr", ip.as_str()), ("name", "MUSICH Mesh")];
    if let Ok(service) = ServiceDaemon::new() {
        if let Ok(info) = ServiceInfo::new("_musich._tcp.local.", &node, &format!("{}.local.", node),
            ip.as_str(), addr.port(), &props[..]) {
            if service.register(info).is_ok() { *state.announcement.lock().unwrap() = Some(service); }
        }
    }
    let replies = state.replies.clone();
    let slots = Arc::new(Semaphore::new(8));
    let task = tokio::spawn(async move {
        while let Ok((socket, from)) = tcp.accept().await {
            if !matches!(from.ip(), std::net::IpAddr::V4(ip) if ip.is_private()) { continue; }
            let Ok(slot) = slots.clone().try_acquire_owned() else { continue };
            let channel = on_request.clone();
            let pending = replies.clone();
            tokio::spawn(async move {
                let _slot = slot;
                let id = uuid::Uuid::new_v4().to_string();
                let _ = timeout(Duration::from_secs(5), serve(socket, &channel, &pending, &id)).await;
                pending.lock().unwrap().remove(&id);
            });
        }
    });
    if let Some(previous) = state.task.lock().unwrap().replace(task) { previous.abort(); }
    Ok(addr.ip().to_string())
}

async fn serve(mut socket: TcpStream, channel: &Channel<Request>, replies: &Replies, id: &str) -> Option<()> {
    let mut buf = vec![0u8; 8192];
    let mut used = 0;
    let (offset, length) = loop {
        let n = socket.read(&mut buf[used..]).await.ok()?;
        if n == 0 { return None; }
        used += n;
        let mut headers = [httparse::EMPTY_HEADER; 48];
        let mut req = httparse::Request::new(&mut headers);
        let httparse::Status::Complete(offset) = req.parse(&buf[..used]).ok()? else { continue };
        if req.path != Some("/mesh/v1") || req.method != Some("POST") { return None; }
        let mut lengths = req.headers.iter().filter(|h| h.name.eq_ignore_ascii_case("content-length"));
        let len = std::str::from_utf8(lengths.next()?.value).ok()?.parse::<usize>().ok()?;
        if lengths.next().is_some() || !(32..=1572864).contains(&len)
            || req.headers.iter().any(|h| h.name.eq_ignore_ascii_case("transfer-encoding")) { return None; }
        break (offset, len);
    };
    if used > offset + length { return None; }
    buf.resize(offset + length, 0);
    socket.read_exact(&mut buf[used..]).await.ok()?;
    let body = std::str::from_utf8(&buf[offset..]).ok()?.to_owned();
    let (tx, rx) = oneshot::channel();
    replies.lock().unwrap().insert(id.to_owned(), tx);
    channel.send(Request { id: id.to_owned(), body }).ok()?;
    let answer = rx.await.ok()?;
    let status = if answer.is_empty() { "403 Forbidden" } else { "200 OK" };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", answer.len());
    socket.write_all(head.as_bytes()).await.ok()?;
    socket.write_all(answer.as_bytes()).await.ok()?;
    Some(())
}
