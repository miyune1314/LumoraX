use image::{ImageFormat, ImageReader};
use lumorax_protocol::{AssetKind, SceneSettings};
use serde_json::Value;
use std::io::Cursor;

#[derive(Debug)]
pub struct InspectedAsset {
    pub mime: &'static str,
    pub extension: &'static str,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub author: Option<String>,
    pub license: Option<String>,
}

pub fn inspect(kind: &AssetKind, bytes: &[u8]) -> Result<InspectedAsset, String> {
    match kind {
        AssetKind::Model => inspect_vrm(bytes),
        AssetKind::Background => inspect_image(bytes),
    }
}

fn inspect_vrm(bytes: &[u8]) -> Result<InspectedAsset, String> {
    if bytes.len() < 20 || &bytes[..4] != b"glTF" {
        return Err("请选择 VRM 1.0 的二进制 .vrm 文件".into());
    }
    let word = |offset| u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
    if word(4) != 2 || word(8) as usize != bytes.len() || word(16) != 0x4e4f534a {
        return Err("模型的 GLB 文件头或长度无效".into());
    }
    let end = 20usize
        .checked_add(word(12) as usize)
        .ok_or("模型长度溢出")?;
    let json = bytes.get(20..end).ok_or("模型的 JSON 数据不完整")?;
    let document: Value = serde_json::from_slice(json).map_err(|_| "无法读取模型描述")?;
    let vrm = document
        .pointer("/extensions/VRMC_vrm")
        .ok_or("仅支持 VRM 1.0；当前文件不是 VRM 1.0 模型")?;
    if vrm["specVersion"] != "1.0" {
        return Err("当前 VRM 版本不受支持，请使用 VRM 1.0".into());
    }
    for bone in ["hips", "head"] {
        if vrm
            .pointer(&format!("/humanoid/humanBones/{bone}/node"))
            .and_then(Value::as_u64)
            .is_none()
        {
            return Err(format!("模型缺少必要骨骼：{bone}"));
        }
    }
    reject_external_uris(&document)?;
    if let Some(images) = document["images"].as_array() {
        for image in images {
            if let Some(mime) = image["mimeType"].as_str()
                && !["image/png", "image/jpeg", "image/webp"].contains(&mime)
            {
                return Err("模型包含不支持的纹理格式".into());
            }
        }
    }
    Ok(InspectedAsset {
        mime: "model/gltf-binary",
        extension: "vrm",
        width: None,
        height: None,
        author: vrm
            .pointer("/meta/authors")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            }),
        license: vrm
            .pointer("/meta/licenseUrl")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

fn reject_external_uris(value: &Value) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                if key == "uri" {
                    let uri = value.as_str().ok_or("模型资源地址无效")?;
                    if ![
                        "data:image/png;base64,",
                        "data:image/jpeg;base64,",
                        "data:image/webp;base64,",
                        "data:application/octet-stream;base64,",
                    ]
                    .iter()
                    .any(|prefix| uri.starts_with(prefix))
                    {
                        return Err("模型引用了外部资源，请先将贴图与缓冲数据嵌入 VRM 文件".into());
                    }
                } else {
                    reject_external_uris(value)?;
                }
            }
        }
        Value::Array(values) => {
            for value in values {
                reject_external_uris(value)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn inspect_image(bytes: &[u8]) -> Result<InspectedAsset, String> {
    if bytes.len() > 24 * 1024 * 1024 {
        return Err("背景图片不能超过 24 MiB".into());
    }
    let format =
        image::guess_format(bytes).map_err(|_| "无法识别图片，请选择 PNG、JPEG 或 WebP")?;
    let (mime, extension) = match format {
        ImageFormat::Png => ("image/png", "png"),
        ImageFormat::Jpeg => ("image/jpeg", "jpg"),
        ImageFormat::WebP => ("image/webp", "webp"),
        _ => return Err("背景仅支持 PNG、JPEG、WebP 静态图片".into()),
    };
    // Walk chunk headers so compressed pixels cannot be mistaken for animation markers.
    let mut offset = if format == ImageFormat::Png { 8 } else { 12 };
    if format == ImageFormat::Png || format == ImageFormat::WebP {
        while offset + 8 <= bytes.len() {
            let (length, tag) = if format == ImageFormat::Png {
                (
                    u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize,
                    &bytes[offset + 4..offset + 8],
                )
            } else {
                (
                    u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize,
                    &bytes[offset..offset + 4],
                )
            };
            if tag == b"acTL" || tag == b"ANIM" || tag == b"ANMF" {
                return Err("暂不支持动画背景，请选择静态图片".into());
            }
            let overhead = if format == ImageFormat::Png {
                12
            } else {
                8 + length % 2
            };
            offset = offset
                .checked_add(length)
                .and_then(|n| n.checked_add(overhead))
                .ok_or("图片数据损坏")?;
        }
    }
    let (width, height) = ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| "无法读取图片尺寸")?;
    if width == 0
        || height == 0
        || width > 8192
        || height > 8192
        || u64::from(width) * u64::from(height) > 16_777_216
    {
        return Err("背景尺寸上限为单边 8192 像素、总计 1600 万像素".into());
    }
    ImageReader::with_format(Cursor::new(bytes), format)
        .decode()
        .map_err(|_| "图片解码失败，文件可能已损坏")?;
    Ok(InspectedAsset {
        mime,
        extension,
        width: Some(width),
        height: Some(height),
        author: None,
        license: None,
    })
}

pub fn validate_settings(settings: &SceneSettings) -> Result<(), String> {
    if settings.microphone_device_id.len() > 512 || settings.camera_device_id.len() > 512 {
        return Err("设备标识过长".into());
    }
    let bounded = |v: f32, min: f32, max: f32| v.is_finite() && (min..=max).contains(&v);
    if !bounded(settings.model_scale, 0.1, 5.0)
        || !bounded(settings.camera_distance, 0.5, 10.0)
        || !bounded(settings.camera_target_y, -2.0, 4.0)
        || !bounded(settings.model_rotation, -360.0, 360.0)
        || !settings
            .model_position
            .iter()
            .all(|v| bounded(*v, -5.0, 5.0))
        || !bounded(settings.background_scale, 0.1, 5.0)
        || !settings
            .background_offset
            .iter()
            .all(|v| bounded(*v, -2.0, 2.0))
        || !bounded(settings.noise_gate, 0.0, 0.5)
        || !bounded(settings.mic_sensitivity, 0.1, 50.0)
        || !bounded(settings.mouth_attack, 0.005, 1.0)
        || !bounded(settings.mouth_release, 0.005, 2.0)
        || ![30, 60].contains(&settings.fps)
        || !(5..=30).contains(&settings.tracking_fps)
        || !(320..=3840).contains(&settings.output_width)
        || !(240..=2160).contains(&settings.output_height)
        || !["microphone", "camera"].contains(&settings.mouth_source.as_str())
    {
        return Err("设置超出允许范围".into());
    }
    if settings.background_color.len() != 7
        || !settings.background_color.starts_with('#')
        || !settings.background_color[1..]
            .bytes()
            .all(|b| b.is_ascii_hexdigit())
    {
        return Err("背景颜色需要使用 #RRGGBB 格式".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageBuffer, Rgb};
    use serde_json::json;
    fn glb(document: Value) -> Vec<u8> {
        let mut json = serde_json::to_vec(&document).unwrap();
        while !json.len().is_multiple_of(4) {
            json.push(b' ');
        }
        let mut bytes = Vec::from(&b"glTF"[..]);
        bytes.extend(2u32.to_le_bytes());
        bytes.extend((20u32 + json.len() as u32).to_le_bytes());
        bytes.extend((json.len() as u32).to_le_bytes());
        bytes.extend(0x4e4f534au32.to_le_bytes());
        bytes.extend(json);
        bytes
    }
    #[test]
    fn model_requires_vrm_and_embedded_resources() {
        let mut doc = json!({"extensions":{"VRMC_vrm":{"specVersion":"1.0","humanoid":{"humanBones":{"hips":{"node":0},"head":{"node":1}}}}}});
        assert!(inspect(&AssetKind::Model, &glb(doc.clone())).is_ok());
        doc["images"] = json!([{"uri":"https://example.com/texture.png"}]);
        assert!(
            inspect(&AssetKind::Model, &glb(doc))
                .unwrap_err()
                .contains("外部资源")
        );
        assert!(inspect(&AssetKind::Model, &glb(json!({"asset":{"version":"2.0"}}))).is_err());
    }
    #[test]
    fn images_are_decoded_and_not_accepted_by_extension() {
        let image =
            DynamicImage::ImageRgb8(ImageBuffer::<Rgb<u8>, _>::from_pixel(2, 3, Rgb([4, 5, 6])));
        for (format, mime, extension) in [
            (ImageFormat::Png, "image/png", "png"),
            (ImageFormat::Jpeg, "image/jpeg", "jpg"),
            (ImageFormat::WebP, "image/webp", "webp"),
        ] {
            let mut bytes = Cursor::new(Vec::new());
            image.write_to(&mut bytes, format).unwrap();
            let info = inspect(&AssetKind::Background, bytes.get_ref()).unwrap();
            assert_eq!((info.width, info.height), (Some(2), Some(3)));
            assert_eq!((info.mime, info.extension), (mime, extension));
        }
        assert!(inspect(&AssetKind::Background, b"not a picture").is_err());
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, ImageFormat::Png).unwrap();
        let mut animated = bytes.into_inner();
        animated.splice(
            8..8,
            [
                0, 0, 0, 8, b'a', b'c', b'T', b'L', 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0,
            ],
        );
        assert!(
            inspect(&AssetKind::Background, &animated)
                .unwrap_err()
                .contains("动画")
        );
    }
    #[test]
    fn settings_reject_invalid_ranges() {
        let mut settings = SceneSettings::default();
        assert!(validate_settings(&settings).is_ok());
        settings.model_scale = f32::NAN;
        assert!(validate_settings(&settings).is_err());
        settings.model_scale = 1.0;
        settings.background_color = "#zzzzzz".into();
        assert!(validate_settings(&settings).is_err());
    }
}
