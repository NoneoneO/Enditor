use crate::lsp::transport::{read_lsp_message, write_lsp_message};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::BufReader;
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LspConfigFile {
    pub servers: HashMap<String, LspServerSpec>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LspServerSpec {
    pub extensions: Vec<String>,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub settings: Value,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspStatusItem {
    pub language: String,
    pub running: bool,
    pub command: String,
    pub error: Option<String>,
}

struct RunningServer {
    _child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
    pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Value>>>>,
}

pub struct LspManager {
    config_path: PathBuf,
    servers: Mutex<HashMap<String, RunningServer>>,
    errors: Mutex<HashMap<String, String>>,
    next_id: AtomicI64,
}

impl LspManager {
    pub fn new(config_path: PathBuf) -> Self {
        Self {
            config_path,
            servers: Mutex::new(HashMap::new()),
            errors: Mutex::new(HashMap::new()),
            next_id: AtomicI64::new(1),
        }
    }

    fn load_config(&self) -> LspConfigFile {
        std::fs::read_to_string(&self.config_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(LspConfigFile {
                servers: HashMap::new(),
            })
    }

    pub async fn ensure_server(&self, app: &AppHandle, language: &str) -> Result<(), String> {
        {
            let guard = self.servers.lock().await;
            if guard.contains_key(language) {
                return Ok(());
            }
        }

        let cfg = self.load_config();
        let spec = cfg
            .servers
            .get(language)
            .cloned()
            .ok_or_else(|| format!("未配置语言 {} 的 LSP 服务", language))?;

        let mut cmd = Command::new(&spec.command);
        cmd.args(&spec.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let msg = format!("无法启动 {} ({})", spec.command, e);
                self.errors.lock().await.insert(language.to_string(), msg.clone());
                return Err(msg);
            }
        };

        let stdin = child.stdin.take().ok_or("无法获取 LSP stdin")?;
        let stdout = child.stdout.take().ok_or("无法获取 LSP stdout")?;
        let stdin_arc = Arc::new(Mutex::new(stdin));
        let pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        let app_clone = app.clone();
        let pending_clone = pending.clone();
        let lang_name = language.to_string();

        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            while let Ok(Some(msg)) = read_lsp_message(&mut reader).await {
                if let Some(id) = msg.get("id").and_then(|v| v.as_i64()) {
                    if let Some(tx) = pending_clone.lock().await.remove(&id) {
                        let _ = tx.send(msg);
                    }
                } else if let Some(method) = msg.get("method").and_then(|v| v.as_str()) {
                    if method == "textDocument/publishDiagnostics" {
                        let _ = app_clone.emit(
                            "lsp://diagnostics",
                            json!({
                                "language": lang_name,
                                "params": msg.get("params").cloned().unwrap_or(Value::Null),
                            }),
                        );
                    }
                }
            }
        });

        {
            let mut guard = self.servers.lock().await;
            guard.insert(
                language.to_string(),
                RunningServer {
                    _child: child,
                    stdin: stdin_arc,
                    pending,
                },
            );
            self.errors.lock().await.remove(language);
        }

        // Standard LSP initialize handshake
        let _ = self
            .send_request(
                language,
                "initialize",
                json!({
                    "processId": std::process::id(),
                    "rootUri": null,
                    "capabilities": {
                        "textDocument": {
                            "publishDiagnostics": { "relatedInformation": true },
                            "completion": { "completionItem": { "snippetSupport": false } },
                            "hover": { "contentFormat": ["markdown", "plaintext"] }
                        }
                    }
                }),
            )
            .await;

        let _ = self.send_notification(language, "initialized", json!({})).await;

        if !spec.settings.is_null() {
            let _ = self
                .send_notification(
                    language,
                    "workspace/didChangeConfiguration",
                    json!({ "settings": spec.settings }),
                )
                .await;
        }

        Ok(())
    }

    pub async fn send_notification(
        &self,
        language: &str,
        method: &str,
        params: Value,
    ) -> Result<(), String> {
        let stdin_arc = {
            let guard = self.servers.lock().await;
            guard
                .get(language)
                .map(|s| s.stdin.clone())
                .ok_or_else(|| format!("LSP {} 未运行", language))?
        };
        let payload = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        });
        let mut stdin = stdin_arc.lock().await;
        write_lsp_message(&mut stdin, &payload).await
    }

    pub async fn send_request(
        &self,
        language: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, String> {
        let (stdin_arc, pending_arc) = {
            let guard = self.servers.lock().await;
            let srv = guard
                .get(language)
                .ok_or_else(|| format!("LSP {} 未运行", language))?;
            (srv.stdin.clone(), srv.pending.clone())
        };

        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        pending_arc.lock().await.insert(id, tx);

        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        });

        {
            let mut stdin = stdin_arc.lock().await;
            write_lsp_message(&mut stdin, &payload).await?;
        }

        let resp = tokio::time::timeout(std::time::Duration::from_secs(5), rx)
            .await
            .map_err(|_| "LSP 请求超时".to_string())?
            .map_err(|_| "LSP 通道已关闭".to_string())?;

        Ok(resp.get("result").cloned().unwrap_or(Value::Null))
    }

    pub async fn status(&self) -> Vec<LspStatusItem> {
        let cfg = self.load_config();
        let running = self.servers.lock().await;
        let errors = self.errors.lock().await;
        cfg.servers
            .into_iter()
            .map(|(lang, spec)| LspStatusItem {
                running: running.contains_key(&lang),
                command: spec.command,
                error: errors.get(&lang).cloned(),
                language: lang,
            })
            .collect()
    }

    pub async fn restart(&self, app: &AppHandle, language: &str) -> Result<(), String> {
        {
            let mut guard = self.servers.lock().await;
            if let Some(mut srv) = guard.remove(language) {
                let _ = srv._child.kill().await;
            }
        }
        self.ensure_server(app, language).await
    }
}
