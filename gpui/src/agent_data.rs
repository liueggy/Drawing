//! Session-scoped API configuration and bounded, metadata-free visual references.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, codecs::jpeg::JpegEncoder,
    imageops::FilterType,
};
use serde_json::{Value, json};
use std::{io::Cursor, path::Path};
use url::Url;

#[derive(Clone, Default, PartialEq, Eq)]
pub(crate) struct Config {
    pub(crate) url: String,
    pub(crate) key: String,
    pub(crate) model: String,
}
impl Config {
    pub(crate) fn validate(&self, require_model: bool) -> Result<Self, String> {
        let mut url = Url::parse(self.url.trim()).map_err(|_| "请输入有效的 API 地址。")?;
        let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        if !url.has_host()
            || !(url.scheme() == "https" || (url.scheme() == "http" && local))
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("远程接口请使用 HTTPS；地址不能包含账号、密码、查询参数或片段。".into());
        }
        let path = url.path().trim_end_matches('/');
        let explicit = path
            .strip_suffix("/chat/completions")
            .or_else(|| path.strip_suffix("/models"));
        let base = explicit.unwrap_or(if path.is_empty() { "/v1" } else { path });
        let completion = format!("{base}/chat/completions");
        url.set_path(&completion);
        let key = self.key.trim().to_owned();
        let model = self.model.trim().to_owned();
        if key.len() > 4096 || key.chars().any(char::is_control) {
            return Err("API Key 格式无效。".into());
        }
        if require_model
            && (model.is_empty() || model.len() > 256 || model.chars().any(char::is_control))
        {
            return Err("请从列表选择或手动填写模型 ID。".into());
        }
        Ok(Self {
            url: url.to_string(),
            key,
            model,
        })
    }
    pub(crate) fn json(&self) -> Value {
        json!({"url":self.url,"key":self.key,"model":self.model})
    }
}

pub(crate) struct ReferenceData {
    pub(crate) name: String,
    pub(crate) url: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) thumb: image::RgbaImage,
}
impl ReferenceData {
    pub(crate) fn read(path: &Path) -> Result<Self, String> {
        let bytes = crate::engine::read(path, 16_000_000)?;
        let mut reader = ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|_| "无法识别图片。")?;
        let format = reader.format().ok_or("无法识别图片格式。")?;
        if !matches!(
            format,
            ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP
        ) {
            return Err("请使用 JPG、PNG 或 WebP 图片（16 MB 以内）。".into());
        }
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(10000);
        limits.max_image_height = Some(10000);
        limits.max_alloc = Some(128 * 1024 * 1024);
        reader.limits(limits);
        let mut decoder = reader
            .into_decoder()
            .map_err(|_| "图片无法解码或尺寸过大。")?;
        let orientation = decoder.orientation().map_err(|_| "无法读取图片方向。")?;
        let mut img =
            DynamicImage::from_decoder(decoder).map_err(|_| "图片无法解码或尺寸过大。")?;
        img.apply_orientation(orientation);
        if img.width() > 2048 || img.height() > 2048 {
            img = img.resize(2048, 2048, FilterType::Lanczos3);
        }
        let (width, height) = (img.width(), img.height());
        // Preserve line drawings and transparent backgrounds as PNG where possible; photography
        // uses a high quality JPEG. Re-encoding strips EXIF/GPS and other file metadata.
        let mut encoded = Cursor::new(Vec::new());
        let mut mime = "image/jpeg";
        if format == ImageFormat::Png
            && img.write_to(&mut encoded, ImageFormat::Png).is_ok()
            && encoded.get_ref().len() <= 5_900_000
        {
            mime = "image/png";
        } else {
            let rgba = img.to_rgba8();
            let white = image::RgbImage::from_fn(width, height, |x, y| {
                let p = rgba.get_pixel(x, y).0;
                let a = u32::from(p[3]);
                image::Rgb(std::array::from_fn(|i| {
                    ((u32::from(p[i]) * a + 255 * (255 - a) + 127) / 255) as u8
                }))
            });
            encoded = Cursor::new(Vec::new());
            JpegEncoder::new_with_quality(&mut encoded, 92)
                .encode_image(&white)
                .map_err(|_| "无法压缩参考图。")?;
        }
        if encoded.get_ref().is_empty() || encoded.get_ref().len() > 5_900_000 {
            return Err("参考图压缩后仍然太大，请选用较小图片。".into());
        }
        let mut thumb = img.thumbnail(84, 84).to_rgba8();
        // GPUI uses BGRA for RenderImage.
        for p in thumb.chunks_exact_mut(4) {
            p.swap(0, 2);
        }
        Ok(Self {
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().chars().take(100).collect())
                .unwrap_or_else(|| "参考图".into()),
            url: format!(
                "data:{mime};base64,{}",
                STANDARD.encode(encoded.into_inner())
            ),
            width,
            height,
            thumb,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalize_endpoints_and_reject_insecure_remote() {
        for u in [
            "https://example.com/v1",
            "https://example.com/v1/chat/completions",
            "https://example.com/v1/models",
        ] {
            let c = Config {
                url: u.into(),
                key: "test".into(),
                model: "m".into(),
            }
            .validate(true)
            .unwrap();
            assert_eq!(c.url, "https://example.com/v1/chat/completions");
        }
        assert!(
            Config {
                url: "http://example.com/v1".into(),
                ..Default::default()
            }
            .validate(false)
            .is_err()
        );
        assert!(
            Config {
                url: "https://user:pass@example.com/v1".into(),
                ..Default::default()
            }
            .validate(false)
            .is_err()
        );
        assert!(
            Config {
                url: "http://127.0.0.1:8080/v1".into(),
                ..Default::default()
            }
            .validate(false)
            .is_ok()
        );
    }
}
