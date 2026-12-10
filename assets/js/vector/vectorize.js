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
import { blendCandidates, borderColour, choosePalette, labelPixels, samplePixels, flatSamples, edgeWidth, toHex } from './quantize.js';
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
export function analyse(image, { colours = 'auto', removeBackground = 'auto', scale = 1, removeShadows = true } = {}) {
  const { data, width, height } = image;
  const samples = flatSamples(data, width, height, { reach: scale });
  const blur = edgeWidth(data, width, height);
  let palette = choosePalette(samples, colours);
  let labels = labelPixels(data, palette);
  if (colours === 'auto') {
    // Drop anti-aliasing blends: in-between colours that only form thin bands.
    // Candidates: colours between two bigger colours, or any small colour (edge blends against several neighbours).
    const share = i => labels.reduce((n, l) => n + (l === i ? 1 : 0), 0) / labels.length;
    const lineBlends = blendCandidates(palette, samples);
    // Per piece, not per colour: a halo around text dissolves into its neighbours,
    // while a thick area of the same colour (a drop shadow, a real grey) stays.
    const candidates = palette.length < 2 ? [] : palette.map((_, i) => i).filter(i => lineBlends.includes(i) || share(i) < 0.08);
    // Blurry sources have wider blend bands, so the 'thin' limit follows the measured edge width.
    const thinLimit = Math.max(1.6 * scale, 0.6 * blur);
    for (const i of candidates) dissolveThinParts(data, labels, palette, width, height, i, thinLimit);
    const left = palette.map((_, i) => labels.some(l => l === i));
    if (left.includes(false)) {
      const remap = [];
      let n = 0;
      left.forEach((keep, i) => { remap[i] = keep ? n++ : -1; });
      palette = palette.filter((_, i) => left[i]);
      for (let p = 0; p < labels.length; p += 1) if (labels[p] >= 0) labels[p] = remap[labels[p]];
    }
  }

  let transparent = 0;
  for (let i = 0; i < labels.length; i += 1) if (labels[i] < 0) transparent += 1;
  const hasTransparency = transparent > labels.length * 0.01;
  const shouldRemove = removeBackground === true || (removeBackground === 'auto' && !hasTransparency);
  const background = shouldRemove ? borderColour(labels, width, height) : -1;

  // Drop shadows become background (or transparent when the source has no background).
  let shadowPixels = 0;
  if (removeShadows && colours === 'auto' && (background >= 0 || hasTransparency)) {
    const shadow = findShadowPixels(labels, palette, width, height, background, scale, blur);
    for (const i of shadow) labels[i] = background;
    shadowPixels = shadow.length;
  }

  const area = new Array(palette.length).fill(0);
  for (let i = 0; i < labels.length; i += 1) if (labels[i] >= 0) area[labels[i]] += 1;

  return {
    width, height, labels,
    background,
    shadowPixels,
    blur,
    colours: coreColours(data, labels, palette, width, height, Math.max(1, Math.round(blur / 2)))
      .map((rgb, index) => ({ index, hex: toHex(rgb), area: area[index] / labels.length }))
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

  // Blurry sources wobble along straight edges; allow a looser fit in proportion to the extra blur.
  const extraBlur = Math.max(0, (analysis.blur || 0) - 3 * scale);
  const tolerance = Math.max(0.5, detail * scale * 0.5) + 0.25 * extraBlur;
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
/**
 * Drop shadows: grey pieces that sit where the logo's solid shapes would land
 * if shifted a few pixels. Neighbouring grey pixels of any shade form one
 * piece, so a soft shadow made of a dark band and a light rim is found whole.
 * A piece counts when it touches the background, and shifting the solid
 * (non-grey) shapes covers far more of it than leaving them in place.
 * Text and grey parts inside a logo never line up like that.
 * @returns {number[]} pixel indices that belong to drop shadows
 */
export function findShadowPixels(labels, palette, width, height, background, scale = 1, blur = 2) {
  const grey = c => Math.max(...c) - Math.min(...c) < 28 && Math.min(...c) > 50;
  const isGrey = palette.map((c, i) => i !== background && grey(c));
  if (!isGrey.some(Boolean)) return [];
  const solid = new Uint8Array(labels.length);
  let solidCount = 0;
  for (let i = 0; i < labels.length; i += 1) { const l = labels[i]; if (l >= 0 && l !== background && !isGrey[l]) { solid[i] = 1; solidCount += 1; } }
  if (solidCount < 50) return [];
  // Solid shapes, grown by the blur radius so a soft shadow edge still counts.
  const grow = Math.max(1, Math.round(blur / 2));
  const grown = new Uint8Array(labels.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!solid[y * width + x]) continue;
    for (let dy = -grow; dy <= grow; dy += 1) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -grow; dx <= grow; dx += 1) { const xx = x + dx; if (xx >= 0 && xx < width) grown[yy * width + xx] = 1; }
    }
  }
  const reach = Math.max(3, Math.round(12 * scale));
  const step = Math.max(1, Math.round(scale));
  const seen = new Uint8Array(labels.length);
  const out = [];
  for (let start = 0; start < labels.length; start += 1) {
    if (seen[start] || labels[start] < 0 || !isGrey[labels[start]]) continue;
    const piece = [];
    let edges = 0;
    let bgEdges = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      piece.push(i);
      const x = i % width;
      const y = (i - x) / width;
      for (const [ok, j] of [[x > 0, i - 1], [x < width - 1, i + 1], [y > 0, i - width], [y < height - 1, i + width]]) {
        if (!ok) continue;
        const l = labels[j];
        if (l >= 0 && isGrey[l]) { if (!seen[j]) { seen[j] = 1; stack.push(j); } continue; }
        edges += 1;
        if (l === background || l < 0) bgEdges += 1;
      }
    }
    if (piece.length < 30 * scale * scale || bgEdges < edges * 0.15) continue;
    const sample = piece.length > 3000 ? piece.filter((_, k) => k % Math.ceil(piece.length / 3000) === 0) : piece;
    const cover = (dx, dy) => {
      let hit = 0;
      for (const i of sample) {
        const x = i % width - dx;
        const y = (i - (i % width)) / width - dy;
        if (x >= 0 && y >= 0 && x < width && y < height && grown[y * width + x]) hit += 1;
      }
      return hit / sample.length;
    };
    const still = cover(0, 0);
    let best = 0;
    for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) {
      if (Math.abs(dx) + Math.abs(dy) < 2 * step) continue;
      best = Math.max(best, cover(dx, dy));
    }
    if (best > 0.55 && best - still > 0.25) for (const i of piece) out.push(i);
  }
  return out;
}

