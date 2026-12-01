/**
 * Test bench: traces every fixture and scores the SVG against the true shapes.
 * Open tests/bench/ in the browser (same local server as the app).
 * Results are also exposed as window.benchResults for automated runs.
 */
import { traceImage } from '../../assets/js/vector/trace-image.js';
import { PRESETS } from '../../assets/js/vector/vectorize.js';

const SETTINGS = { ...PRESETS.logo, removeBackground: false, smoothEdges: true, shapes: true };
// Tuning: override any numeric setting from the URL, e.g. ?corners=40&detail=0.6
const parse = v => (v === 'true' ? true : v === 'false' ? false : Number.isNaN(Number(v)) ? v : Number(v));
for (const [key, value] of new URLSearchParams(location.search)) SETTINGS[key] = parse(value);
const load = src => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });

function pixels(image, width, height, smooth = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = smooth;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

/** Label pixels by nearest palette colour (-1 = transparent). */
function labels(data, palette) {
  const out = new Int16Array(data.length / 4);
  for (let i = 0; i < out.length; i += 1) {
    const o = i * 4;
    if (data[o + 3] < 128) { out[i] = -1; continue; }
    let best = 0;
    let bd = Infinity;
    palette.forEach((c, k) => { const d = (data[o] - c[0]) ** 2 + (data[o + 1] - c[1]) ** 2 + (data[o + 2] - c[2]) ** 2; if (d < bd) { bd = d; best = k; } });
    out[i] = best;
  }
  return out;
}

/** Average IoU over colours (and transparency) that cover at least 0.2% of the truth. */
function score(truth, traced, count) {
  let same = 0;
  const ious = [];
  for (let k = -1; k < count; k += 1) {
    let inter = 0, union = 0, area = 0;
    for (let i = 0; i < truth.length; i += 1) {
      const a = truth[i] === k;
      const b = traced[i] === k;
      if (a) area += 1;
      if (a && b) inter += 1;
      if (a || b) union += 1;
    }
    if (area > truth.length * 0.002) ious.push(inter / union);
  }
  for (let i = 0; i < truth.length; i += 1) if (truth[i] === traced[i]) same += 1;
  return { iou: ious.reduce((a, b) => a + b, 0) / ious.length, agreement: same / truth.length };
}

async function run() {
  const manifest = await (await fetch('../fixtures/manifest.json')).json();
  const results = [];
  for (const fixture of manifest) {
    const input = await load(`../fixtures/${fixture.input}`);
    const started = performance.now();
    const { analysis, result } = traceImage(input, SETTINGS);
    const ms = Math.round(performance.now() - started);
    const W = input.naturalWidth * 4;
    const H = input.naturalHeight * 4;
    const truthImage = fixture.truth ? await load(`../fixtures/${fixture.truth}`) : input;
    const svgImage = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`);
    const palette = analysis.colours.map(c => [1, 3, 5].map(i => Number.parseInt(c.hex.slice(i, i + 2), 16)));
    const s = score(labels(pixels(truthImage, W, H), palette), labels(pixels(svgImage, W, H), palette), palette.length);
    const found = Object.entries(result.shapes).filter(([, n]) => n).map(([t, n]) => `${n} ${t}`).join(', ');
    results.push({ name: fixture.name, iou: s.iou, agreement: s.agreement, nodes: result.nodes, bytes: result.bytes, ms, found, svg: result.svg });
    const row = document.createElement('tr');
    row.innerHTML = `<td>${fixture.name}</td><td><img src="../fixtures/${fixture.input}" alt=""></td><td><img src="${svgImage.src}" alt=""></td>
      <td class="score">${(s.iou * 100).toFixed(1)}%</td><td>${(s.agreement * 100).toFixed(2)}%</td><td>${found}</td><td>${result.nodes}</td><td>${(result.bytes / 1024).toFixed(1)} KB</td><td>${ms} ms</td>`;
    document.getElementById('rows').append(row);
  }
  const mean = results.reduce((a, r) => a + r.iou, 0) / results.length;
  document.getElementById('summary').textContent = `Average shape match: ${(mean * 100).toFixed(2)}%`;
  window.benchResults = { mean, results };
}

run().catch(error => { document.getElementById('summary').textContent = `Bench failed: ${error.message}`; window.benchResults = { error: error.message }; });
