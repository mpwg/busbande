// SPDX-License-Identifier: AGPL-3.0-or-later

// Coordinates are in logical scene units and atlas pixels. Keep the viewport
// independent of the canvas's physical resolution and the device pixel ratio.
@group(0) @binding(0) var<uniform> sizes: vec4f;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var linear_sampler: sampler;

struct Pixel {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) bounds: vec4f,
    @location(2) opacity: f32,
}

@vertex
fn vertex(
    @location(0) corner: vec2f,
    @location(1) rect: vec4f,
    @location(2) angle: f32,
    @location(3) tile: vec4f,
    @location(4) opacity: f32,
) -> Pixel {
    let offset = (corner - 0.5) * rect.zw;
    let c = cos(angle);
    let s = sin(angle);
    let point = rect.xy + mat2x2f(c, s, -s, c) * offset;
    let clip = point / sizes.xy * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);

    // Keep interpolation over the full tile. Clamp only the samples at the
    // very edge so a neighbouring tile cannot bleed into a magnified sprite.
    let uv = (tile.xy + corner * tile.zw) / sizes.zw;
    let lo = (tile.xy + 0.5) / sizes.zw;
    let hi = (tile.xy + tile.zw - 0.5) / sizes.zw;
    return Pixel(vec4f(clip, 0.0, 1.0), uv, vec4f(lo, hi), clamp(opacity, 0.0, 1.0));
}

@fragment
fn fragment(pixel: Pixel) -> @location(0) vec4f {
    let uv = clamp(pixel.uv, pixel.bounds.xy, pixel.bounds.zw);
    return textureSample(atlas, linear_sampler, uv) * pixel.opacity;
}
