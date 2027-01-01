use super::*;
use std::path::Path;
#[derive(Default, Serialize, Deserialize)]
pub(super) struct Outbox {
    #[serde(skip)]
    known: std::collections::HashSet<(String, u64)>,
    marks: Vec<(String, u64, Option<String>)>,
    sessions: Vec<Value>,
}
impl Outbox {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }
    pub fn bookmark(&mut self, id: String, time: u64, title: Option<String>) {
        self.marks.retain(|(key, t, _)| key != &id || *t != time);
        self.marks.push((id, time, title));
    }
    pub fn overlay(&mut self, c: &mut Catalog) {
        self.known = c
            .bookmarks
            .iter()
            .map(|(i, _, t)| (c.items[*i].id.clone(), *t as u64))
            .collect();
        for (id, t, title) in &self.marks {
            if let Some(i) = c.items.iter().position(|b| &b.id == id) {
                c.bookmarks
                    .retain(|(j, _, time)| *j != i || *time as u64 != *t);
                if let Some(name) = title {
                    c.bookmarks.push((i, name.clone(), *t as f64))
                }
            }
        }
    }
    pub fn listen(&mut self, id: &str, title: &str, author: &str, t: f64, d: f64, seconds: f64) {
        if seconds <= 0. {
            return;
        }
        let now = chrono::Utc::now().timestamp_millis();
        let (parent, episode) = id.split_once('/').map_or((id, None), |(b, e)| (b, Some(e)));
        self.sessions.push(json!({"id":uuid::Uuid::new_v4().to_string(),"libraryItemId":parent,"episodeId":episode,"mediaType":if episode.is_some(){"podcast"}else{"book"},"displayTitle":title,"displayAuthor":author,"playMethod":3,"mediaPlayer":"html5","updatedAt":now,"startedAt":now-(seconds*1000.)as i64,"timeListening":seconds,"currentTime":t,"duration":d,"startTime":(t-seconds).max(0.)}));
    }
    pub async fn flush(&mut self, client: &ClientHandle, path: &Path, offline: bool) -> Result<()> {
        if self.sessions.is_empty() && self.marks.is_empty() {
            return Ok(());
        }
        store(path, self)?;
        if offline {
            return Ok(());
        }
        while let Some((id, t, title)) = self.marks.last() {
            if !safe(id) {
                return Err("Invalid bookmark".into());
            }
            let key = (id.clone(), *t);
            let known = self.known.contains(&key);
            if let Some(title) = title {
                client
                    .api(
                        if known { Method::PATCH } else { Method::POST },
                        &format!("/api/me/item/{id}/bookmark"),
                        json!({"time":t,"title":title}),
                    )
                    .await?;
                self.known.insert(key);
            } else if known {
                client
                    .api(
                        Method::DELETE,
                        &format!("/api/me/item/{id}/bookmark/{t}"),
                        Value::Null,
                    )
                    .await?;
                self.known.remove(&key);
            }
            self.marks.pop();
            store(path, self)?;
        }
        while !self.sessions.is_empty() {
            let n = self.sessions.len();
            let records = self.sessions.iter().rev().take(25).collect::<Vec<_>>();
            let data=client.api(Method::POST,"/api/session/local-all",json!({"deviceInfo":{"deviceId":client.account().await,"clientName":"Sonora","clientVersion":env!("CARGO_PKG_VERSION"),"deviceName":"Windows"},"sessions":records})).await?;
            self.sessions.retain(|s| {
                !data["results"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|r| r["id"] == s["id"] && r["success"] == true)
            });
            if self.sessions.len() == n {
                return Err("Listening history saved locally".into());
            }
            store(path, self)?;
        }
        Ok(())
    }
}
