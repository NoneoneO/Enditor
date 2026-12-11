use std::fs;
use std::path::PathBuf;

const DEFAULT_SETTINGS: &str = r#"{
  "theme": "light",
  "fontSize": 14,
  "tabSize": 2,
  "wordWrap": true,
  "largeFileThresholdMB": 10,
  "minimizeToTray": false,
  "recentFilesEnabled": true,
  "recentFilesLimit": 30,
  "showToolbar": true,
  "reminderToastEnabled": true,
  "explorerExtensions": ".md,.txt,.yaml,.yml,.json,.toml,.ini,.conf,.log,.xml,.csv,.rs,.ts,.tsx,.js,.py,.pdf,.png,.jpg,.jpeg,.webp,.gif,.svg"
}
"#;

const DEFAULT_KEYBINDINGS: &str = r#"[
  { "key": "Ctrl+N", "command": "file.new" },
  { "key": "Ctrl+O", "command": "file.open" },
  { "key": "Ctrl+S", "command": "file.save" },
  { "key": "Ctrl+W", "command": "tab.closeActive" },
  { "key": "Ctrl+B", "command": "view.toggleExplorer" },
  { "key": "Ctrl+J", "command": "view.toggleNotes" },
  { "key": "Ctrl+Shift+P", "command": "app.commandPalette" },
  { "key": "Ctrl+Shift+M", "command": "editor.toggleMarkdownMode" },
  { "key": "Ctrl+Alt+N", "command": "note.create" },
  { "key": "Ctrl+Shift+D", "command": "diff.withDisk" }
]
"#;

const DEFAULT_LSP_CONFIG: &str = r#"{
  "servers": {
    "yaml": {
      "extensions": [".yaml", ".yml"],
      "command": "yaml-language-server",
      "args": ["--stdio"],
      "settings": {
        "yaml": {
          "validate": true,
          "hover": true,
          "completion": true,
          "schemaStore": { "enable": true }
        }
      }
    }
  }
}
"#;

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub is_portable: bool,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub shadow_dir: PathBuf,
    pub notes_dir: PathBuf,
    pub settings_path: PathBuf,
    pub keybindings_path: PathBuf,
    pub lsp_config_path: PathBuf,
}

impl AppPaths {
    pub fn resolve() -> std::io::Result<Self> {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from("."));

        let portable_dir = exe_dir.join("data");
        let portable_flag = exe_dir.join("portable.flag");
        let is_portable = portable_dir.is_dir() || portable_flag.exists();

        let data_dir = if is_portable {
            portable_dir
        } else {
            dirs::config_dir()
                .unwrap_or_else(|| exe_dir.clone())
                .join("Enditor")
        };

        let shadow_dir = data_dir.join("shadow");
        let notes_dir = data_dir.join("notes");
        let config_dir = data_dir.join("config");

        fs::create_dir_all(&shadow_dir)?;
        fs::create_dir_all(&notes_dir)?;
        fs::create_dir_all(&config_dir)?;

        let settings_path = config_dir.join("settings.json");
        let keybindings_path = config_dir.join("keybindings.json");
        let lsp_config_path = config_dir.join("lsp.json");

        if !settings_path.exists() {
            let _ = fs::write(&settings_path, DEFAULT_SETTINGS);
        }
        if !keybindings_path.exists() {
            let _ = fs::write(&keybindings_path, DEFAULT_KEYBINDINGS);
        }
        if !lsp_config_path.exists() {
            let _ = fs::write(&lsp_config_path, DEFAULT_LSP_CONFIG);
        }

        Ok(Self {
            is_portable,
            db_path: data_dir.join("state.db"),
            data_dir,
            shadow_dir,
            notes_dir,
            settings_path,
            keybindings_path,
            lsp_config_path,
        })
    }
}
