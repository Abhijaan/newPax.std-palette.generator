/**
 * SVG source handling: the ONE place where SVG input is parsed and sanitised.
 *
 * Every element gets a stable `data-nid` when the file is loaded, so layers can
 * be selected, hidden (`data-hidden`) and deleted by id, and those edits survive
 * undo/redo because they live in the markup itself.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const NON_RENDERED = new Set(['defs', 'clippath', 'mask', 'pattern', 'marker', 'symbol', 'lineargradient', 'radialgradient', 'filter', 'style', 'title', 'desc', 'metadata']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'image', 'use']);
const BLOCKED = 'script,foreignObject,iframe,object,embed,audio,video,animate,set,animateTransform,animateMotion';

/**
 * Parse and sanitise SVG markup.
 * Removes scripts, event handlers, external links and external CSS url()s.
 * @returns {{root: SVGSVGElement, viewBox: number[]}}
 */
export function parseSvg(text) {
  if (!/<svg[\s>]/i.test(text)) throw new Error('This does not look like an SVG file.');
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror')) throw new Error('The SVG could not be read. Check that the markup is complete.');
  const root = doc.documentElement;
  if (root.localName !== 'svg') throw new Error('The file must start with an <svg> element.');

  root.querySelectorAll(BLOCKED).forEach(node => node.remove());
  for (const node of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith('on')) node.removeAttribute(attr.name);
      else if ((name === 'href' || name.endsWith(':href')) && value && !value.startsWith('#') && !/^data:image\/(png|jpe?g|gif|webp);/i.test(value)) node.removeAttribute(attr.name);
      else if (/url\(\s*['"]?(?!#)/i.test(value)) node.removeAttribute(attr.name);
    }
  }
  root.querySelectorAll('style').forEach(style => { style.textContent = style.textContent.replace(/@import[^;]+;|url\(\s*['"]?(?!#)[^)]*\)/gi, ''); });

  const viewBox = readViewBox(root);
  root.setAttribute('viewBox', viewBox.join(' '));
  return { root, viewBox };
}

function readViewBox(root) {
  const raw = root.getAttribute('viewBox');
  let values;
  if (raw) values = raw.trim().split(/[\s,]+/).map(Number);
  else {
    const w = Number.parseFloat(root.getAttribute('width'));
    const h = Number.parseFloat(root.getAttribute('height'));
    if (!(w > 0 && h > 0)) throw new Error('The SVG needs a viewBox, or a numeric width and height.');
    values = [0, 0, w, h];
  }
  if (values.length !== 4 || values.some(v => !Number.isFinite(v)) || values[2] <= 0 || values[3] <= 0) {
    throw new Error('The SVG viewBox must be four numbers with a positive width and height.');
  }
  return values;
}

const serialize = node => new XMLSerializer().serializeToString(node);

/** Sanitise a freshly loaded file and tag every element with a stable id. */
export function prepareSource(text) {
  const { root, viewBox } = parseSvg(text);
  [...root.querySelectorAll('*')].forEach((node, index) => node.setAttribute('data-nid', `n${index + 1}`));
  return { text: serialize(root), viewBox };
}

/** Read the viewBox of prepared markup. */
export const sourceViewBox = text => parseSvg(text).viewBox;

function isLayer(node) {
  if (!SHAPES.has(node.localName.toLowerCase())) return false;
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (NON_RENDERED.has(parent.localName.toLowerCase())) return false;
  }
  return true;
}

/**
 * Layers a person can select: visible shapes, never definitions such as gradients or clip paths.
 * @returns {Array<{nid: string, label: string, fill: string, hidden: boolean}>}
 */
export function listLayers(text) {
  const { root } = parseSvg(text);
  const counts = {};
  return [...root.querySelectorAll('[data-nid]')].filter(isLayer).map(node => {
    const tag = node.localName;
    counts[tag] = (counts[tag] || 0) + 1;
    const id = node.getAttribute('id');
    return {
      nid: node.getAttribute('data-nid'),
      label: id ? `${tag} #${id}` : `${tag} ${counts[tag]}`,
      fill: paintOf(node),
      hidden: isHidden(node)
    };
  }).reverse(); // top-most first, like design tools
}

function isHidden(node) {
  for (let n = node; n && n.getAttribute; n = n.parentElement) if (n.getAttribute('data-hidden') === 'true') return true;
  return false;
}

function paintOf(node) {
  for (let n = node; n && n.getAttribute; n = n.parentElement) {
    const style = n.getAttribute('style') || '';
    const fromStyle = style.match(/(?:^|;)\s*fill\s*:\s*([^;]+)/i)?.[1];
    const fill = (fromStyle || n.getAttribute('fill') || '').trim();
    if (fill && fill !== 'none' && !fill.startsWith('url')) return fill;
    if (fill === 'none') {
      const stroke = n.getAttribute('stroke');
      if (stroke && stroke !== 'none') return stroke;
    }
  }
  return '#000000';
}

/** Remove one element. */
export function deleteLayer(text, nid) {
  const { root } = parseSvg(text);
  root.querySelector(`[data-nid="${nid}"]`)?.remove();
  return serialize(root);
}

/** Toggle an element's hidden flag (hidden elements are left out of previews and exports). */
export function toggleLayerHidden(text, nid) {
  const { root } = parseSvg(text);
  const node = root.querySelector(`[data-nid="${nid}"]`);
  if (!node) return text;
  if (node.getAttribute('data-hidden') === 'true') node.removeAttribute('data-hidden');
  else node.setAttribute('data-hidden', 'true');
  return serialize(root);
}

/**
 * Markup of the artwork as a nested <svg> placed at `rect` inside an output canvas.
 * `forExport` drops hidden elements and the editor's data attributes.
 */
export function placedSvg(text, rect, { forExport = false } = {}) {
  const { root, viewBox } = parseSvg(text);
  if (forExport) {
    root.querySelectorAll('[data-hidden="true"]').forEach(node => node.remove());
    for (const node of [root, ...root.querySelectorAll('*')]) {
      node.removeAttribute('data-nid');
      node.removeAttribute('data-hidden');
    }
  }
  root.setAttribute('x', round(rect.x));
  root.setAttribute('y', round(rect.y));
  root.setAttribute('width', round(rect.w));
  root.setAttribute('height', round(rect.h));
  root.setAttribute('viewBox', viewBox.join(' '));
  root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  root.setAttribute('overflow', 'visible');
  root.removeAttribute('xmlns');
  return serialize(root).replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '<svg');
}

const round = n => String(Math.round(n * 1000) / 1000);

/** Strip editor-only data so markup can be saved back as a clean SVG file. */
export function cleanSvg(text) {
  const { root } = parseSvg(text);
  root.querySelectorAll('[data-hidden="true"]').forEach(node => node.remove());
  for (const node of [root, ...root.querySelectorAll('*')]) { node.removeAttribute('data-nid'); node.removeAttribute('data-hidden'); }
  return serialize(root);
}

export { SVG_NS };
