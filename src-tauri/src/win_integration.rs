#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::c_void;
    use std::ptr;

    type HKEY = *mut c_void;
    const HKEY_CURRENT_USER: HKEY = 0x8000_0001usize as HKEY;
    const KEY_READ: u32 = 0x0002_0019;
    const KEY_WRITE: u32 = 0x0002_0006;
    const KEY_READ_WRITE: u32 = KEY_READ | KEY_WRITE;
    const REG_SZ: u32 = 1;
    const ERROR_SUCCESS: i32 = 0;
    const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;

    const DEFAULT_EXTS: &[&str] = &[
        ".txt",
        ".md",
        ".markdown",
        ".yaml",
        ".yml",
        ".json",
        ".toml",
        ".ini",
        ".conf",
        ".log",
    ];

    #[link(name = "advapi32")]
    extern "system" {
        fn RegCreateKeyExW(
            hKey: HKEY,
            lpSubKey: *const u16,
            Reserved: u32,
            lpClass: *const u16,
            dwOptions: u32,
            samDesired: u32,
            lpSecurityAttributes: *const c_void,
            phkResult: *mut HKEY,
            lpdwDisposition: *mut u32,
        ) -> i32;

        fn RegOpenKeyExW(
            hKey: HKEY,
            lpSubKey: *const u16,
            ulOptions: u32,
            samDesired: u32,
            phkResult: *mut HKEY,
        ) -> i32;

        fn RegSetValueExW(
            hKey: HKEY,
            lpValueName: *const u16,
            Reserved: u32,
            dwType: u32,
            lpData: *const u8,
            cbData: u32,
        ) -> i32;

        fn RegQueryValueExW(
            hKey: HKEY,
            lpValueName: *const u16,
            lpReserved: *mut u32,
            lpType: *mut u32,
            lpData: *mut u8,
            lpcbData: *mut u32,
        ) -> i32;

        fn RegDeleteValueW(hKey: HKEY, lpValueName: *const u16) -> i32;
        fn RegDeleteTreeW(hKey: HKEY, lpSubKey: *const u16) -> i32;
        fn RegCloseKey(hKey: HKEY) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(
            wEventId: i32,
            uFlags: u32,
            dwItem1: *const c_void,
            dwItem2: *const c_void,
        );
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn key_exists(subkey: &str) -> bool {
        let subkey_w = to_wide(subkey);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey_w.as_ptr(),
                0,
                KEY_READ,
                &mut hkey,
            )
        };
        if status == ERROR_SUCCESS {
            unsafe { RegCloseKey(hkey) };
            true
        } else {
            false
        }
    }

    fn set_reg_sz(subkey: &str, value_name: &str, data: &str) -> Result<(), String> {
        let subkey_w = to_wide(subkey);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey_w.as_ptr(),
                0,
                ptr::null(),
                0,
                KEY_WRITE,
                ptr::null(),
                &mut hkey,
                ptr::null_mut(),
            )
        };
        if status != ERROR_SUCCESS {
            return Err(format!("RegCreateKeyExW({}) failed: {}", subkey, status));
        }

        let name_w = to_wide(value_name);
        let data_w = to_wide(data);
        let byte_len = (data_w.len() * 2) as u32;
        let set_status = unsafe {
            RegSetValueExW(
                hkey,
                if value_name.is_empty() {
                    ptr::null()
                } else {
                    name_w.as_ptr()
                },
                0,
                REG_SZ,
                data_w.as_ptr() as *const u8,
                byte_len,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if set_status != ERROR_SUCCESS {
            return Err(format!(
                "RegSetValueExW({}\\{}) failed: {}",
                subkey, value_name, set_status
            ));
        }
        Ok(())
    }

    fn read_reg_sz(subkey: &str, value_name: &str) -> Option<String> {
        let subkey_w = to_wide(subkey);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey_w.as_ptr(),
                0,
                KEY_READ,
                &mut hkey,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let name_w = to_wide(value_name);
        let name_ptr = if value_name.is_empty() {
            ptr::null()
        } else {
            name_w.as_ptr()
        };
        let mut reg_type: u32 = 0;
        let mut size: u32 = 0;
        let s1 = unsafe {
            RegQueryValueExW(
                hkey,
                name_ptr,
                ptr::null_mut(),
                &mut reg_type,
                ptr::null_mut(),
                &mut size,
            )
        };
        if s1 != ERROR_SUCCESS || reg_type != REG_SZ || size < 2 {
            unsafe { RegCloseKey(hkey) };
            return None;
        }
        let mut buf: Vec<u16> = vec![0; (size as usize + 1) / 2];
        let s2 = unsafe {
            RegQueryValueExW(
                hkey,
                name_ptr,
                ptr::null_mut(),
                &mut reg_type,
                buf.as_mut_ptr() as *mut u8,
                &mut size,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if s2 != ERROR_SUCCESS {
            return None;
        }
        while buf.last() == Some(&0) {
            buf.pop();
        }
        Some(String::from_utf16_lossy(&buf))
    }

    fn delete_reg_value(subkey: &str, value_name: &str) {
        let subkey_w = to_wide(subkey);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey_w.as_ptr(),
                0,
                KEY_READ_WRITE,
                &mut hkey,
            )
        };
        if status == ERROR_SUCCESS {
            let name_w = to_wide(value_name);
            let name_ptr = if value_name.is_empty() {
                ptr::null()
            } else {
                name_w.as_ptr()
            };
            unsafe {
                let _ = RegDeleteValueW(hkey, name_ptr);
                RegCloseKey(hkey);
            }
        }
    }

    fn delete_reg_tree(subkey: &str) {
        let subkey_w = to_wide(subkey);
        unsafe {
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, subkey_w.as_ptr());
        }
    }

    fn notify_shell() {
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, 0, ptr::null(), ptr::null());
        }
    }

    fn current_exe_info() -> Result<(String, String), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_path = exe.to_string_lossy().to_string();
        let exe_name = exe
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("enditor.exe")
            .to_string();
        Ok((exe_path, exe_name))
    }

    pub fn is_context_menu_registered() -> bool {
        key_exists(r"Software\Classes\*\shell\Enditor")
    }

    pub fn set_context_menu_registered(enable: bool) -> Result<(), String> {
        if enable {
            let (exe_path, _) = current_exe_info()?;
            set_reg_sz(r"Software\Classes\*\shell\Enditor", "", "使用 Enditor 打开")?;
            set_reg_sz(
                r"Software\Classes\*\shell\Enditor",
                "Icon",
                &format!("{},0", exe_path),
            )?;
            set_reg_sz(
                r"Software\Classes\*\shell\Enditor\command",
                "",
                &format!("\"{}\" \"%1\"", exe_path),
            )?;
        } else {
            delete_reg_tree(r"Software\Classes\*\shell\Enditor");
        }
        notify_shell();
        Ok(())
    }

    pub fn is_default_app_registered() -> bool {
        key_exists(r"Software\Classes\Enditor.Document")
    }

    pub fn set_default_app_registered(enable: bool) -> Result<(), String> {
        let (exe_path, exe_name) = current_exe_info()?;
        let app_key = format!(r"Software\Classes\Applications\{}", exe_name);

        if enable {
            let icon = format!("{},0", exe_path);
            let cmd = format!("\"{}\" \"%1\"", exe_path);

            set_reg_sz(r"Software\Classes\Enditor.Document", "", "Enditor 文档")?;
            set_reg_sz(r"Software\Classes\Enditor.Document\DefaultIcon", "", &icon)?;
            set_reg_sz(
                r"Software\Classes\Enditor.Document\shell\open\command",
                "",
                &cmd,
            )?;

            set_reg_sz(&app_key, "FriendlyAppName", "Enditor")?;
            set_reg_sz(&format!(r"{}\DefaultIcon", app_key), "", &icon)?;
            set_reg_sz(&format!(r"{}\shell\open\command", app_key), "", &cmd)?;

            set_reg_sz(
                r"Software\Enditor\Capabilities",
                "ApplicationName",
                "Enditor",
            )?;
            set_reg_sz(
                r"Software\Enditor\Capabilities",
                "ApplicationDescription",
                "轻量工业风文本与 Markdown 编辑器",
            )?;
            set_reg_sz(
                r"Software\RegisteredApplications",
                "Enditor",
                r"Software\Enditor\Capabilities",
            )?;

            for ext in DEFAULT_EXTS {
                set_reg_sz(
                    r"Software\Enditor\Capabilities\FileAssociations",
                    ext,
                    "Enditor.Document",
                )?;
                set_reg_sz(
                    &format!(r"Software\Classes\{}\OpenWithProgids", ext),
                    "Enditor.Document",
                    "",
                )?;
                set_reg_sz(&format!(r"Software\Classes\{}", ext), "", "Enditor.Document")?;
            }
        } else {
            delete_reg_tree(r"Software\Classes\Enditor.Document");
            delete_reg_tree(&app_key);
            delete_reg_tree(r"Software\Classes\Applications\Enditor.exe");
            delete_reg_tree(r"Software\Enditor");
            delete_reg_value(r"Software\RegisteredApplications", "Enditor");

            for ext in DEFAULT_EXTS {
                delete_reg_value(
                    &format!(r"Software\Classes\{}\OpenWithProgids", ext),
                    "Enditor.Document",
                );
                let ext_key = format!(r"Software\Classes\{}", ext);
                if read_reg_sz(&ext_key, "").as_deref() == Some("Enditor.Document") {
                    delete_reg_value(&ext_key, "");
                }
            }
        }

        notify_shell();
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub fn is_context_menu_registered() -> bool {
        false
    }
    pub fn set_context_menu_registered(_enable: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn is_default_app_registered() -> bool {
        false
    }
    pub fn set_default_app_registered(_enable: bool) -> Result<(), String> {
        Ok(())
    }
}

pub use imp::{
    is_context_menu_registered, is_default_app_registered, set_context_menu_registered,
    set_default_app_registered,
};
