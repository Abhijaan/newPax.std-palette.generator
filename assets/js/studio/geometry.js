/**
 * Artwork placement maths, shared by every output, preview and export.
 * One formula everywhere, so the same padding looks the same on Android and iOS.
 * Pure functions, no DOM.
 */

/**
 * Place artwork inside a canvas.
 *
 * @param {object} input
 * @param {number} input.srcW Artwork width (any unit).
 * @param {number} input.srcH Artwork height.
 * @param {number} input.boxW Canvas width.
 * @param {number} input.boxH Canvas height.
 * @param {number} [input.padding=0] Space on each side, as a fraction of the canvas's shorter side (0 to 0.4).
 * @param {number} [input.scale=1] Extra scale after fitting (1 = fits exactly).
 * @param {number} [input.offsetX=0] Horizontal move, as a fraction of canvas width.
 * @param {number} [input.offsetY=0] Vertical move, as a fraction of canvas height.
 * @returns {{x: number, y: number, w: number, h: number}} Artwork rectangle in canvas units.
 */
export function placeArtwork({ srcW, srcH, boxW, boxH, padding = 0, scale = 1, offsetX = 0, offsetY = 0 }) {
  if (!(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) throw new Error('Artwork and canvas need positive sizes.');
  const pad = clamp(padding, 0, 0.4) * Math.min(boxW, boxH);
  const fit = Math.min((boxW - 2 * pad) / srcW, (boxH - 2 * pad) / srcH) * Math.max(0.05, scale);
  const w = srcW * fit;
  const h = srcH * fit;
  return { x: (boxW - w) / 2 + offsetX * boxW, y: (boxH - h) / 2 + offsetY * boxH, w, h };
}

/** Snap an offset to 0 (centred) when it is within `threshold`. */
export function snapToCentre(offset, threshold = 0.015) {
  return Math.abs(offset) < threshold ? 0 : offset;
}

/** Map a point on the canvas to normalised artwork coordinates (0 to 1). */
export function canvasToArtwork(point, rect) {
  return { u: (point.x - rect.x) / rect.w, v: (point.y - rect.y) / rect.h };
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}
