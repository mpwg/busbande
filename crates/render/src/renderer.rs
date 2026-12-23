// SPDX-License-Identifier: AGPL-3.0-or-later

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use wasm_bindgen::JsError as Error;
use wasm_bindgen::prelude::*;
use web_sys::{Event, HtmlCanvasElement};
use wgpu::{CurrentSurfaceTexture, util::DeviceExt};

use super::{SPRITE_FLOATS, premultiply, validate_batch};

struct Atlas {
    width: u32,
    height: u32,
    bindings: wgpu::BindGroup,
}

#[wasm_bindgen]
pub struct Renderer {
    canvas: HtmlCanvasElement,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    sizes: wgpu::Buffer,
    corners: wgpu::Buffer,
    sprites: wgpu::Buffer,
    atlas: Option<Atlas>,
    lost: Arc<AtomicBool>,
    gl_lost: Option<Closure<dyn FnMut(Event)>>,
}

/// Probe for an actual WebGPU adapter before acquiring a canvas context. To
/// retry after a WebGPU device or pipeline failure, pass a fresh canvas and
/// forceWebGL2=true since browsers don't allow context type changes in place.
#[wasm_bindgen(js_name = createRenderer)]
pub async fn create_renderer(
    canvas: HtmlCanvasElement,
    force_web_gl2: bool,
) -> Result<Renderer, JsValue> {
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = wgpu::Backends::GL;
    if !force_web_gl2 {
        desc.backends |= wgpu::Backends::BROWSER_WEBGPU;
    }
    let instance = wgpu::util::new_instance_with_webgpu_detection(desc).await;
    let surface = instance
        .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
        .map_err(|e| Error::new(&e.to_string()))?;
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            compatible_surface: Some(&surface),
            ..Default::default()
        })
        .await
        .map_err(|e| Error::new(&e.to_string()))?;
    let webgpu = adapter.get_info().backend == wgpu::Backend::BrowserWebGpu;
    let limits = wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
    let width = canvas.width().clamp(1, limits.max_texture_dimension_2d);
    let height = canvas.height().clamp(1, limits.max_texture_dimension_2d);
    let mut config = surface
        .get_default_config(&adapter, width, height)
        .ok_or_else(|| Error::new("No compatible canvas format"))?;
    // wgpu-core prefers the sRGB variant for WebGL. The SVG pixels arrive
    // display-encoded already, so encoding them again would brighten the art.
    config.format = config.format.remove_srgb_suffix();
    // WebGL's canvas compositing is premultiplied by default. Its wgpu
    // surface only supports Auto/Opaque, unlike WebGPU's explicit alpha mode.
    if webgpu {
        config.alpha_mode = wgpu::CompositeAlphaMode::PreMultiplied;
    }
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            required_limits: limits,
            ..Default::default()
        })
        .await
        .map_err(|e| Error::new(&e.to_string()))?;

    let lost = Arc::new(AtomicBool::new(false));
    let flag = lost.clone();
    device.set_device_lost_callback(move |_, _| flag.store(true, Ordering::Relaxed));
    let flag = lost.clone();
    device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
        flag.store(true, Ordering::Relaxed);
        web_sys::console::error_1(&e.to_string().into());
    }));

    let validation = device.push_error_scope(wgpu::ErrorFilter::Validation);
    surface.configure(&device, &config);
    let pipeline = sprite_pipeline(&device, config.format);
    let sizes = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Scene and atlas dimensions"),
        size: 16,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let corners = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("Unit quad"),
        contents: bytemuck::cast_slice(&[0.0_f32, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 1.0]),
        usage: wgpu::BufferUsages::VERTEX,
    });
    let sprites = sprite_buffer(&device, 4096);
    if let Some(error) = validation.pop().await {
        return Err(Error::new(&error.to_string()).into());
    }

    // WebGL context loss is a DOM event and may never trigger wgpu's callback.
    let gl_lost = if webgpu {
        None
    } else {
        let flag = lost.clone();
        let listener =
            Closure::<dyn FnMut(Event)>::new(move |_| flag.store(true, Ordering::Relaxed));
        canvas.add_event_listener_with_callback(
            "webglcontextlost",
            listener.as_ref().unchecked_ref(),
        )?;
        Some(listener)
    };

    Ok(Renderer {
        canvas,
        surface,
        config,
        device,
        queue,
        pipeline,
        sizes,
        corners,
        sprites,
        atlas: None,
        lost,
        gl_lost,
    })
}

