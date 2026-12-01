/**
 * PNG to SVG, in two steps:
 *   1. analyse(): reduce the image to a few flat colours and label every pixel.
 *   2. buildSvg(): trace each colour as smooth outlines and write the SVG.
 * Splitting them keeps sliders fast: changing detail or corners re-traces
 * without re-analysing colours. Pure functions (Node-testable).
 *
 * Colours are stacked like a screen print: the largest area goes at the
 * bottom, and each layer also covers the areas of the layers above it, so
 * shapes never leave hairline gaps between colours.
 */
import { blendCandidates, borderColour, choosePalette, labelPixels, samplePixels, toHex } from './quantize.js';
import { loopArea, traceMask } from './trace.js';
import { densify, detectShape, fitLoop, fittedPath } from './fit.js';
import { regularize } from './regularize.js';

/** Starting points for common artwork. Values: colours, detail (px), corners (°), specks (px²). */
export const PRESETS = {
  // Tuned on the test bench (tests/bench): lower detail = closer fit, corners = turn angle that counts as a corner.
  logo: { label: 'Logo', colours: 'auto', detail: 0.5, corners: 65, specks: 4 },
  icon: { label: 'Icon', colours: 'auto', detail: 0.45, corners: 60, specks: 2 },
  text: { label: 'Text', colours: 'auto', detail: 0.4, corners: 60, specks: 2 },
  detailed: { label: 'Detailed', colours: 8, detail: 0.3, corners: 70, specks: 1 }
};

/**
 * @param {{data: Uint8ClampedArray, width: number, height: number}} image Working image (possibly upscaled).
 * @param {{colours: 'auto'|number, removeBackground: 'auto'|boolean}} options
 */
export function analyse(image, { colours = 'auto', removeBackground = 'auto', scale = 1 } = {}) {
  const { data, width, height } = image;
  const samples = samplePixels(data);
  let palette = choosePalette(samples, colours);
  let labels = labelPixels(data, palette);
  if (colours === 'auto') {
    // Drop anti-aliasing blends: in-between colours that only form thin bands.
    // Candidates: colours between two bigger colours, or any small colour (edge blends against several neighbours).
    const share = i => labels.reduce((n, l) => n + (l === i ? 1 : 0), 0) / labels.length;
    const lineBlends = blendCandidates(palette, samples);
    const thin = palette.map((_, i) => i).filter(i => {
      if (palette.length < 2) return false;
      const thickness = averageThickness(labels, width, height, i) / scale;
      return thickness < 1.6 && (lineBlends.includes(i) || share(i) < 0.08);
    });
    if (thin.length) {
      palette = palette.filter((_, i) => !thin.includes(i));
      labels = labelPixels(data, palette);
    }
  }

  const area = new Array(palette.length).fill(0);
  let transparent = 0;
  for (let i = 0; i < labels.length; i += 1) { if (labels[i] < 0) transparent += 1; else area[labels[i]] += 1; }

  const hasTransparency = transparent > labels.length * 0.01;
  const shouldRemove = removeBackground === true || (removeBackground === 'auto' && !hasTransparency);
  const background = shouldRemove ? borderColour(labels, width, height) : -1;

  return {
    width, height, labels,
    background,
    colours: palette.map((rgb, index) => ({ index, hex: toHex(rgb), area: area[index] / labels.length }))
  };
}

/**
 * Trace the analysed image into SVG markup.
 * @param {object} analysis Result of analyse().
 * @param {object} options
 * @param {number} options.detail Allowed deviation in original pixels (lower = closer fit, more nodes).
 * @param {number} options.corners Turns sharper than this many degrees become corners.
 * @param {number} options.specks Drop shapes smaller than this many original pixels².
 * @param {boolean} [options.shapes=true] Replace outlines with exact circles, ellipses and rectangles when they fit.
 * @param {number} options.scale Working upscale factor (coordinates are divided by it).
 * @param {Record<number, {hex?: string, hidden?: boolean}>} [options.edits] Per-colour changes.
 */
