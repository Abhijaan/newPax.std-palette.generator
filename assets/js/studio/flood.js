/**
 * Pixel algorithms for the Brand Icon magic eraser.
 * Work on raw RGBA arrays so they run in Node tests and in the browser.
 */

/**
 * Make the connected region around (x, y) transparent.
 * Pixels join the region when every RGB channel is within `tolerance` (0 to 100 %) of the start pixel.
 *
 * @param {Uint8ClampedArray} pixels RGBA data, modified in place.
 * @param {number} width
 * @param {number} height
 * @param {number} x
 * @param {number} y
 * @param {number} tolerance
 * @returns {number} How many pixels were erased.
 */
export function floodErase(pixels, width, height, x, y, tolerance) {
  const region = connectedRegion(pixels, width, height, x, y, tolerance);
  for (let i = 0; i < region.length; i += 1) pixels[region[i] * 4 + 3] = 0;
  return region.length;
}

/** Indices of pixels connected to (x, y) with a similar colour. Skips transparent pixels. */
export function connectedRegion(pixels, width, height, x, y, tolerance) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= width || y >= height) return new Int32Array(0);
  const start = (y * width + x) * 4;
  if (pixels[start + 3] < 24) return new Int32Array(0);
  const [r, g, b] = [pixels[start], pixels[start + 1], pixels[start + 2]];
  const tol = Math.max(0, Number(tolerance) || 0) * 2.55;

  const total = width * height;
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total); // each pixel is pushed at most once
  const found = new Int32Array(total);
  let top = 0;
  let count = 0;
  stack[top++] = y * width + x;
  visited[y * width + x] = 1;

  while (top > 0) {
    const index = stack[--top];
    const i = index * 4;
    if (pixels[i + 3] < 24 || Math.abs(pixels[i] - r) > tol || Math.abs(pixels[i + 1] - g) > tol || Math.abs(pixels[i + 2] - b) > tol) continue;
    found[count++] = index;
    const px = index % width;
    const neighbours = [px > 0 ? index - 1 : -1, px < width - 1 ? index + 1 : -1, index - width, index + width];
    for (const n of neighbours) {
      if (n >= 0 && n < total && !visited[n]) { visited[n] = 1; stack[top++] = n; }
    }
  }
  return found.subarray(0, count);
}

/**
 * Guess the background: the largest flat region found from a 9 × 9 grid of sample points,
 * preferring regions that touch the edge. Returns null when nothing covers 2.5 % of the image.
 */
export function findBackgroundPoint(pixels, width, height, tolerance) {
  const samples = [0.02, 0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 0.98];
  const minArea = Math.max(12, Math.floor(width * height * 0.025));
  const claimed = new Uint8Array(width * height);
  let best = null;

  for (const sy of samples) for (const sx of samples) {
    const x = Math.round(sx * (width - 1));
    const y = Math.round(sy * (height - 1));
    if (claimed[y * width + x]) continue;
    const region = connectedRegion(pixels, width, height, x, y, tolerance);
    let touchesEdge = false;
    for (let i = 0; i < region.length; i += 1) {
      const index = region[i];
      claimed[index] = 1;
      const px = index % width;
      const py = (index - px) / width;
      if (px === 0 || py === 0 || px === width - 1 || py === height - 1) touchesEdge = true;
    }
    if (region.length < minArea) continue;
    const score = region.length * (touchesEdge ? 1.12 : 1);
    if (!best || score > best.score) best = { x, y, count: region.length, score };
  }
  return best;
}

/** Indices of every pixel (connected or not) within `tolerance` of the colour at (x, y). */
export function colourRegion(pixels, width, height, x, y, tolerance) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= width || y >= height) return new Int32Array(0);
  const start = (y * width + x) * 4;
  if (pixels[start + 3] < 24) return new Int32Array(0);
  const [r, g, b] = [pixels[start], pixels[start + 1], pixels[start + 2]];
  const tol = Math.max(0, Number(tolerance) || 0) * 2.55;
  const found = new Int32Array(width * height);
  let count = 0;
  for (let index = 0; index < width * height; index += 1) {
    const i = index * 4;
    if (pixels[i + 3] >= 24 && Math.abs(pixels[i] - r) <= tol && Math.abs(pixels[i + 1] - g) <= tol && Math.abs(pixels[i + 2] - b) <= tol) found[count++] = index;
  }
  return found.subarray(0, count);
}

/** The region an eraser point removes: connected pixels, or every pixel of that colour when `all` is set. */
export function eraseRegion(pixels, width, height, point, tolerance) {
  const x = point.u * (width - 1);
  const y = point.v * (height - 1);
  const tol = point.tol ?? tolerance;
  return point.all ? colourRegion(pixels, width, height, x, y, tol) : connectedRegion(pixels, width, height, x, y, tol);
}