fn sprite_pipeline(device: &wgpu::Device, format: wgpu::TextureFormat) -> wgpu::RenderPipeline {
    let shader = device.create_shader_module(wgpu::include_wgsl!("sprite.wgsl"));
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("Sprite batch"),
        layout: None,
        vertex: wgpu::VertexState {
            module: &shader,
            entry_point: Some("vertex"),
            compilation_options: Default::default(),
            buffers: &[
                // WebGL2 requires at least one enabled per-vertex attribute.
                Some(wgpu::VertexBufferLayout {
                    array_stride: 8,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![0 => Float32x2],
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: size_of::<[f32; SPRITE_FLOATS]>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![1 => Float32x4, 2 => Float32, 3 => Float32x4, 4 => Float32],
                }),
            ],
        },
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleStrip,
            ..Default::default()
        },
        depth_stencil: None,
        multisample: Default::default(),
        fragment: Some(wgpu::FragmentState {
            module: &shader,
            entry_point: Some("fragment"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format,
                blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

fn sprite_buffer(device: &wgpu::Device, size: u64) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Sprite instances"),
        size,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

#[wasm_bindgen]
impl Renderer {
    #[wasm_bindgen(getter)]
    pub fn backend(&self) -> String {
        if self.gl_lost.is_some() {
            "webgl2"
        } else {
            "webgpu"
        }
        .into()
    }

    #[wasm_bindgen(getter)]
    pub fn lost(&self) -> bool {
        self.lost.load(Ordering::Relaxed)
    }

    /// Set backing store dimensions in physical pixels. CSS controls layout.
    pub fn resize(&mut self, width: u32, height: u32) {
        let max = self.device.limits().max_texture_dimension_2d;
        let width = width.clamp(1, max);
        let height = height.clamp(1, max);
        if self.lost() || (width == self.config.width && height == self.config.height) {
            return;
        }
        self.config.width = width;
        self.config.height = height;
        // Both browser backends resize the DOM canvas in configure().
        self.surface.configure(&self.device, &self.config);
    }

    /// One straight-alpha RGBA8 atlas, in row-major order from the top left.
    #[wasm_bindgen(js_name = setAtlas)]
    pub fn set_atlas(&mut self, width: u32, height: u32, mut rgba: Vec<u8>) -> Result<(), JsValue> {
        if width.max(height) > self.device.limits().max_texture_dimension_2d {
            return Err(Error::new("Atlas dimensions exceed the device limit").into());
        }
        premultiply(width, height, &mut rgba).map_err(Error::new)?;
        let size = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        };
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Sprite atlas"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            // Store and blend the same display-encoded values used by the
            // surrounding DOM. The canvas target is also non-sRGB Unorm.
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: Some(wgpu::TextureViewDimension::D2),
        });
        self.queue.write_texture(
            texture.as_image_copy(),
            &rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: None,
            },
            size,
        );
        let view = texture.create_view(&Default::default());
        let sampler = self.device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let bindings = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Atlas and dimensions"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.sizes.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&sampler),
                },
            ],
        });
        self.atlas = Some(Atlas {
            width,
            height,
            bindings,
        });
        Ok(())
    }

    /// One instance per ten floats, in painter's order: centre X/Y, width,
    /// height, clockwise radians, atlas X/Y/width/height in pixels, opacity.
    /// On false retry next frame, or recreate on a new canvas if lost is true.
    pub fn draw(&mut self, width: f32, height: f32, sprites: &[f32]) -> Result<bool, JsValue> {
        if self.lost() {
            return Ok(false);
        }
        validate_batch(width, height, sprites).map_err(Error::new)?;
        let atlas = self
            .atlas
            .as_ref()
            .ok_or_else(|| Error::new("Call setAtlas before draw"))?;
        let data = bytemuck::cast_slice(sprites);
        if data.len() as u64 > self.sprites.size() {
            let size = (data.len() as u64).next_power_of_two();
            if size > self.device.limits().max_buffer_size {
                return Err(Error::new("Sprite batch exceeds the device limit").into());
            }
            self.sprites = sprite_buffer(&self.device, size);
        }

        let (frame, suboptimal) = match self.surface.get_current_texture() {
            CurrentSurfaceTexture::Success(frame) => (frame, false),
            CurrentSurfaceTexture::Suboptimal(frame) => (frame, true),
            CurrentSurfaceTexture::Timeout | CurrentSurfaceTexture::Occluded => return Ok(false),
            CurrentSurfaceTexture::Outdated => {
                self.surface.configure(&self.device, &self.config);
                return Ok(false);
            }
            CurrentSurfaceTexture::Lost | CurrentSurfaceTexture::Validation => {
                self.lost.store(true, Ordering::Relaxed);
                return Ok(false);
            }
        };
        let view = frame.texture.create_view(&Default::default());
        let sizes = [width, height, atlas.width as f32, atlas.height as f32];
        self.queue
            .write_buffer(&self.sizes, 0, bytemuck::cast_slice(&sizes));
        if !data.is_empty() {
            self.queue.write_buffer(&self.sprites, 0, data);
        }
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Draw sprites"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &atlas.bindings, &[]);
            pass.set_vertex_buffer(0, self.corners.slice(..));
            pass.set_vertex_buffer(1, self.sprites.slice(..));
            pass.draw(0..4, 0..(sprites.len() / SPRITE_FLOATS) as u32);
        }
        self.queue.submit([encoder.finish()]);
        self.queue.present(frame);
        if suboptimal {
            self.surface.configure(&self.device, &self.config);
        }
        Ok(!self.lost())
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        if let Some(listener) = &self.gl_lost {
            let _ = self.canvas.remove_event_listener_with_callback(
                "webglcontextlost",
                listener.as_ref().unchecked_ref(),
            );
        }
        self.device.destroy();
    }
}
