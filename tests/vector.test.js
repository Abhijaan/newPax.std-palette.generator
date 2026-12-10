import test from 'node:test';
import assert from 'node:assert/strict';
import { traceMask, loopArea, simplifyLoop, loopToPath } from '../assets/js/vector/trace.js';
import { choosePalette, kmeans, labelPixels, borderColour } from '../assets/js/vector/quantize.js';
import { analyse, buildSvg } from '../assets/js/vector/vectorize.js';

function maskFrom(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const mask = new Uint8Array(width * height);
  rows.forEach((row, y) => [...row].forEach((c, x) => { mask[y * width + x] = c === '#' ? 1 : 0; }));
  return { mask, width, height };
}

test('traceMask: a filled square is one loop with 4 corners and its area', () => {
  const { mask, width, height } = maskFrom(['....', '.##.', '.##.', '....']);
  const loops = traceMask(mask, width, height);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 4);
  assert.equal(Math.abs(loopArea(loops[0])), 4);
});

test('traceMask: a ring gives an outer loop and a hole in the opposite direction', () => {
  const { mask, width, height } = maskFrom(['#####', '#...#', '#...#', '#####']);
  const loops = traceMask(mask, width, height);
  assert.equal(loops.length, 2);
  const areas = loops.map(loopArea).sort((a, b) => Math.abs(b) - Math.abs(a));
  assert.equal(Math.abs(areas[0]), 20);
  assert.equal(Math.abs(areas[1]), 6);
  assert.ok(Math.sign(areas[0]) !== Math.sign(areas[1]));
});

test('traceMask: diagonal pixels stay separate shapes', () => {
  const { mask, width, height } = maskFrom(['#.', '.#']);
  assert.equal(traceMask(mask, width, height).length, 2);
});

test('simplifyLoop collapses a pixel staircase into a few points', () => {
  const rows = [];
  for (let y = 0; y < 40; y += 1) rows.push([...Array(40)].map((_, x) => (Math.hypot(x - 19.5, y - 19.5) < 16 ? '#' : '.')).join(''));
  const { mask, width, height } = maskFrom(rows);
  const [loop] = traceMask(mask, width, height);
  const simple = simplifyLoop(loop, 0.8);
  assert.ok(loop.length > 40);
  assert.ok(simple.length < loop.length / 2, `${simple.length} of ${loop.length}`);
  const d = loopToPath(simple, 60);
  assert.match(d, /^M[\d.]+ [\d.]+Q/);
  assert.match(d, /Z$/);
});

test('kmeans and choosePalette find the flat colours of a two-colour image', () => {
  const samples = [...Array(500)].map((_, i) => (i % 2 ? [255, 255, 255] : [228, 87, 46]));
  assert.equal(kmeans(samples, 2).centres.length, 2);
  assert.equal(choosePalette(samples, 'auto').length, 2);
});

test('analyse + buildSvg: white background is removed, the shape is traced', () => {
  const width = 30;
  const height = 30;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = Math.hypot(x - 14.5, y - 14.5) < 10;
    data.set(inside ? [32, 41, 79, 255] : [255, 255, 255, 255], (y * width + x) * 4);
  }
  const analysis = analyse({ data, width, height });
  assert.equal(analysis.colours.length, 2);
  assert.notEqual(analysis.background, -1);
  const labels = labelPixels(data, analysis.colours.map(c => [Number.parseInt(c.hex.slice(1, 3), 16), Number.parseInt(c.hex.slice(3, 5), 16), Number.parseInt(c.hex.slice(5, 7), 16)]));
  assert.equal(borderColour(labels, width, height), analysis.background);
  const result = buildSvg(analysis, { detail: 0.8 });
  assert.equal(result.paths, 1);
  assert.match(result.svg, /fill="#20294F"/);
  assert.match(result.svg, /viewBox="0 0 30 30"/);
});

import { dropEdgeBlends } from '../assets/js/vector/quantize.js';

test('dropEdgeBlends removes the grey edge colour of black text on white', () => {
  const samples = [...Array(1000)].map((_, i) => (i < 700 ? [255, 255, 255] : i < 950 ? [5, 5, 5] : [124, 124, 124]));
  const kept = dropEdgeBlends([[255, 255, 255], [5, 5, 5], [124, 124, 124]], samples);
  assert.deepEqual(kept, [[255, 255, 255], [5, 5, 5]]);
});

test('dropEdgeBlends keeps a real third colour', () => {
  const samples = [...Array(1000)].map((_, i) => (i < 600 ? [255, 255, 255] : i < 850 ? [32, 41, 79] : [228, 87, 46]));
  assert.equal(dropEdgeBlends([[255, 255, 255], [32, 41, 79], [228, 87, 46]], samples).length, 3);
});

import { detectShape, densify, findCorners } from '../assets/js/vector/fit.js';
import { fillCoveredHoles } from '../assets/js/vector/vectorize.js';

const ring = (cx, cy, r, n = 120) => [...Array(n)].map((_, i) => [cx + r * Math.cos(i / n * Math.PI * 2), cy + r * Math.sin(i / n * Math.PI * 2)]);

test('detectShape recognises a circle, a pill-shaped bar and a rectangle', () => {
  assert.equal(detectShape(ring(50, 50, 30), 1).type, 'circle');
  const bar = [];
  for (let x = 0; x <= 200; x += 2) { bar.push([x, 0]); }
  for (let x = 200; x >= 0; x -= 2) { bar.push([x, 4]); }
  assert.equal(detectShape(bar, 1).type, 'rect');
  const square = densify([[0, 0], [40, 0], [40, 30], [0, 30]], 0);
  const shape = detectShape(square, 1);
  assert.equal(shape.type, 'rect');
  assert.equal(shape.rx, 0);
});

