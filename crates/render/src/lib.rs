// SPDX-License-Identifier: AGPL-3.0-or-later

//! Browser renderer for the scene's ordered sprite list. Atlas pixels arrive as
//! straight-alpha RGBA, matching canvas getImageData(). All coordinates have a
//! top-left origin and a positive Y axis pointing down.
#![cfg(any(target_arch = "wasm32", test))]

#[cfg(target_arch = "wasm32")]
mod renderer;
#[cfg(target_arch = "wasm32")]
pub use renderer::{Renderer, create_renderer};

const SPRITE_FLOATS: usize = 10;

fn premultiply(width: u32, height: u32, pixels: &mut [u8]) -> Result<(), &'static str> {
    let count = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4));
    if pixels.is_empty() || count != Some(pixels.len()) {
        return Err("Expected width × height × 4 bytes in the sprite atlas");
    }
    // Premultiply before filtering so fully transparent texels can't cause
    // dark or coloured outlines when sprites are scaled or rotated.
    for rgba in pixels.as_chunks_mut::<4>().0 {
        let alpha = u16::from(rgba[3]);
        for channel in &mut rgba[..3] {
            *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
        }
    }
    Ok(())
}

fn validate_batch(width: f32, height: f32, sprites: &[f32]) -> Result<(), &'static str> {
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
        return Err("Scene dimensions must be finite and positive");
    }
    if !sprites.len().is_multiple_of(SPRITE_FLOATS) {
        return Err("Expected 10 floats per sprite");
    }
    Ok(())
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use naga::back::glsl;
    use naga::valid::{Capabilities, ValidationFlags, Validator};

    #[test]
    fn texture_filtering_uses_premultiplied_colours() {
        let mut pixels = [17, 200, 101, 255, 255, 0, 100, 128, 200, 33, 99, 0];
        premultiply(3, 1, &mut pixels).unwrap();
        assert_eq!(pixels, [17, 200, 101, 255, 128, 0, 50, 128, 0, 0, 0, 0]);
        assert!(premultiply(1, 2, &mut pixels).is_err());
        assert!(premultiply(0, 0, &mut []).is_err());
    }

    #[test]
    fn empty_frame_is_valid_but_partial_sprites_and_empty_viewports_are_not() {
        assert!(validate_batch(360.0, 480.0, &[]).is_ok());
        assert!(validate_batch(360.0, 480.0, &[1.0; 20]).is_ok());
        assert!(validate_batch(360.0, 480.0, &[1.0; 19]).is_err());
        assert!(validate_batch(0.0, 480.0, &[]).is_err());
        assert!(validate_batch(360.0, f32::NAN, &[]).is_err());
    }

    #[test]
    fn shader_validates_and_translates_to_webgl2() {
        let module = naga::front::wgsl::parse_str(include_str!("sprite.wgsl")).unwrap();
        let info = Validator::new(ValidationFlags::all(), Capabilities::empty())
            .validate(&module)
            .unwrap();
        let options = glsl::Options {
            version: glsl::Version::Embedded {
                version: 300,
                is_webgl: true,
            },
            ..Default::default()
        };
        for stage in [naga::ShaderStage::Vertex, naga::ShaderStage::Fragment] {
            let pipeline = glsl::PipelineOptions {
                shader_stage: stage,
                entry_point: if stage == naga::ShaderStage::Vertex {
                    "vertex"
                } else {
                    "fragment"
                }
                .into(),
                multiview: None,
            };
            let mut glsl = String::new();
            glsl::Writer::new(
                &mut glsl,
                &module,
                &info,
                &options,
                &pipeline,
                Default::default(),
            )
            .unwrap()
            .write()
            .unwrap();
            assert!(glsl.starts_with("#version 300 es"));
        }
    }
}