/**
 * The true colour of each label, read from its interior (pixels whose
 * neighbours `reach` away share the label). Thin, blurry strokes otherwise
 * average in their edge blends and come out too light. Falls back to the
 * clustered colour when a label has no interior.
 */
export function coreColours(pixels, labels, palette, width, height, reach = 1) {
  const sums = palette.map(() => [0, 0, 0, 0]);
  for (let y = reach; y < height - reach; y += 1) for (let x = reach; x < width - reach; x += 1) {
    const i = y * width + x;
    const l = labels[i];
    if (l < 0 || labels[i - reach] !== l || labels[i + reach] !== l || labels[i - reach * width] !== l || labels[i + reach * width] !== l) continue;
    const s = sums[l];
    const o = i * 4;
    s[0] += pixels[o]; s[1] += pixels[o + 1]; s[2] += pixels[o + 2]; s[3] += 1;
  }
  return palette.map((c, l) => (sums[l][3] >= 20 ? sums[l].slice(0, 3).map(v => v / sums[l][3]) : c));
}

/**
 * Relabel every connected piece of colour `index` thinner than `maxThickness`
 * pixels (2 × area / edge length) to the nearest colour that touches it.
 * Edits `labels` in place.
 */
export function dissolveThinParts(pixels, labels, palette, width, height, index, maxThickness) {
  const seen = new Uint8Array(labels.length);
  const stack = [];
  for (let start = 0; start < labels.length; start += 1) {
    if (labels[start] !== index || seen[start]) continue;
    const piece = [];
    const touching = new Set();
    let edges = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      piece.push(i);
      const x = i % width;
      const y = (i - x) / width;
      const visit = (ok, j) => {
        if (!ok) { edges += 1; return; }
        const l = labels[j];
        if (l !== index) { edges += 1; if (l >= 0) touching.add(l); return; }
        if (!seen[j]) { seen[j] = 1; stack.push(j); }
      };
      visit(x > 0, i - 1);
      visit(x < width - 1, i + 1);
      visit(y > 0, i - width);
      visit(y < height - 1, i + width);
    }
    if (!touching.size || (2 * piece.length) / edges >= maxThickness) continue;
    const options = [...touching];
    for (const i of piece) {
      const o = i * 4;
      let best = options[0];
      let bd = Infinity;
      for (const c of options) {
        const p = palette[c];
        const d = (pixels[o] - p[0]) ** 2 + (pixels[o + 1] - p[1]) ** 2 + (pixels[o + 2] - p[2]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      labels[i] = best;
    }
  }
  return labels;
}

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