export function buildSvg(analysis, { detail = 0.9, corners = 55, specks = 4, shapes = true, tidy = true, tidySnap = 0.6, tidyAngle = 3, minThickness = 0.9, scale = 1, edits = {}, cornerWindowFactor = 0.8 } = {}) {
  const { width, height, labels, background } = analysis;
  const visible = analysis.colours
    .filter(c => c.index !== background && !edits[c.index]?.hidden && c.area > 0)
    .sort((a, b) => b.area - a.area); // biggest first = drawn at the bottom

  const tolerance = Math.max(0.5, detail * scale * 0.5);
  const shapeTolerance = Math.max(tolerance, 0.7 * scale);
  const cornerWindow = Math.max(3, Math.round(cornerWindowFactor * scale));
  const minArea = specks * scale * scale;
  const overlap = Math.max(1, Math.round(Math.min(tolerance, 0.5 * scale)));

  const z = new Int16Array(labels.length).fill(-1); // drawing order of each pixel's colour
  visible.forEach((colour, i) => { for (let p = 0; p < labels.length; p += 1) if (labels[p] === colour.index) z[p] = i; });

  const counts = { circle: 0, ellipse: 0, rect: 0, path: 0 };
  let nodes = 0;
  const layers = []; // per colour: { hex, items: [{shape} | {loops: fitted[]}] }
  visible.forEach((colour, i) => {
    // This colour's pixels.
    const mask = new Uint8Array(labels.length);
    for (let p = 0; p < labels.length; p += 1) mask[p] = z[p] === i ? 1 : 0;
    // A hole filled by a colour drawn on top is not a real cut-out: keep the shape underneath whole
    // (a circle with a tick on it stays a circle). Holes that show transparency stay cut out.
    fillCoveredHoles(mask, width, height, p => z[p] > i);
    // Grow under the colours drawn on top (hidden there) so no hairline gaps show, without fattening visible edges.
    growInto(mask, width, height, overlap, p => z[p] > i);

    const loops = traceMask(mask, width, height).filter(loop => Math.abs(loopArea(loop)) >= minArea);
    const items = [];
    for (const { outer, holes } of groupHoles(loops)) {
      // Slivers: colour fringes along another colour's edge, under ~1 px thick. Not real artwork.
      if (thickness(outer) / scale < minThickness) continue;
      const shape = shapes && !holes.length ? detectShape(densify(outer, 1), shapeTolerance) : null;
      if (shape) { counts[shape.type] += 1; items.push({ shape }); continue; }
      const fitted = [outer, ...holes].map(loop => fitLoop(densify(loop, 1), { tolerance, cornerAngle: corners, cornerWindow }));
      fitted.forEach(f => { nodes += f.segments.length; });
      counts.path += 1;
      items.push({ loops: fitted });
    }
    if (items.length) layers.push({ hex: edits[colour.index]?.hex || colour.hex, items });
  });

  // Tidy-up: exact horizontals/verticals, shared tops, baselines and stem edges across the whole image.
  if (tidy) {
    const allLoops = layers.flatMap(l => l.items.flatMap(item => item.loops || []));
    const rects = layers.flatMap(l => l.items.filter(item => item.shape?.type === 'rect').map(item => item.shape));
    regularize(allLoops, rects, { snap: tidySnap * scale, minLength: 2 * scale, angle: tidyAngle });
  }

  const groups = layers.map(({ hex, items }) => `<g fill="${hex}">${items.map(item => (item.shape
    ? shapeMarkup(item.shape, scale)
    : `<path fill-rule="evenodd" d="${item.loops.map(f => fittedPath(f, scale)).join('')}"/>`)).join('')}</g>`);

  const w = round(width / scale);
  const h = round(height / scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${groups.join('')}</svg>`;
  return { svg, paths: groups.length, nodes, shapes: counts, bytes: svg.length };
}

/** Average thickness of a closed outline: 2 × area ÷ perimeter. */
function thickness(loop) {
  let perimeter = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    perimeter += Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
  }
  return perimeter ? (2 * Math.abs(loopArea(loop))) / perimeter : 0;
}

/**
 * Fill enclosed areas of a mask, but only pixels where `covered(index)` is true
 * (pixels of colours drawn on top). Uses a flood fill from the image border.
 */
export function fillCoveredHoles(mask, width, height, covered) {
  const outside = new Uint8Array(mask.length);
  const stack = [];
  const push = i => { if (!mask[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < width; x += 1) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { push(y * width); push(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < mask.length - width) push(i + width);
  }
  for (let i = 0; i < mask.length; i += 1) if (!mask[i] && !outside[i] && covered(i)) mask[i] = 1;
}

/** Grow a mask by `radius` pixels, but only into pixels where `allowed(index)` is true. */
function growInto(mask, width, height, radius, allowed) {
  for (let r = 0; r < radius; r += 1) {
    const add = [];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (mask[i] || !allowed(i)) continue;
      if ((x > 0 && mask[i - 1]) || (x < width - 1 && mask[i + 1]) || (y > 0 && mask[i - width]) || (y < height - 1 && mask[i + width])) add.push(i);
    }
    for (const i of add) mask[i] = 1;
  }
}

/** Pair each outer outline with the holes inside it (holes run the opposite direction). */
export function groupHoles(loops) {
  if (!loops.length) return [];
  const biggest = loops.reduce((a, b) => (Math.abs(loopArea(b)) > Math.abs(loopArea(a)) ? b : a));
  const outerSign = Math.sign(loopArea(biggest));
  const outers = loops.filter(l => Math.sign(loopArea(l)) === outerSign).map(outer => ({ outer, holes: [], area: Math.abs(loopArea(outer)) }));
  for (const hole of loops.filter(l => Math.sign(loopArea(l)) !== outerSign)) {
    const probe = hole[0];
    const owners = outers.filter(o => pointInPolygon(probe, o.outer)).sort((a, b) => a.area - b.area);
    (owners[0] || outers[0]).holes.push(hole);
  }
  return outers;
}

function pointInPolygon([px, py], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function shapeMarkup(shape, scale) {
  const f = v => round(v / scale);
  if (shape.type === 'circle') return `<circle cx="${f(shape.cx)}" cy="${f(shape.cy)}" r="${f(shape.r)}"/>`;
  if (shape.type === 'ellipse') return `<ellipse cx="${f(shape.cx)}" cy="${f(shape.cy)}" rx="${f(shape.rx)}" ry="${f(shape.ry)}"/>`;
  return `<rect x="${f(shape.x)}" y="${f(shape.y)}" width="${f(shape.w)}" height="${f(shape.h)}"${shape.rx ? ` rx="${f(shape.rx)}"` : ''}/>`;
}

const round = n => Math.round(n * 100) / 100;

/** Average stroke thickness of one colour in pixels: 2 × area ÷ outline length. */
export function averageThickness(labels, width, height, index) {
  let area = 0;
  let edges = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== index) continue;
      area += 1;
      if (x === 0 || labels[i - 1] !== index) edges += 1;
      if (x === width - 1 || labels[i + 1] !== index) edges += 1;
      if (y === 0 || labels[i - width] !== index) edges += 1;
      if (y === height - 1 || labels[i + width] !== index) edges += 1;
    }
  }
  return edges ? (2 * area) / edges : 0;
}
