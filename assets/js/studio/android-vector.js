/**
 * Android-safe vector export.
 *
 * Android Studio's SVG importer and VectorDrawable only support plain paths
 * well: no bitmaps (<image>), text, masks, nested <svg> or most clip paths.
 * This module flattens any studio SVG into a list of filled/stroked paths with
 * every transform already applied, then writes either a clean SVG or a
 * VectorDrawable XML file.
 */
import { IDENTITY, multiply, parseTransform, serialize, shapeToPath, toAbsoluteCubic, transformCommands } from '../vector/pathdata.js';

const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const SKIP = new Set(['defs', 'clippath', 'mask', 'symbol', 'title', 'desc', 'metadata', 'style', 'lineargradient', 'radialgradient', 'pattern', 'filter', 'marker']);
const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'stroke-linecap', 'stroke-linejoin', 'fill-opacity', 'stroke-opacity'];

/** Error raised when the artwork cannot become an Android vector at all. */
export class VectorExportError extends Error {}

let colourCanvas;
/** Any CSS colour → { hex: '#RRGGBB', alpha } (null for none). */
function normaliseColour(value) {
  if (!value || value === 'none' || value === 'transparent') return null;
  colourCanvas ||= document.createElement('canvas').getContext('2d');
  colourCanvas.fillStyle = '#000000';
  colourCanvas.fillStyle = value;
  const out = colourCanvas.fillStyle; // '#rrggbb' or 'rgba(r, g, b, a)'
  if (out.startsWith('#')) return { hex: out.toUpperCase(), alpha: 1 };
  const [r, g, b, a = 1] = out.match(/[\d.]+/g).map(Number);
  return { hex: `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`, alpha: a };
}

function styleOf(node) {
  const map = {};
  for (const part of (node.getAttribute('style') || '').split(';')) {
    const [key, ...rest] = part.split(':');
    if (key && rest.length) map[key.trim().toLowerCase()] = rest.join(':').trim();
  }
  return map;
}

const attr = (node, style, name) => style[name] ?? node.getAttribute(name) ?? undefined;

