//! Local provider preferences. The API key is encrypted for the current Windows user only
//! when the user explicitly checks "remember key". On other platforms it is session-only.
use crate::agent_data::Config;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{fs, io::Write};

pub(crate) struct Profile {
    pub(crate) config: Config,
    pub(crate) enabled: bool,
    pub(crate) remember: bool,
    pub(crate) notice: Option<String>,
}
impl Default for Profile {
    fn default() -> Self {
        Self {
            config: Config::default(),
            enabled: false,
            remember: false,
            notice: None,
        }
    }
}
fn path() -> std::path::PathBuf {
    crate::engine::home().join("agent-provider.json")
}
pub(crate) const CAN_REMEMBER: bool = cfg!(windows);

pub(crate) fn load() -> Profile {
    if !path().is_file() {
        return Profile::default();
    }
    let raw = match crate::engine::json_file(&path(), 131072) {
        Ok(v) if v["format"] == "drawing.agent/1" => v,
        _ => {
            return Profile {
                notice: Some("Agent 配置无法读取，请重新填写。".into()),
                ..Default::default()
            };
        }
    };
    let config = Config {
        url: raw["url"].as_str().unwrap_or_default().into(),
        model: raw["model"].as_str().unwrap_or_default().into(),
        key: String::new(),
    };
    let mut profile = Profile {
        config,
        ..Default::default()
    };
    if let Some(cipher) = raw["encrypted_key"].as_str() {
        match STANDARD
            .decode(cipher)
            .map_err(|_| "密钥格式无效".to_string())
            .and_then(|b| unprotect(&b))
            .and_then(|b| String::from_utf8(b).map_err(|_| "密钥格式无效".to_string()))
        {
            Ok(key) => {
                profile.config.key = key;
                profile.remember = true;
            }
            Err(_) => {
                profile.notice = Some("保存的 API Key 无法解密，请重新输入。".into());
                return profile;
            }
        }
    }
    if let Ok(config) = profile.config.validate(true) {
        profile.config = config;
        profile.enabled = raw["enabled"] == true && (profile.remember || raw["keyless"] == true);
    } else {
        profile.notice = Some("已保存的 Agent 配置需要检查。".into());
    }
    profile
}

pub(crate) fn save(config: &Config, remember: bool, enabled: bool) -> Result<(), String> {
    let keyless = config.key.is_empty();
    let cipher = if remember && !keyless {
        Some(STANDARD.encode(protect(config.key.as_bytes())?))
    } else {
        None
    };
    let raw: Value = json!({"format":"drawing.agent/1","url":config.url,"model":config.model,"encrypted_key":cipher,"keyless":keyless,"enabled":enabled && (cipher.is_some() || keyless)});
    fs::create_dir_all(crate::engine::home()).map_err(|_| "无法创建应用配置目录。")?;
    let mut file =
        tempfile::NamedTempFile::new_in(crate::engine::home()).map_err(|_| "无法创建配置文件。")?;
    file.write_all(raw.to_string().as_bytes())
        .map_err(|_| "无法写入 Agent 配置。")?;
    file.as_file()
        .sync_all()
        .map_err(|_| "无法保存 Agent 配置。")?;
    file.persist(path()).map_err(|_| "无法更新 Agent 配置。")?;
    Ok(())
}

#[cfg(windows)]
fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData,
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(data.len()).map_err(|_| "密钥过长")?,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // SAFETY: input bytes remain valid during DPAPI call; output allocated by Windows.
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    blob(ok, output)
}
#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptUnprotectData,
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(data.len()).map_err(|_| "密钥过长")?,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // SAFETY: input bytes remain valid during DPAPI call; output allocated by Windows.
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    blob(ok, output)
}
#[cfg(windows)]
fn blob(
    ok: i32,
    output: windows_sys::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB,
) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    let valid = ok != 0 && !output.pbData.is_null() && output.cbData <= 65536;
    let bytes = if valid {
        // SAFETY: successful DPAPI call provided a readable buffer of cbData bytes.
        Some(unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec())
    } else {
        None
    };
    if !output.pbData.is_null() {
        // Clear the DPAPI output buffer (which may hold plaintext), then release its allocation.
        if valid {
            unsafe {
                std::ptr::write_bytes(output.pbData, 0, output.cbData as usize);
            }
        }
        unsafe {
            LocalFree(output.pbData.cast());
        }
    }
    bytes.ok_or_else(|| "Windows 密钥保护操作失败，请取消记住密钥后重试。".into())
}
#[cfg(not(windows))]
fn protect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("此平台仅支持会话密钥。".into())
}
#[cfg(not(windows))]
fn unprotect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("此平台无法解密 Windows 密钥。".into())
}
