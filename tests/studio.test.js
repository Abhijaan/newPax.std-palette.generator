import test from 'node:test';
import assert from 'node:assert/strict';
import { placeArtwork, snapToCentre, canvasToArtwork } from '../assets/js/studio/geometry.js';
import { floodErase, findBackgroundPoint } from '../assets/js/studio/flood.js';
import { OUTPUTS, defaultSettings, outputById, pngWidth, artworkRect } from '../assets/js/studio/outputs.js';
import { createHistory } from '../assets/js/studio/history.js';

test('placeArtwork centres and fits artwork inside padding', () => {
  const rect = placeArtwork({ srcW: 100, srcH: 50, boxW: 200, boxH: 200, padding: 0.1 });
  assert.deepEqual(rect, { x: 20, y: 60, w: 160, h: 80 });
});

test('placeArtwork applies scale and offsets as fractions of the canvas', () => {
  const rect = placeArtwork({ srcW: 10, srcH: 10, boxW: 100, boxH: 100, scale: 0.5, offsetX: 0.1, offsetY: -0.1 });
  assert.deepEqual(rect, { x: 35, y: 15, w: 50, h: 50 });
});

test('placeArtwork uses the shorter side for padding on wide canvases', () => {
  const rect = placeArtwork({ srcW: 10, srcH: 10, boxW: 120, boxH: 18, padding: 0.1 });
  assert.ok(Math.abs(rect.h - (18 - 2 * 1.8)) < 1e-9);
});

test('snapToCentre and canvasToArtwork', () => {
  assert.equal(snapToCentre(0.01), 0);
  assert.equal(snapToCentre(0.05), 0.05);
  assert.deepEqual(canvasToArtwork({ x: 60, y: 60 }, { x: 20, y: 20, w: 80, h: 80 }), { u: 0.5, v: 0.5 });
});

function image(width, height, fill) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [r, g, b] = fill(x, y);
    pixels.set([r, g, b, 255], (y * width + x) * 4);
  }
  return pixels;
}

test('floodErase removes only the connected similar region', () => {
  // White background with a red 4×4 square in the middle.
  const pixels = image(10, 10, (x, y) => (x >= 3 && x < 7 && y >= 3 && y < 7 ? [255, 0, 0] : [255, 255, 255]));
  const erased = floodErase(pixels, 10, 10, 0, 0, 10);
  assert.equal(erased, 100 - 16);
  assert.equal(pixels[(5 * 10 + 5) * 4 + 3], 255, 'red square stays');
  assert.equal(pixels[3], 0, 'corner is transparent');
});

test('findBackgroundPoint picks the large edge-touching region', () => {
  const pixels = image(40, 40, (x, y) => (x > 15 && x < 25 && y > 15 && y < 25 ? [0, 0, 0] : [240, 240, 240]));
  const point = findBackgroundPoint(pixels, 40, 40, 10);
  assert.ok(point.count > 40 * 40 * 0.9);
});

test('every output has defaults and a positive canvas', () => {
  const settings = defaultSettings();
  for (const output of OUTPUTS) {
    const { w, h } = output.canvas(settings[output.id]);
    assert.ok(w > 0 && h > 0, output.id);
  }
});

test('splash canvas follows the Android spec and PNG resolution never changes it', () => {
  const splash = outputById('splash');
  const s = { ...defaultSettings().splash };
  assert.equal(splash.canvas(s).w, 288);
  assert.equal(splash.canvas({ ...s, background: true }).w, 240);
  assert.equal(pngWidth(splash, { ...s, resolution: 3 }), 864);
  assert.equal(splash.canvas({ ...s, resolution: 3 }).w, 288);
  assert.equal(pngWidth(splash, { ...s, resolution: 'custom', customSize: 9999 }), 4096);
});

test('artworkRect scales with output width', () => {
  const brand = outputById('brand');
  const s = defaultSettings().brand;
  const at1 = artworkRect(brand, s, { w: 100, h: 100 });
  const at3 = artworkRect(brand, s, { w: 100, h: 100 }, 600);
  assert.ok(Math.abs(at3.w - at1.w * 3) < 1e-9);
});