/** Matrix that maps a nested <svg>'s viewBox into its x/y/width/height box. */
function viewBoxMatrix(node) {
  const vb = (node.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const x = Number(node.getAttribute('x')) || 0;
  const y = Number(node.getAttribute('y')) || 0;
  if (vb.length !== 4 || vb.some(Number.isNaN)) return [1, 0, 0, 1, x, y];
  const w = Number.parseFloat(node.getAttribute('width')) || vb[2];
  const h = Number.parseFloat(node.getAttribute('height')) || vb[3];
  let sx = w / vb[2];
  let sy = h / vb[3];
  const par = node.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
  let tx = x - vb[0] * sx;
  let ty = y - vb[1] * sy;
  if (!par.startsWith('none')) {
    const s = par.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = s; sy = s;
    const alignX = par.includes('xMin') ? 0 : par.includes('xMax') ? 1 : 0.5;
    const alignY = par.includes('YMin') ? 0 : par.includes('YMax') ? 1 : 0.5;
    tx = x + (w - vb[2] * s) * alignX - vb[0] * s;
    ty = y + (h - vb[3] * s) * alignY - vb[1] * s;
  }
  return [sx, 0, 0, sy, tx, ty];
}

/**
 * Flatten SVG markup into paths with all transforms applied.
 * @returns {{width: number, height: number, items: object[], warnings: string[]}}
 */
export function flattenSvg(markup) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  const [, , width, height] = (root.getAttribute('viewBox') || `0 0 ${root.getAttribute('width')} ${root.getAttribute('height')}`).split(/[\s,]+/).map(Number);
  const items = [];
  const warnings = new Set();
  let clipPath = null;
  const byId = id => doc.getElementById(id);

  const paintOf = (value, opacity) => {
    if (!value || value === 'none') return null;
    if (value.startsWith('url(')) {
      const gradient = byId(value.slice(value.indexOf('#') + 1, value.lastIndexOf(')')).replace(/["']/g, ''));
      const stop = gradient?.querySelector('stop');
      warnings.add('Gradients were replaced with their first colour.');
      const colour = normaliseColour(stop ? (styleOf(stop)['stop-color'] || stop.getAttribute('stop-color')) : '#000000');
      return colour && { ...colour, alpha: colour.alpha * opacity };
    }
    const colour = normaliseColour(value);
    return colour && { ...colour, alpha: colour.alpha * opacity };
  };

  const walk = (node, matrix, inherited, opacity) => {
    const tag = node.localName?.toLowerCase();
    if (!tag || SKIP.has(tag)) return;
    const style = styleOf(node);
    if (attr(node, style, 'display') === 'none' || attr(node, style, 'visibility') === 'hidden' || node.getAttribute('data-hidden') === 'true') return;
    if (tag === 'image') { warnings.add('image'); return; }
    if (tag === 'text') { warnings.add('Text was left out: convert text to outlines first.'); return; }
    if (tag === 'foreignobject') return;

    const own = { ...inherited };
    for (const key of INHERITED) { const v = attr(node, style, key); if (v !== undefined && v !== null && v !== 'inherit') own[key] = v; }
    const nodeOpacity = opacity * (Number(attr(node, style, 'opacity') ?? 1));
    let m = multiply(matrix, parseTransform(node.getAttribute('transform') || ''));
    if (tag === 'svg' && node !== root) m = multiply(m, viewBoxMatrix(node));

    const clip = node.getAttribute('clip-path');
    if (clip && clip.includes('studio-crop-clip')) {
      // The studio crop: kept as one clip around the whole drawing (Android supports <clip-path>).
      const shape = byId('studio-crop-clip')?.firstElementChild;
      if (shape && !clipPath) {
        const d = shapeToPath(shape.localName.toLowerCase(), Object.fromEntries([...shape.attributes].map(a => [a.name, a.value])));
        if (d) clipPath = serialize(transformCommands(toAbsoluteCubic(d), m));
      }
    } else if (clip && !clip.includes('studio-canvas-clip')) warnings.add('Clipping was removed: Android vectors may show hidden parts.');
    if (node.getAttribute('mask')) warnings.add('Masks are not supported by Android vectors.');

    if (tag === 'use') {
      const ref = byId((node.getAttribute('href') || node.getAttribute('xlink:href') || '').replace('#', ''));
      if (ref) walk(ref, multiply(m, [1, 0, 0, 1, Number(node.getAttribute('x')) || 0, Number(node.getAttribute('y')) || 0]), own, nodeOpacity);
      return;
    }
    if (SHAPES.has(tag)) {
      const attrs = Object.fromEntries([...node.attributes].map(a => [a.name, a.value]));
      const d = shapeToPath(tag, attrs);
      if (!d) return;
      const commands = transformCommands(toAbsoluteCubic(d), m);
      const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      const fill = tag === 'line' || tag === 'polyline' && own.fill === undefined ? null : paintOf(own.fill ?? '#000000', nodeOpacity * Number(own['fill-opacity'] ?? 1));
      const stroke = paintOf(own.stroke, nodeOpacity * Number(own['stroke-opacity'] ?? 1));
      if (!fill && !stroke) return;
      items.push({
        d: serialize(commands),
        fill, stroke,
        fillRule: own['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
        strokeWidth: (Number.parseFloat(own['stroke-width']) || 1) * scale,
        lineCap: own['stroke-linecap'], lineJoin: own['stroke-linejoin']
      });
      return;
    }
    for (const child of node.children) walk(child, m, own, nodeOpacity);
  };

  walk(root, IDENTITY, {}, 1);
  if (warnings.has('image')) {
    throw new VectorExportError('This logo is a PNG, and Android vectors cannot contain images. Click "Convert logo to vector" in the panel (or use PNG to SVG), then export again.');
  }
  if (!items.length) throw new VectorExportError('Nothing left to export: every shape is hidden or unsupported.');
  return { width, height, items, clip: clipPath, warnings: [...warnings] };
}

const round = n => Math.round(n * 1000) / 1000;

/** A clean SVG made only of <path> elements. */
export function toCleanSvg({ width, height, items, clip }, outWidth = width, outHeight = height) {
  const paths = items.map(item => {
    const a = [`d="${item.d}"`];
    a.push(item.fill ? `fill="${item.fill.hex}"` : 'fill="none"');
    if (item.fill && item.fill.alpha < 1) a.push(`fill-opacity="${round(item.fill.alpha)}"`);
    if (item.fill && item.fillRule === 'evenodd') a.push('fill-rule="evenodd"');
    if (item.stroke) {
      a.push(`stroke="${item.stroke.hex}"`, `stroke-width="${round(item.strokeWidth)}"`);
      if (item.stroke.alpha < 1) a.push(`stroke-opacity="${round(item.stroke.alpha)}"`);
      if (item.lineCap) a.push(`stroke-linecap="${item.lineCap}"`);
      if (item.lineJoin) a.push(`stroke-linejoin="${item.lineJoin}"`);
    }
    return `  <path ${a.join(' ')}/>`;
  });
  const body = clip
    ? `  <defs><clipPath id="crop"><path d="${clip}"/></clipPath></defs>\n  <g clip-path="url(#crop)">\n${paths.map(p => `  ${p}`).join('\n')}\n  </g>`
    : paths.join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round(outWidth)}" height="${round(outHeight)}" viewBox="0 0 ${round(width)} ${round(height)}">\n${body}\n</svg>\n`;
}

/**
 * An Android VectorDrawable (res/drawable/*.xml).
 * @param {object} flat Result of flattenSvg.
 * @param {number} widthDp Size in dp (the viewport stays the canvas size).
 */
export function toVectorDrawable({ width, height, items, clip }, widthDp = width, heightDp = height) {
  const caps = { butt: 'butt', round: 'round', square: 'square' };
  const joins = { miter: 'miter', round: 'round', bevel: 'bevel' };
  const paths = items.map(item => {
    const a = [`android:pathData="${item.d}"`];
    if (item.fill) {
      a.push(`android:fillColor="${item.fill.hex}"`);
      if (item.fill.alpha < 1) a.push(`android:fillAlpha="${round(item.fill.alpha)}"`);
      if (item.fillRule === 'evenodd') a.push('android:fillType="evenOdd"');
    }
    if (item.stroke) {
      a.push(`android:strokeColor="${item.stroke.hex}"`, `android:strokeWidth="${round(item.strokeWidth)}"`);
      if (item.stroke.alpha < 1) a.push(`android:strokeAlpha="${round(item.stroke.alpha)}"`);
      if (caps[item.lineCap]) a.push(`android:strokeLineCap="${caps[item.lineCap]}"`);
      if (joins[item.lineJoin]) a.push(`android:strokeLineJoin="${joins[item.lineJoin]}"`);
    }
    return `    <path\n        ${a.join('\n        ')} />`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${round(widthDp)}dp"
    android:height="${round(heightDp)}dp"
    android:viewportWidth="${round(width)}"
    android:viewportHeight="${round(height)}">
${clip ? `    <group>\n        <clip-path android:pathData="${clip}" />\n${paths.map(p => `    ${p.replace(/\n/g, '\n    ')}`).join('\n')}\n    </group>` : paths.join('\n')}
</vector>
`;
}
