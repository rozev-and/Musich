use futures_util::StreamExt;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Mutex, LazyLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, ipc::Channel};
use tokio::io::AsyncWriteExt;

static RUNNING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);
fn paths(app: &AppHandle, id: &str) -> Result<(PathBuf, PathBuf),String> {
    let key = uuid::Uuid::parse_str(id).map_err(|_| "id")?.to_string();
    let dir = app.path().download_dir().map_err(|_| "disk")?;
    Ok((dir.join(format!("MUSICH-{key}.part")),dir.join(format!("MUSICH-{key}.zip"))))
}

#[tauri::command]
pub fn cancel_export(app: AppHandle, id: String) -> Result<(), String> {
    let (part,_) = paths(&app,&id)?;
    RUNNING.lock().unwrap().remove(&id);
    let _ = std::fs::remove_file(part);
    Ok(())
}

#[tauri::command]
pub async fn download_export(app: AppHandle, id: String, url: String, token: String, size: u64,
    progress: Channel<u64>) -> Result<String, String> {
    let (part,dest) = paths(&app,&id)?;
    if dest.exists() { return Err("exists".into()); }
    if !RUNNING.lock().unwrap().insert(id.clone()) { return Err("busy".into()); }
    let result: Result<(),String> = async {
        let start = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
        if start > size { return Err("size".into()); }
        if fs2::available_space(dest.parent().unwrap()).map_err(|_| "disk")? < size-start {
            return Err("space".into());
        }
        let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(30)).redirect(reqwest::redirect::Policy::none())
            .build().map_err(|_| "network")?;
        let _ = progress.send(start);
        if start < size {
            let response = client.get(url).bearer_auth(token)
                .header("Range",format!("bytes={start}-")).header("If-Range",format!("\"{id}\""))
                .send().await.map_err(|_| "network")?;
            if response.status()!=206 || response.content_length()!=Some(size-start) ||
                response.headers().get("content-range").and_then(|v| v.to_str().ok())!=Some(format!("bytes {start}-{}/{size}",size-1).as_str()) {
                return Err("range".into());
            }
            let mut out = tokio::fs::OpenOptions::new().create(true).append(true).open(&part).await.map_err(|_| "disk")?;
            let mut data = response.bytes_stream();
            let mut last = Instant::now();
            let mut offset = start;
            while let Some(chunk) = data.next().await {
                if !RUNNING.lock().unwrap().contains(&id) { return Err("cancel".into()); }
                let chunk = chunk.map_err(|_| "network")?;
                out.write_all(&chunk).await.map_err(|_| "disk")?;
                offset += chunk.len() as u64;
                if last.elapsed() > Duration::from_millis(300) {
                    let _ = progress.send(offset);
                    last = Instant::now();
                }
            }
            out.flush().await.map_err(|_| "disk")?;
            if offset != size { return Err("network".into()); }
        }
        if !RUNNING.lock().unwrap().contains(&id) { return Err("cancel".into()); }
        tokio::fs::rename(&part,&dest).await.map_err(|_| "disk")?;
        Ok(())
    }.await;
    if !RUNNING.lock().unwrap().remove(&id) { let _ = tokio::fs::remove_file(&part).await; }
    result.map(|_|dest.to_string_lossy().to_string())
}
