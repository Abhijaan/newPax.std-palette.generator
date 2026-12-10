/**
 * Browser glue for tracing an image: prepares the working image with canvas,
 * then runs the pure steps in vectorize.js. Shared by the PNG to SVG page and
 * the test bench, so both always measure the same pipeline.
 */
import { analyse, buildSvg } from './vectorize.js';

/** Longest side the image is traced at. Small images are enlarged so curves come out smooth. */
export const WORK_SIDE = 900;
const MAX_UPSCALE = 8;

/**
 * Draw the image at its working size. Enlarging with smoothing keeps the
 * anti-aliased edge information as sub-pixel position.
 * @param {HTMLImageElement|HTMLCanvasElement} image
 * @param {boolean} smoothEdges
 */
export function prepareWork(image, smoothEdges = true) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const longest = Math.max(width, height);
  const scale = smoothEdges ? Math.min(MAX_UPSCALE, WORK_SIDE / longest) : Math.min(1, WORK_SIDE * 1.5 / longest);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = smoothEdges;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, scale: w / width };
}

/** Full pipeline with one settings object (as used by the page). */
export function traceImage(image, settings) {
  const work = prepareWork(image, settings.smoothEdges !== false);
  const analysis = analyse(work, { colours: settings.colours, removeBackground: settings.removeBackground, scale: work.scale, removeShadows: settings.removeShadows !== false });
  const result = buildSvg(analysis, { ...settings, scale: work.scale, edits: settings.edits || {} });
  return { work, analysis, result };
}