test('findCorners finds the 4 corners of a square and none on a circle', () => {
  assert.equal(findCorners(densify([[0, 0], [40, 0], [40, 40], [0, 40]], 1), 40, 3).length, 4);
  assert.equal(findCorners(ring(50, 50, 30, 190), 40, 3).length, 0);
});

test('fillCoveredHoles fills a hole covered by another colour but keeps a transparent hole', () => {
  // 5×5 ring of 1s; centre pixel is index 12.
  const ringMask = () => Uint8Array.from([1,1,1,1,1, 1,0,0,0,1, 1,0,0,0,1, 1,0,0,0,1, 1,1,1,1,1]);
  const covered = ringMask();
  fillCoveredHoles(covered, 5, 5, () => true);
  assert.equal(covered[12], 1);
  const transparent = ringMask();
  fillCoveredHoles(transparent, 5, 5, () => false);
  assert.equal(transparent[12], 0);
});

import { regularize, clusters } from '../assets/js/vector/regularize.js';

test('regularize makes a nearly level edge exact and aligns edges across shapes', () => {
  const a = [0, 10.2];
  const b = [50, 9.8];
  const c = [50, 30];
  const loop = { start: a, segments: [{ type: 'L', to: b }, { type: 'L', to: c }, { type: 'L', to: a }] };
  const rect = { x: 60, y: 10.3, w: 20, h: 20 };
  regularize([loop], [rect], { snap: 0.6, minLength: 2 });
  assert.equal(a[1], b[1], 'top edge is exactly horizontal');
  assert.ok(Math.abs(rect.y - a[1]) < 1e-9, 'rectangle top aligned with the edge');
  assert.ok(Math.abs(rect.y + rect.h - 30.3) < 1e-9, 'rectangle bottom did not move');
});

test('clusters split values that are far apart', () => {
  const groups = clusters([1, 1.3, 5, 5.2, 9].map(value => ({ value })), 0.5);
  assert.equal(groups.length, 3);
});

/* ---------- blurry logos and drop shadows ---------- */
import { edgeWidth, flatSamples } from '../assets/js/vector/quantize.js';
import { dissolveThinParts, findShadowPixels } from '../assets/js/vector/vectorize.js';

function rgbaFrom(width, height, colourAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [r, g, b] = colourAt(x, y);
    data.set([r, g, b, 255], (y * width + x) * 4);
  }
  return data;
}

test('edgeWidth: wider for a soft edge than a hard one', () => {
  const ramp = w => rgbaFrom(60, 60, x => { const t = Math.min(1, Math.max(0, (x - 30) / w + 0.5)); const v = Math.round(255 * (1 - t)); return [v, v, v]; });
  const hard = edgeWidth(ramp(1), 60, 60);
  const soft = edgeWidth(ramp(8), 60, 60);
  assert.ok(soft > hard, `${soft} > ${hard}`);
});

test('flatSamples: a small logo colour still gets votes next to a huge background', () => {
  const data = rgbaFrom(200, 200, (x, y) => (x > 90 && x < 110 && y > 90 && y < 110 ? [250, 210, 0] : [255, 255, 255]));
  const samples = flatSamples(data, 200, 200);
  const yellow = samples.filter(s => s[2] < 50).length;
  assert.ok(yellow / samples.length > 0.05, `yellow share ${yellow / samples.length}`);
});

test('dissolveThinParts: a 1 px halo dissolves, a thick block of the same colour stays', () => {
  const width = 40;
  const height = 20;
  // 0 = white, 1 = dark, 2 = mid grey. Ring of grey around a dark square, plus a thick grey block.
  const labels = new Int16Array(width * height);
  for (let y = 4; y < 12; y += 1) for (let x = 4; x < 12; x += 1) labels[y * width + x] = (x === 4 || x === 11 || y === 4 || y === 11) ? 2 : 1;
  for (let y = 4; y < 14; y += 1) for (let x = 24; x < 34; x += 1) labels[y * width + x] = 2;
  const palette = [[255, 255, 255], [40, 40, 40], [150, 150, 150]];
  const pixels = new Uint8ClampedArray(width * height * 4);
  labels.forEach((l, i) => pixels.set([...palette[l], 255], i * 4));
  dissolveThinParts(pixels, labels, palette, width, height, 2, 1.6);
  assert.equal(labels[4 * width + 4] === 2, false, 'ring dissolved');
  assert.equal(labels[8 * width + 28], 2, 'block kept');
});

test('findShadowPixels: an offset grey copy is a shadow, grey text beside it is not', () => {
  const width = 80;
  const height = 40;
  const labels = new Int16Array(width * height); // 0 background
  const palette = [[255, 255, 255], [250, 210, 0], [150, 150, 150]];
  for (let y = 8; y < 24; y += 1) for (let x = 8; x < 24; x += 1) labels[y * width + x] = 1; // yellow square
  for (let y = 12; y < 28; y += 1) for (let x = 12; x < 28; x += 1) if (!labels[y * width + x]) labels[y * width + x] = 2; // its shadow
  for (let y = 10; y < 30; y += 1) for (let x = 50; x < 54; x += 1) labels[y * width + x] = 2; // grey text stroke
  const shadow = new Set(findShadowPixels(labels, palette, width, height, 0, 1, 2));
  assert.ok(shadow.has(26 * width + 26), 'shadow found');
  assert.equal(shadow.has(20 * width + 51), false, 'text kept');
});
