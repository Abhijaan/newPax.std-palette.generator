/**
 * Opaque PNG encoder.
 *
 * Canvas `toBlob('image/png')` always writes an RGBA file. Apple rejects app
 * icons that contain an alpha channel, even a fully opaque one, so the iOS app
 * icon is re-encoded here as 8-bit RGB. Uses the browser's CompressionStream
 * (or Node's zlib in tests) for the zlib data.
 */
import { crc32 } from './crc32.js';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function chunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

/** Convert RGBA pixels to PNG scanlines (filter 0) of RGB, flattening onto `background`. */
export function rgbaToRgbScanlines(rgba, width, height, background = [255, 255, 255]) {
  const stride = width * 3 + 1;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    out[y * stride] = 0;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const o = y * stride + 1 + x * 3;
      const a = rgba[i + 3] / 255;
      out[o] = Math.round(rgba[i] * a + background[0] * (1 - a));
      out[o + 1] = Math.round(rgba[i + 1] * a + background[1] * (1 - a));
      out[o + 2] = Math.round(rgba[i + 2] * a + background[2] * (1 - a));
    }
  }
  return out;
}

/**
 * Encode RGBA pixels as an RGB PNG (no alpha channel).
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba Pixel data from `getImageData`.
 * @param {number} width
 * @param {number} height
 * @param {(bytes: Uint8Array) => Promise<Uint8Array>} deflate zlib compressor.
 * @returns {Promise<Uint8Array>}
 */
export async function encodeOpaquePng(rgba, width, height, deflate = browserDeflate) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const compressed = await deflate(rgbaToRgbScanlines(rgba, width, height));
  const parts = [new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

/** zlib-compress bytes with the browser's CompressionStream ('deflate' = zlib format). */
export async function browserDeflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
