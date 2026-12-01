/**
 * Artwork: the logo as either SVG markup or a PNG, plus everything needed to
 * place it on an output canvas as SVG (vector outputs) or pixels (Brand icon).
 */
import { placedSvg, cleanSvg, sourceViewBox } from './svg-source.js';
import { svgToCanvas } from '../core/snapshot.js';
import { floodErase } from './flood.js';

const XMLNS = 'http://www.w3.org/2000/svg';
const RASTER_MAX_SIDE = 1024;

/** Natural size of an artwork. */
export function artworkSize(art) {
  if (art.kind === 'svg') {
    const [, , w, h] = sourceViewBox(art.text);
    return { w, h };
  }
  return { w: art.width, h: art.height };
}

/** Artwork markup placed at `rect` (canvas units). */
export function artworkMarkup(art, rect, { forExport = false } = {}) {
  if (art.kind === 'svg') return placedSvg(art.text, rect, { forExport });
  return `<image href="${art.dataUrl}" x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" preserveAspectRatio="none"/>`;
}

/**
 * A complete output canvas as SVG.
 * @param {object} o
 * @param {number} o.width Canvas width.
 * @param {number} o.height Canvas height.
 * @param {string|null} o.background Fill colour, or null for transparent.
 * @param {number} [o.radius=0] Corner radius in canvas units (clips the artwork too).
 * @param {string} o.art Artwork markup from `artworkMarkup`.
 * @param {number} [o.outputWidth] Pixel width written on the root (defaults to width).
 * @param {number} [o.bgInset=0] Draw the background inset by this much on every side, without clipping the artwork.
 */
export function canvasSvg({ width, height, background, radius = 0, art, outputWidth = width, outputHeight = height, bgInset = 0 }) {
  if (bgInset > 0) {
    const side = width - bgInset * 2;
    const bgOnly = background ? `<rect x="${bgInset}" y="${bgInset}" width="${side}" height="${height - bgInset * 2}" rx="${radius}" fill="${background}"/>` : '';
    return `<svg xmlns="${XMLNS}" width="${outputWidth}" height="${outputHeight}" viewBox="0 0 ${width} ${height}">${bgOnly}<g data-art="">${art}</g></svg>`;
  }
  const clip = radius > 0
    ? `<defs><clipPath id="studio-canvas-clip"><rect width="${width}" height="${height}" rx="${radius}"/></clipPath></defs>`
    : '';
  const bg = background ? `<rect width="${width}" height="${height}" rx="${radius}" fill="${background}"/>` : '';
  return `<svg xmlns="${XMLNS}" width="${outputWidth}" height="${outputHeight}" viewBox="0 0 ${width} ${height}">${clip}<g${radius > 0 ? ' clip-path="url(#studio-canvas-clip)"' : ''}>${bg}<g data-art="">${art}</g></g></svg>`;
}

const rasterCache = new Map();

/** Rasterise the artwork once (longest side 1024 px) for pixel editing. Cached per source. */
export async function rasterizeArtwork(art) {
  const key = art.kind === 'svg' ? art.text : art.dataUrl;
  if (rasterCache.has(key)) return rasterCache.get(key);
  const { w, h } = artworkSize(art);
  const scale = RASTER_MAX_SIDE / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const promise = (async () => {
    if (art.kind === 'svg') {
      return svgToCanvas(withSize(cleanSvg(art.text), width, height), width, height);
    }
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The PNG could not be read.'));
      img.src = art.dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, 0, 0, width, height);
    return canvas;
  })();
  rasterCache.set(key, promise);
  if (rasterCache.size > 12) rasterCache.delete(rasterCache.keys().next().value);
  return promise;
}

/** Give an SVG root an explicit pixel size, replacing any existing width/height. */
function withSize(svg, width, height) {
  return svg.replace(/<svg\b([^>]*)>/, (match, attrs) => {
    const cleaned = attrs.replace(/\s(width|height|preserveAspectRatio)="[^"]*"/g, '');
    return `<svg${cleaned} width="${width}" height="${height}" preserveAspectRatio="none">`;
  });
}

/**
 * Apply magic-eraser points to the rasterised artwork.
 * Points are stored as fractions of the artwork (u, v in 0 to 1), so the same
 * edit gives the same result in the preview and at every export size.
 */
export async function erasedArtwork(art, points, tolerance) {
  const base = await rasterizeArtwork(art);
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(base, 0, 0);
  if (points.length) {
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (const p of points) floodErase(image.data, canvas.width, canvas.height, p.u * (canvas.width - 1), p.v * (canvas.height - 1), tolerance);
    ctx.putImageData(image, 0, 0);
  }
  return canvas;
}

/**
 * Draw an output canvas in pixels: rounded background, then the artwork at `rect`.
 * `rect` and `radius` are already in output pixels.
 */
export function composeRaster({ width, height, artCanvas, rect, background, radius = 0 }) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, radius);
    ctx.clip();
  }
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(artCanvas, rect.x, rect.y, rect.w, rect.h);
  return canvas;
}
