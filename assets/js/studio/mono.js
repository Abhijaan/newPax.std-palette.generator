/**
 * Monochrome conversion for the Android notification icon.
 *
 * Android draws notification icons from their alpha channel only, so the icon
 * must be one colour on transparency. Every visible shape gets a role:
 *   - 'fill': painted in the icon colour
 *   - 'cut':  punched out as a transparent hole (e.g. a white tick on a coloured circle)
 * By default, shapes lighter than the threshold become cut-outs. People can
 * override any shape's role, hide it or delete it.
 */
import { parseSvg, placedSvg, listLayers } from './svg-source.js';

const NAMED = { white: '#FFFFFF', black: '#000000', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00', orange: '#FFA500', gray: '#808080', grey: '#808080', none: null, transparent: null };

/** Parse #rgb, #rrggbb, rgb()/rgba() or a few names into [r, g, b], or null. */
export function parseColour(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v in NAMED) return NAMED[v] ? parseColour(NAMED[v]) : null;
  let m = v.match(/^#([0-9a-f]{3})$/);
  if (m) return [...m[1]].map(c => Number.parseInt(c + c, 16));
  m = v.match(/^#([0-9a-f]{6})/);
  if (m) return [0, 2, 4].map(i => Number.parseInt(m[1].slice(i, i + 2), 16));
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (m) return [m[1], m[2], m[3]].map(Number);
  return null;
}

/** Perceived lightness from 0 (black) to 1 (white). Unknown colours count as dark. */
export function lightness(colour) {
  const rgb = parseColour(colour);
  if (!rgb) return 0;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

/** Role of one layer: a manual override, else lighter than the threshold = cut-out. */
export function roleFor(layer, settings) {
  const manual = settings.roles?.[layer.nid];
  if (manual) return manual;
  let cut = lightness(layer.fill) * 100 > settings.threshold;
  if (settings.invert) cut = !cut;
  return cut ? 'cut' : 'fill';
}

/** The first value of `property` set on the node or an ancestor (attribute or inline style), or ''. */
function inheritedValue(node, property) {
  for (let n = node; n && n.getAttribute; n = n.parentElement) {
    const fromStyle = (n.getAttribute('style') || '').match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))?.[1];
    const value = (fromStyle || n.getAttribute(property) || '').trim();
    if (value) return value;
  }
  return '';
}

/** Repaint SVG shapes: 'fill' shapes white, 'cut' shapes black (used inside a luminance mask). */
function maskPaintedText(text, settings) {
  const roles = new Map(listLayers(text).map(layer => [layer.nid, roleFor(layer, settings)]));
  const { root } = parseSvg(text);
  root.querySelectorAll('[data-hidden="true"]').forEach(node => node.remove());
  root.querySelectorAll('image').forEach(node => node.remove()); // embedded bitmaps cannot be recoloured
  for (const node of root.querySelectorAll('[data-nid]')) {
    const role = roles.get(node.getAttribute('data-nid'));
    if (!role) continue;
    const paint = role === 'cut' ? '#000000' : '#FFFFFF';
    const hasStroke = !['', 'none'].includes(inheritedValue(node, 'stroke'));
    const hasFill = inheritedValue(node, 'fill') !== 'none'; // SVG fills black by default
    const style = (node.getAttribute('style') || '').replace(/(^|;)\s*(fill|stroke|opacity|fill-opacity|stroke-opacity|filter)\s*:[^;]*/gi, '');
    if (style.trim()) node.setAttribute('style', style); else node.removeAttribute('style');
    node.setAttribute('fill', hasFill ? paint : 'none');
    if (hasStroke) node.setAttribute('stroke', paint);
    for (const attr of ['opacity', 'fill-opacity', 'stroke-opacity', 'filter']) node.removeAttribute(attr);
  }
  return new XMLSerializer().serializeToString(root);
}

/**
 * The notification icon as SVG: one solid rectangle in the icon colour, shown
 * through a mask built from the repainted artwork.
 */
export function monoSvgBody({ width, height, colour, text, rect, settings }) {
  const art = placedSvg(maskPaintedText(text, settings), rect, { forExport: true });
  return `<defs><mask id="mono-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#000000"/>${art}</mask></defs><rect width="${width}" height="${height}" fill="${colour}" mask="url(#mono-mask)"/>`;
}

/**
 * Pixel version for PNG logos: pixels darker than the threshold are kept in the
 * icon colour, lighter ones become transparent (or the reverse with invert).
 * Works in place on RGBA data.
 */
export function monoPixels(pixels, { threshold, invert, colour }) {
  const [r, g, b] = parseColour(colour) || [255, 255, 255];
  const limit = threshold / 100;
  for (let i = 0; i < pixels.length; i += 4) {
    const light = (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
    let keep = light <= limit;
    if (invert) keep = !keep;
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b;
    if (!keep) pixels[i + 3] = 0;
  }
  return pixels;
}