test('history undo and redo restore snapshots', () => {
  const history = createHistory();
  history.push({ v: 1 });
  const undone = history.undo({ v: 2 });
  assert.deepEqual(undone, { v: 1 });
  assert.deepEqual(history.redo({ v: 1 }), { v: 2 });
  assert.equal(history.canRedo, false);
});

import { parseColour, lightness, roleFor, monoPixels } from '../assets/js/studio/mono.js';

test('parseColour and lightness handle hex, short hex, rgb and names', () => {
  assert.deepEqual(parseColour('#fff'), [255, 255, 255]);
  assert.deepEqual(parseColour('rgb(10, 20, 30)'), [10, 20, 30]);
  assert.ok(Math.abs(lightness('white') - 1) < 1e-9);
  assert.equal(lightness('#000000'), 0);
});

test('roleFor: light shapes become cut-outs, manual choices and invert win', () => {
  const settings = { threshold: 60, invert: false, roles: {} };
  assert.equal(roleFor({ nid: 'a', fill: '#FFFFFF' }, settings), 'cut');
  assert.equal(roleFor({ nid: 'b', fill: '#E4572E' }, settings), 'fill');
  assert.equal(roleFor({ nid: 'b', fill: '#E4572E' }, { ...settings, invert: true }), 'cut');
  assert.equal(roleFor({ nid: 'a', fill: '#FFFFFF' }, { ...settings, roles: { a: 'fill' } }), 'fill');
});

test('monoPixels keeps dark pixels in the icon colour and clears light ones', () => {
  const pixels = new Uint8ClampedArray([20, 20, 20, 255, 250, 250, 250, 255]);
  monoPixels(pixels, { threshold: 60, invert: false, colour: '#FFFFFF' });
  assert.deepEqual([...pixels], [255, 255, 255, 255, 255, 255, 255, 0]);
});

test('notification output: 24 dp canvas, mono, five densities', async () => {
  const { outputById: get, NOTIFICATION_DENSITIES } = await import('../assets/js/studio/outputs.js');
  const n = get('notification');
  assert.equal(n.canvas(n.defaults).w, 24);
  assert.ok(n.mono);
  assert.deepEqual(NOTIFICATION_DENSITIES.map(([, f]) => 24 * f), [24, 36, 48, 72, 96]);
});

test('splash and brand icon offer rounded corners, other outputs do not', () => {
  const rounded = OUTPUTS.filter(o => o.roundCorners).map(o => o.id);
  assert.deepEqual(rounded.sort(), ['brand', 'splash']);
  assert.equal(outputById('splash').defaults.radius, 0);
});

/* ---------- eraser with confirmation, crop ---------- */
import { colourRegion, eraseRegion } from '../assets/js/studio/flood.js';
import { defaultCrop } from '../assets/js/studio/artwork.js';

test('eraseRegion: connected by default, every matching pixel with all', () => {
  // 6 × 1 row: red, white, red, red, white, blue
  const row = [[255, 0, 0], [255, 255, 255], [255, 0, 0], [255, 0, 0], [255, 255, 255], [0, 0, 255]];
  const pixels = new Uint8ClampedArray(row.flatMap(c => [...c, 255]));
  const point = { u: 0, v: 0 };
  assert.equal(eraseRegion(pixels, 6, 1, point, 10).length, 1);
  assert.equal(eraseRegion(pixels, 6, 1, { ...point, all: true }, 10).length, 3);
  assert.equal(colourRegion(pixels, 6, 1, 5, 0, 10).length, 1);
});

test('defaultCrop: square and circle are centred 1:1 boxes; free starts with the whole artwork', () => {
  const sq = defaultCrop('square', { w: 400, h: 200 });
  assert.deepEqual({ x: sq.x, y: sq.y, w: sq.w, h: sq.h }, { x: 0.25, y: 0, w: 0.5, h: 1 });
  assert.equal(defaultCrop('circle', { w: 100, h: 300 }).h * 300, 100);
  assert.deepEqual(defaultCrop('rect', { w: 10, h: 10 }), { shape: 'rect', x: 0, y: 0, w: 1, h: 1 });
});
