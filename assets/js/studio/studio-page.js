/**
 * Image Studio page controller.
 *
 * Layout: left rail (logo + outputs), centre stage (canvas or in-context view),
 * right inspector (only the selected output's controls).
 * Rendering lives in render.js; this file owns state, events and the DOM.
 */
import { byId, guard, h, toast } from '../core/dom.js';
import { copyPng, downloadBlob, readDataUrl } from '../core/files.js';
import { svgToPng } from '../core/snapshot.js';
import { store, subscribe, shade, update } from '../core/store.js';
import { createZip } from '../core/zip.js';
import { snapToCentre, clamp, canvasToArtwork } from './geometry.js';
import { createHistory } from './history.js';
import { OUTPUTS, SPLASH, IOS_CORNER, outputById, defaultSettings, artworkRect, pngWidth, isRasterMode, safeZoneBackground } from './outputs.js';
import { roleFor } from './mono.js';
import { prepareSource, listLayers, deleteLayer, toggleLayerHidden, cleanSvg } from './svg-source.js';
import { artworkSize, rasterizeArtwork, erasedArtwork, prepareArtwork, defaultCrop } from './artwork.js';
import { outputSvg, outputCanvas, outputPng, exportFiles, contextSvg, prepareMono } from './render.js';
import { findBackgroundPoint, eraseRegion } from './flood.js';
import { VectorExportError } from './android-vector.js';
import { traceImage } from '../vector/trace-image.js';
import { PRESETS, analyse } from '../vector/vectorize.js';
import { eyedropperButton } from '../core/eyedropper.js';

const STAGE_MAX = 440;
const HEX = /^#[0-9a-f]{6}$/i;

/* -------------------------------------------------------------------------- */
/* State                                                                      */
/* -------------------------------------------------------------------------- */

/** The editable document: what undo/redo restores. */
const doc = { shared: null, brandOwn: null, settings: defaultSettings() };
const ui = { active: 'splash', view: 'canvas', overlays: { safe: true, grid: false, mask: true }, zoom: 1, selected: null, hover: null, suggestion: null, eraser: false, pendingErase: null };
const history = createHistory();
let renderToken = 0;

const active = () => outputById(ui.active);
const settingsOf = id => doc.settings[id];
/** The uploaded artwork for an output, before eraser edits and crop. */
const sourceArt = id => (id === 'brand' ? doc.brandOwn ?? doc.shared : doc.shared);
/** Outputs with the eraser and crop tools. */
const EDITABLE = new Set(['brand', 'splash']);
/** The eraser works on pixels: always for the Brand icon, for the splash only with a PNG logo. */
const canErase = output => EDITABLE.has(output.id) && Boolean(sourceArt(output.id)) && (output.id === 'brand' || sourceArt(output.id).kind === 'png');

const prepared = new Map();
const editsKey = id => { const s = settingsOf(id); return JSON.stringify([s.erase || [], s.tolerance, s.crop || null]); };
/** Bake eraser edits and the crop into the artwork once per change (cached). */
async function ensurePrepared(id) {
  const source = sourceArt(id);
  if (!EDITABLE.has(id) || !source) return;
  const key = editsKey(id);
  const hit = prepared.get(id);
  if (hit && hit.source === source && hit.key === key) return;
  const s = settingsOf(id);
  const art = await prepareArtwork(source, { erase: canErase(outputById(id)) ? s.erase || [] : [], tolerance: s.tolerance, crop: s.crop });
  prepared.set(id, { source, key, art });
}
/** The artwork an output draws: eraser edits and crop applied when ready. */
const artFor = id => {
  const hit = prepared.get(id);
  return hit && hit.source === sourceArt(id) && hit.key === editsKey(id) ? hit.art : sourceArt(id);
};
const ensureAllPrepared = () => Promise.all([...EDITABLE].map(ensurePrepared));
const hasLayers = output => Boolean(output.layers && artFor(output.id)?.kind === 'svg');
const snapshot = () => ({ shared: doc.shared, brandOwn: doc.brandOwn, settings: doc.settings });

/** Record the current state, then apply a change and redraw. */
function commit(change) {
  history.push(snapshot());
  change();
  renderAll();
}

function restore(state) {
  doc.shared = state.shared;
  doc.brandOwn = state.brandOwn;
  doc.settings = state.settings;
  ui.selected = null;
  ui.suggestion = null;
  renderAll();
}

/* -------------------------------------------------------------------------- */
/* Loading artwork                                                            */
/* -------------------------------------------------------------------------- */

/** Read an uploaded SVG or PNG into an artwork object. */
async function readArtwork(file) {
  const name = file.name || 'logo';
  if (/\.svg$/i.test(name) || file.type === 'image/svg+xml') {
    const { text } = prepareSource(await file.text());
    return { kind: 'svg', text, name };
  }
  if (/\.png$/i.test(name) || file.type === 'image/png') {
    const dataUrl = await readDataUrl(file);
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That PNG could not be read.'));
      img.src = dataUrl;
    });
    return { kind: 'png', dataUrl, width: image.naturalWidth, height: image.naturalHeight, name };
  }
  throw new Error('Choose an SVG or PNG file.');
}

function setSharedLogo(art) {
  commit(() => {
    doc.shared = art;
    doc.settings.brand.erase = [];
    doc.settings.splash.erase = [];
    doc.settings.brand.crop = null;
    doc.settings.splash.crop = null;
  });
  guard(async () => update({ logoColours: await logoColours(art) }));
  toast(`Loaded ${art.name}. All outputs updated.`);
}

/* -------------------------------------------------------------------------- */
/* Left rail                                                                  */
/* -------------------------------------------------------------------------- */

function renderRail() {
  const art = doc.shared;
  byId('logoName').textContent = art ? art.name : 'No logo yet';
  byId('logoMeta').textContent = art ? `${art.kind.toUpperCase()} · used by all ${OUTPUTS.length} outputs` : 'SVG or PNG, drop it anywhere';
  const thumb = byId('logoThumb');
  thumb.replaceChildren();
  if (art) thumb.append(h('img', { src: art.kind === 'svg' ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg(art.text))}` : art.dataUrl, alt: '' }));

  for (const platform of ['android', 'ios']) {
    byId(platform === 'android' ? 'railAndroid' : 'railIos').replaceChildren(...OUTPUTS.filter(o => o.platform === platform).map(output => h('button', {
      type: 'button',
      class: `rail-item${output.id === ui.active ? ' active' : ''}`,
      'aria-current': output.id === ui.active ? 'true' : null,
      onclick: () => selectOutput(output.id)
    }, h('span', { class: 'rail-label' }, output.label), h('span', { class: 'rail-meta' }, output.meta(settingsOf(output.id))))));
  }
}

function selectOutput(id) {
  ui.active = id;
  ui.view = 'canvas';
  ui.selected = null;
  ui.hover = null;
  ui.suggestion = null;
  ui.eraser = false;
  renderAll();
}

/* -------------------------------------------------------------------------- */
/* Stage                                                                      */
/* -------------------------------------------------------------------------- */

/** On-screen size of the design canvas. */
function displaySize(output, settings) {
  const { w, h: hh } = output.canvas(settings);
  const width = output.id === 'island' ? Math.min(640, w * 4) : STAGE_MAX;
  return { width, height: width * hh / w };
}

async function renderStage() {
  const token = ++renderToken;
  const output = active();
  const settings = settingsOf(output.id);
  const host = byId('stageHost');
  if (ui.pendingErase && ui.pendingErase.outputId !== output.id) ui.pendingErase = null;

  byId('stageTitle').textContent = ui.view === 'context' ? output.contextLabel : output.label;
  byId('stageSize').textContent = ui.view === 'context' ? 'Preview' : output.sizeLabel(settings);
  byId('stageEmpty').hidden = Boolean(sourceArt(output.id));
  byId('stageActions').hidden = !sourceArt(output.id);
  byId('viewToggle').hidden = !output.contextLabel;
  byId('viewContext').textContent = output.contextLabel || 'In context';
  setPressed('viewCanvas', ui.view === 'canvas');
  setPressed('viewContext', ui.view === 'context');
  const raster = isRasterMode(output, artFor(output.id));
  const erasing = canErase(output) && ui.eraser;
  byId('stageHint').textContent = !sourceArt(output.id) ? '' : ui.view === 'context'
    ? (output.id === 'brand' ? 'Fixed reference layout. Only the screen background changes.' : 'How it looks on the device.')
    : output.mono && !raster
      ? 'Click a shape to select · X switches Fill / Cut out · Delete removes · Drag to move'
      : erasing
      ? 'Click a part to select it for removal, then confirm. Ctrl+Z undoes.'
      : raster
      ? 'Drag to move · Arrow keys nudge · Turn on the eraser to remove a background'
      : 'Click a shape to select · Delete removes · Drag to move · Snaps to centre';

  if (!sourceArt(output.id)) { host.replaceChildren(); return; }
  await ensurePrepared(output.id);
  if (token !== renderToken) return;
  const art = artFor(output.id);
  await prepareMono(output, settings, art);
  if (token !== renderToken) return;

  if (ui.view === 'context' && output.contextLabel) {
    const result = await contextSvg(output, settings, art, { tint: shade(600) });
    if (token !== renderToken) return;
    const img = h('img', { class: 'context-image', alt: `${output.contextLabel} preview`, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}` });
    img.style.width = `${result.width * 1.3}px`;
    host.replaceChildren(img);
    return;
  }

  const size = displaySize(output, settings);
  const safeBg = safeZoneBackground(output, settings);
  const transparent = output.mono || safeBg || !(output.forceBackground || settings.background);
  const lightChecker = output.mono && settings.monoColor === '#000000';
  const frame = h('div', { class: `stage-frame${transparent ? (lightChecker ? ' checker-light' : ' checker') : ''}${erasing ? ' erasing' : ''}`, id: 'stageFrame', tabindex: '0', 'aria-label': `${output.label} canvas` });
  frame.style.width = `${size.width}px`;
  frame.style.height = `${size.height}px`;
  frame.style.transform = `scale(${ui.zoom})`;
  const masked = output.platform === 'ios' && output.id !== 'island' && ui.overlays.mask;
  frame.style.borderRadius = masked ? `${IOS_CORNER * 100}%` : output.roundCorners && !safeBg ? `${settings.radius}%` : '0';

  if (raster) {
    const canvas = await outputCanvas(output, settings, art, Math.round(size.width * devicePixelRatio));
    if (token !== renderToken) return;
    canvas.className = 'stage-raster';
    frame.append(canvas);
  } else {
    frame.innerHTML = outputSvg(output, settings, art, { hitLayer: output.mono });
    const svg = frame.querySelector('svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.classList.add('stage-svg');
  }

  if (ui.overlays.grid) frame.append(h('div', { class: 'overlay-grid' }));
  if (ui.overlays.safe && output.id === 'splash') {
    const ratio = (settings.background ? SPLASH.safeWithBackground / SPLASH.withBackground : SPLASH.safePlain / SPLASH.plain) * 100;
    frame.append(h('div', { class: 'overlay-safe', style: `width:${ratio}%;height:${ratio}%` }));
  }
  frame.append(h('div', { class: 'guide guide-v', id: 'guideV', hidden: true }), h('div', { class: 'guide guide-h', id: 'guideH', hidden: true }));
  frame.append(h('div', { class: 'box box-hover', id: 'boxHover', hidden: true }), h('div', { class: 'box box-selected', id: 'boxSelected', hidden: true }), h('div', { class: 'box box-suggest', id: 'boxSuggest', hidden: true }));

  if (ui.pendingErase?.mask) {
    const { w } = output.canvas(settings);
    const { h: ch } = output.canvas(settings);
    const r = artworkRect(output, settings, artworkSize(art));
    const mask = ui.pendingErase.mask;
    mask.className = 'erase-preview';
    Object.assign(mask.style, { left: `${r.x / w * 100}%`, top: `${r.y / ch * 100}%`, width: `${r.w / w * 100}%`, height: `${r.h / ch * 100}%` });
    frame.append(mask);
  }
  host.replaceChildren(frame);
  if (ui.pendingErase) host.append(eraseConfirmBar());
  bindFrame(frame, output);
  drawBoxes();
}

function setPressed(id, pressed) {
  const element = byId(id);
  element.classList.toggle('active', pressed);
  element.setAttribute('aria-pressed', String(pressed));
}

/** Position the hover, selection and suggestion outlines over their shapes. */
function drawBoxes() {
  const frame = document.getElementById('stageFrame');
  if (!frame) return;
  const place = (boxId, nid) => {
    const box = document.getElementById(boxId);
    const node = nid && frame.querySelector(`[data-nid="${nid}"]`);
    if (!box) return;
    if (!node) { box.hidden = true; return; }
    const fr = frame.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    const z = ui.zoom;
    // getBoundingClientRect ignores strokes, so widen the box by half the stroke width on screen.
    const style = getComputedStyle(node);
    const stroke = style.stroke && style.stroke !== 'none' ? Number.parseFloat(style.strokeWidth) * (node.getScreenCTM?.()?.a || 1) / 2 : 0;
    const pad = 2 + stroke / z;
    Object.assign(box.style, { left: `${(r.left - fr.left) / z - pad}px`, top: `${(r.top - fr.top) / z - pad}px`, width: `${r.width / z + pad * 2}px`, height: `${r.height / z + pad * 2}px` });
    box.hidden = false;
  };
  place('boxHover', ui.hover !== ui.selected ? ui.hover : null);
  place('boxSelected', ui.selected);
  place('boxSuggest', ui.suggestion);
}

/** Pointer handling: click selects a shape (or erases), drag moves the artwork. */
function bindFrame(frame, output) {
  let press = null;
  const settings = () => settingsOf(output.id);

  const layerAt = target => {
    if (!hasLayers(output)) return null;
    const node = target.closest?.('[data-nid]');
    if (!node || !frame.contains(node)) return null;
    const nid = node.getAttribute('data-nid');
    return listLayers(artFor(output.id).text).some(layer => layer.nid === nid) ? nid : null;
  };

  frame.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    frame.setPointerCapture(event.pointerId);
    const s = settings();
    press = { x: event.clientX, y: event.clientY, offsetX: s.offsetX, offsetY: s.offsetY, moved: false, target: event.target, before: structuredClone(snapshot()) };
  });

  frame.addEventListener('pointermove', event => {
    if (!press) {
      const nid = layerAt(event.target);
      if (nid !== ui.hover) { ui.hover = nid; drawBoxes(); }
      return;
    }
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 4) return;
    press.moved = true;
    const fr = frame.getBoundingClientRect();
    const s = settings();
    s.offsetX = snapToCentre(press.offsetX + dx / fr.width);
    s.offsetY = snapToCentre(press.offsetY + dy / fr.height);
    byId('guideV').hidden = s.offsetX !== 0;
    byId('guideH').hidden = s.offsetY !== 0;
    moveArtworkLive(frame, output);
  });

  const finish = event => {
    if (!press) return;
    const done = press;
    press = null;
    byId('guideV').hidden = true;
    byId('guideH').hidden = true;
    if (done.moved) {
      history.push(done.before);
      renderAll();
      return;
    }
    if (canErase(output) && ui.eraser) { guard(() => eraseAt(frame, output, event)); return; }
    ui.selected = layerAt(done.target);
    ui.suggestion = null;
    renderInspector();
    drawBoxes();
  };
  frame.addEventListener('pointerup', finish);
  frame.addEventListener('pointercancel', () => { press = null; });
  frame.addEventListener('pointerleave', () => { if (!press && ui.hover) { ui.hover = null; drawBoxes(); } });
}

let liveFrame = 0;
/** Move the artwork during a drag without rebuilding the whole stage. */
function moveArtworkLive(frame, output) {
  cancelAnimationFrame(liveFrame);
  liveFrame = requestAnimationFrame(async () => {
    const settings = settingsOf(output.id);
    const art = artFor(output.id);
    if (isRasterMode(output, art)) {
      const canvas = frame.querySelector('canvas');
      const next = await outputCanvas(output, settings, art, canvas.width);
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      canvas.getContext('2d').drawImage(next, 0, 0);
      return;
    }
    if (output.mono) {
      // The monochrome image is a mask, so redraw the whole SVG.
      const old = frame.querySelector('svg.stage-svg');
      const holder = document.createElement('div');
      holder.innerHTML = outputSvg(output, settings, art, { hitLayer: true });
      const next = holder.firstElementChild;
      next.setAttribute('width', '100%');
      next.setAttribute('height', '100%');
      next.classList.add('stage-svg');
      old.replaceWith(next);
      drawBoxes();
      return;
    }
    const placed = frame.querySelector('[data-art] > *');
    const rect = artworkRect(output, settings, artworkSize(art));
    for (const [key, value] of Object.entries({ x: rect.x, y: rect.y, width: rect.w, height: rect.h })) placed?.setAttribute(key, value);
    drawBoxes();
  });
}

/**
 * Magic eraser, step 1: find what a click would remove and highlight it.
 * Points are stored as fractions of the uncropped artwork (u, v in 0 to 1),
 * so preview and every export size match, whatever the crop.
 */
async function eraseAt(frame, output, event) {
  const settings = settingsOf(output.id);
  const fr = frame.getBoundingClientRect();
  const { w, h: ch } = output.canvas(settings);
  const point = { x: (event.clientX - fr.left) / fr.width * w, y: (event.clientY - fr.top) / fr.height * ch };
  const rect = artworkRect(output, settings, artworkSize(artFor(output.id)));
  let { u, v } = canvasToArtwork(point, rect);
  if (u < 0 || v < 0 || u > 1 || v > 1) { toast('Click on the artwork itself.', 'error'); return; }
  const crop = settings.crop;
  if (crop) { u = crop.x + u * crop.w; v = crop.y + v * crop.h; }
  ui.pendingErase = { outputId: output.id, u, v, all: false, tol: settings.tolerance };
  await previewErase();
}

/** Step 2: draw the area the pending point would remove (red), cropped like the artwork. */
async function previewErase() {
  const pending = ui.pendingErase;
  if (!pending) return;
  const settings = settingsOf(pending.outputId);
  const base = await erasedArtwork(sourceArt(pending.outputId), settings.erase || [], settings.tolerance);
  const pixels = base.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, base.width, base.height).data;
  const region = eraseRegion(pixels, base.width, base.height, pending, settings.tolerance);
  if (!region.length) { ui.pendingErase = null; toast('Nothing to remove there: that spot is already transparent.', 'error'); renderStage(); return; }
  const full = document.createElement('canvas');
  full.width = base.width;
  full.height = base.height;
  const fctx = full.getContext('2d');
  const image = fctx.createImageData(base.width, base.height);
  for (let i = 0; i < region.length; i += 1) image.data.set([233, 0, 0, 165], region[i] * 4);
  fctx.putImageData(image, 0, 0);
  let mask = full;
  const crop = settings.crop;
  if (crop) {
    mask = document.createElement('canvas');
    const sx = Math.round(crop.x * full.width);
    const sy = Math.round(crop.y * full.height);
    mask.width = Math.max(1, Math.round(crop.w * full.width));
    mask.height = Math.max(1, Math.round(crop.h * full.height));
    const ctx = mask.getContext('2d');
    if (crop.shape === 'circle') { ctx.beginPath(); ctx.ellipse(mask.width / 2, mask.height / 2, mask.width / 2, mask.height / 2, 0, 0, Math.PI * 2); ctx.clip(); }
    ctx.drawImage(full, sx, sy, mask.width, mask.height, 0, 0, mask.width, mask.height);
  }
  pending.mask = mask;
  pending.count = region.length;
  pending.share = region.length / (base.width * base.height);
  renderStage();
}

/** Step 3: confirm (adds the point) or cancel. */
function eraseConfirmBar() {
  const pending = ui.pendingErase;
  const all = h('input', { type: 'checkbox', checked: pending.all });
  all.addEventListener('change', () => { pending.all = all.checked; guard(previewErase); });
  return h('div', { class: 'erase-bar', role: 'group', 'aria-label': 'Confirm removal' },
    h('span', {}, `Remove the red area? (${Math.max(0.1, (pending.share || 0) * 100).toFixed(1)}% of the image)`),
    h('label', { class: 'toggle' }, all, h('span', {}, 'Same colour everywhere')),
    h('button', { type: 'button', class: 'btn', onclick: cancelErase }, 'Cancel'),
    h('button', { type: 'button', class: 'btn btn-accent', onclick: confirmErase }, 'Remove'));
}

function confirmErase() {
  const pending = ui.pendingErase;
  if (!pending) return;
  ui.pendingErase = null;
  const settings = settingsOf(pending.outputId);
  commit(() => { settings.erase = [...(settings.erase || []), { u: pending.u, v: pending.v, tol: pending.tol, all: pending.all }]; });
}

function cancelErase() {
  ui.pendingErase = null;
  renderStage();
}

async function autoErase() {
  const output = active();
  const settings = settingsOf(output.id);
  const raster = await erasedArtwork(sourceArt(output.id), settings.erase || [], settings.tolerance);
  const pixels = raster.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, raster.width, raster.height).data;
  const point = findBackgroundPoint(pixels, raster.width, raster.height, settings.tolerance);
  if (!point) { toast('No large flat background found. Raise the tolerance or click it with the eraser.', 'error'); return; }
  commit(() => { settings.erase = [...(settings.erase || []), { u: point.x / (raster.width - 1), v: point.y / (raster.height - 1) }]; });
  toast('Background erased. Bits left over? Turn the eraser on and click them.');
}

/** Suggest the shape most likely to be a full-canvas background. The user confirms before anything is removed. */
function findBackground() {
  const frame = document.getElementById('stageFrame');
  const placed = frame?.querySelector('[data-art] > svg');
  if (!placed) return;
  const area = placed.getBoundingClientRect();
  let best = null;
  for (const layer of listLayers(artFor(ui.active).text)) {
    if (layer.hidden) continue;
    const node = frame.querySelector(`[data-nid="${layer.nid}"]`);
    if (!node) continue;
    const r = node.getBoundingClientRect();
    const covers = r.width >= area.width * 0.84 && r.height >= area.height * 0.84;
    const nearEdges = r.left <= area.left + area.width * 0.08 && r.top <= area.top + area.height * 0.08 && r.right >= area.right - area.width * 0.08 && r.bottom >= area.bottom - area.height * 0.08;
    const size = r.width * r.height;
    if (covers && nearEdges && (!best || size > best.size)) best = { nid: layer.nid, size, label: layer.label };
  }
  if (!best) { toast('No full-size background shape found. Click it on the canvas to select it.', 'error'); return; }
  ui.suggestion = best.nid;
  ui.selected = null;
  renderInspector();
  drawBoxes();
}

/* -------------------------------------------------------------------------- */
/* Layer edits                                                                */
/* -------------------------------------------------------------------------- */

function editShared(edit) {
  const key = ui.active === 'brand' && doc.brandOwn ? 'brandOwn' : 'shared';
  commit(() => { doc[key] = { ...doc[key], text: edit(doc[key].text) }; });
}

function deleteSelected(nid = ui.selected) {
  if (!nid) return;
  editShared(text => deleteLayer(text, nid));
  ui.selected = null;
  ui.suggestion = null;
  renderAll();
  toast('Shape deleted. Ctrl+Z to undo.');
}

/** Switch a shape between Fill and Cut out on the notification icon. */
function toggleRole(nid) {
  const settings = settingsOf(ui.active);
  const layer = listLayers(artFor(ui.active).text).find(l => l.nid === nid);
  if (!layer) return;
  const next = roleFor(layer, settings) === 'cut' ? 'fill' : 'cut';
  commit(() => { settings.roles = { ...settings.roles, [nid]: next }; });
}

function undo() { const state = history.undo(snapshot()); if (state) restore(state); }
function redo() { const state = history.redo(snapshot()); if (state) restore(state); }

/* -------------------------------------------------------------------------- */
/* Inspector                                                                  */
/* -------------------------------------------------------------------------- */

const section = (title, ...children) => h('section', { class: 'insp-section' }, title ? h('h3', {}, title) : null, ...children);

function slider(label, value, { min, max, step = 1, unit = '%', onInput, onCommit }) {
  const out = h('span', { class: 'slider-value' }, `${value}${unit}`);
  const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
  input.addEventListener('input', () => { out.textContent = `${input.value}${unit}`; onInput(Number(input.value)); });
  if (onCommit) input.addEventListener('change', onCommit);
  return h('label', { class: 'slider' }, h('span', { class: 'slider-head' }, h('span', {}, label), out), input);
}

function numberField(label, value, onChange, unit = '%') {
  const input = h('input', { type: 'number', value, step: '1', 'aria-label': label });
  input.addEventListener('change', () => onChange(Number(input.value)));
  return h('label', { class: 'num-field' }, h('span', {}, `${label} ${unit}`), input);
}

function chips(options, current, onPick, label) {
  return h('div', { class: 'chips', role: 'group', 'aria-label': label }, ...options.map(([value, text]) => h('button', {
    type: 'button', 'data-value': value, class: `chip${String(value) === String(current) ? ' active' : ''}`, 'aria-pressed': String(String(value) === String(current)), onclick: () => onPick(value)
  }, text)));
}

/** Palette swatches plus a HEX field. */
function colourPicker(label, value, onPick) {
  const colours = store.palette?.colors ?? [];
  const hex = h('input', { class: 'hex-input', value, spellcheck: false, 'aria-label': `${label} HEX` });
  hex.addEventListener('change', () => {
    const next = hex.value.trim().startsWith('#') ? hex.value.trim() : `#${hex.value.trim()}`;
    if (HEX.test(next)) onPick(next.toUpperCase());
    else { hex.value = value; toast('Enter a six-digit HEX colour.', 'error'); }
  });
  const picker = h('input', { type: 'color', value, 'aria-label': `${label} picker`, class: 'color-input' });
  picker.addEventListener('input', () => onPick(picker.value.toUpperCase()));
  return h('div', { class: 'colour-picker' },
    h('div', { class: 'swatch-row' }, ...colours.map(c => h('button', {
      type: 'button', class: `mini-swatch${c.hex === value ? ' active' : ''}`, style: `background:${c.hex}`,
      title: `${c.name.replace('BrandPrimary', 'Primary ')} ${c.hex}`, 'aria-label': `${c.name.replace('BrandPrimary', 'Primary ')} ${c.hex}`,
      onclick: () => onPick(c.hex)
    }))),
    (store.logoColours || []).length ? h('div', { class: 'swatch-row', title: 'Colours in the logo' },
      h('span', { class: 'muted small swatch-label' }, 'Logo'),
      ...store.logoColours.map(c => h('button', { type: 'button', class: `mini-swatch${c === value ? ' active' : ''}`, style: `background:${c}`, title: `From the logo ${c}`, 'aria-label': `From the logo ${c}`, onclick: () => onPick(c) }))) : null,
    h('div', { class: 'hex-row' }, picker, hex, eyedropperButton(onPick)));
}

function toggle(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'toggle' }, input, h('span', {}, label));
}

/** Change a setting and redraw the stage (sliders call this many times a second). */
let settingFrame = 0;
function setSetting(key, value, { inspector = false } = {}) {
  settingsOf(ui.active)[key] = value;
  cancelAnimationFrame(settingFrame);
  settingFrame = requestAnimationFrame(() => { renderStage(); renderRail(); if (inspector) renderInspector(); });
}

function renderInspector() {
  const output = active();
  const settings = settingsOf(output.id);
  const art = artFor(output.id);
  const panel = byId('inspector');
  if (!doc.shared) {
    panel.replaceChildren(section('Start here', h('p', { class: 'muted' }, 'Upload the client logo on the left. Every output updates from that one file.')));
    return;
  }
  const parts = [];

  if (output.mono) {
    const roleCount = Object.keys(settings.roles).length;
    parts.push(section('Monochrome',
      chips([['#FFFFFF', 'White'], ['#000000', 'Black']], settings.monoColor, v => setSetting('monoColor', v, { inspector: true }), 'Icon colour'),
      h('p', { class: 'muted small' }, 'Android uses white icons in the status bar and tints them in notifications. Transparent areas stay transparent.'),
      slider(art.kind === 'svg' ? 'Shapes lighter than this become cut-outs' : 'Pixels lighter than this are removed', settings.threshold, { min: 0, max: 100, onInput: v => setSetting('threshold', v), onCommit: () => renderInspector() }),
      toggle('Invert (swap filled and cut-out areas)', settings.invert, v => setSetting('invert', v, { inspector: true })),
      toggle('Fit visible shapes (size the icon to what is not cut out)', settings.fitVisible, v => setSetting('fitVisible', v, { inspector: true })),
      roleCount ? h('button', { type: 'button', class: 'link-btn', onclick: () => commit(() => { settings.roles = {}; }) }, `Reset ${roleCount} manual ${roleCount === 1 ? 'choice' : 'choices'}`) : null));
  }

  if (output.mono && ui.selected && art.kind === 'svg') {
    const layer = listLayers(art.text).find(l => l.nid === ui.selected);
    if (layer) {
      const role = roleFor(layer, settings);
      parts.unshift(section('Selected shape',
        h('p', { class: 'muted small' }, `${layer.label} · original colour ${layer.fill}`),
        chips([['fill', 'Fill'], ['cut', 'Cut out']], role, v => { if (v !== role) toggleRole(layer.nid); }, 'Shape role'),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn', onclick: () => editShared(text => toggleLayerHidden(text, layer.nid)) }, layer.hidden ? 'Show' : 'Hide'),
          h('button', { type: 'button', class: 'btn', onclick: () => deleteSelected(layer.nid) }, 'Delete'))));
    }
  }

  if (output.id === 'brand') {
    parts.push(section('Artwork',
      h('p', { class: 'muted' }, doc.brandOwn ? `Own file: ${doc.brandOwn.name}` : 'Uses the shared logo'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => byId('brandInput').click() }, 'Use own file'),
        doc.brandOwn ? h('button', { type: 'button', class: 'btn', onclick: () => commit(() => { doc.brandOwn = null; settings.erase = []; settings.crop = null; }) }, 'Use shared logo') : null)));
  }

  if (canErase(output)) {
    if (!settings.erase) settings.erase = [];
    if (settings.tolerance === undefined) settings.tolerance = 24;
    parts.push(section('Remove background',
      h('p', { class: 'muted' }, 'Auto-erase finds the background. For leftovers, turn the eraser on, click a part, check the red highlight, then confirm.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: `btn${ui.eraser ? ' btn-on' : ''}`, 'aria-pressed': String(ui.eraser), onclick: () => { ui.eraser = !ui.eraser; ui.pendingErase = null; renderAll(); } }, ui.eraser ? 'Eraser on' : 'Eraser off'),
        h('button', { type: 'button', class: 'btn', onclick: () => guard(autoErase) }, 'Auto-erase background')),
      slider('Colour tolerance', settings.tolerance, { min: 0, max: 100, unit: '', onInput: v => setSetting('tolerance', v) }),
      settings.erase.length ? h('button', { type: 'button', class: 'link-btn', onclick: () => commit(() => { settings.erase = []; }) }, `Reset ${settings.erase.length} erase ${settings.erase.length === 1 ? 'edit' : 'edits'}`) : null));
  }

  if (EDITABLE.has(output.id)) {
    const crop = settings.crop;
    parts.push(section('Crop',
      chips([['none', 'None'], ['square', 'Square'], ['circle', 'Circle'], ['rect', 'Free']], crop?.shape || 'none', chooseCrop, 'Crop shape'),
      crop ? h('button', { type: 'button', class: 'btn', onclick: () => guard(() => openCropDialog(crop)) }, 'Adjust crop') : null));
  }

  if (output.layers && art.kind === 'png') {
    parts.push(section('Layers', h('p', { class: 'muted' }, 'Shape editing needs an SVG logo. Upload an SVG to select and delete shapes.')));
  } else if (hasLayers(output)) {
    const layers = listLayers(art.text);
    const suggestion = ui.suggestion && layers.find(l => l.nid === ui.suggestion);
    parts.push(section(null,
      h('div', { class: 'section-head' }, h('h3', {}, 'Layers'), h('button', { type: 'button', class: 'link-btn', onclick: findBackground }, 'Find background')),
      suggestion ? h('div', { class: 'suggest' }, h('p', {}, `${suggestion.label} looks like a background. Remove it?`),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn btn-light', onclick: () => (output.mono ? (ui.suggestion = null, commit(() => { settings.roles = { ...settings.roles, [suggestion.nid]: 'cut' }; })) : deleteSelected(suggestion.nid)) }, output.mono ? 'Cut it out' : 'Remove'),
          h('button', { type: 'button', class: 'btn', onclick: () => { ui.suggestion = null; renderInspector(); drawBoxes(); } }, 'Keep'))) : null,
      h('div', { class: 'layer-list', role: 'list' }, ...layers.map(layer => h('div', {
        role: 'listitem', class: `layer${layer.nid === ui.selected ? ' selected' : ''}${layer.hidden ? ' is-hidden' : ''}`,
        onmouseenter: () => { ui.hover = layer.nid; drawBoxes(); }, onmouseleave: () => { ui.hover = null; drawBoxes(); }
      },
      h('button', { type: 'button', class: 'layer-pick', onclick: () => { ui.selected = layer.nid; ui.suggestion = null; renderInspector(); drawBoxes(); } },
        h('span', { class: 'layer-dot', style: `background:${layer.fill}` }), h('span', { class: 'layer-name' }, layer.label)),
      output.mono ? h('button', { type: 'button', class: `role-btn${roleFor(layer, settings) === 'cut' ? ' is-cut' : ''}`, title: 'Switch between Fill and Cut out (X)', onclick: () => toggleRole(layer.nid) }, roleFor(layer, settings) === 'cut' ? 'Cut out' : 'Fill') : null,
      h('button', { type: 'button', class: 'icon-btn', title: layer.hidden ? 'Show' : 'Hide', 'aria-label': `${layer.hidden ? 'Show' : 'Hide'} ${layer.label}`, onclick: () => editShared(text => toggleLayerHidden(text, layer.nid)) }, layer.hidden ? 'Show' : 'Hide'),
      h('button', { type: 'button', class: 'icon-btn danger', title: 'Delete', 'aria-label': `Delete ${layer.label}`, onclick: () => deleteSelected(layer.nid) }, 'Delete')))),
      h('p', { class: 'muted small' }, output.mono
        ? `${layers.length} shapes. Fill / Cut out applies to this icon only; Hide and Delete change the shared logo.`
        : `${layers.length} shapes. Hidden shapes are left out of every export.`)));
  }

  if (output.id === 'island') {
    parts.push(section('Width', slider('Width', settings.width, { min: 18, max: 600, unit: ' px', onInput: v => setSetting('width', v) })));
  }

  parts.push(section('Position and size',
    h('div', { class: 'btn-row three' },
      h('button', { type: 'button', class: 'btn', onclick: () => commit(() => Object.assign(settings, { padding: 0, scale: 1, offsetX: 0, offsetY: 0 })) }, 'Fit'),
      h('button', { type: 'button', class: 'btn', onclick: () => commit(() => Object.assign(settings, { offsetX: 0, offsetY: 0 })) }, 'Center'),
      h('button', { type: 'button', class: 'btn', onclick: () => commit(() => Object.assign(settings, output.defaults.padding !== undefined ? { padding: output.defaults.padding, scale: 1, offsetX: 0, offsetY: 0 } : {})) }, 'Reset')),
    h('div', { class: 'num-row' },
      numberField('X', Math.round(settings.offsetX * 1000) / 10, v => commit(() => { settings.offsetX = clamp(v, -200, 200) / 100; })),
      numberField('Y', Math.round(settings.offsetY * 1000) / 10, v => commit(() => { settings.offsetY = clamp(v, -200, 200) / 100; })),
      numberField('Scale', Math.round(settings.scale * 100), v => commit(() => { settings.scale = clamp(v, 5, 400) / 100; }))),
    slider('Padding', Math.round(settings.padding * 100), { min: 0, max: 40, onInput: v => setSetting('padding', v / 100) })));

  const bgSection = [];
  if (!output.forceBackground) bgSection.push(toggle(output.id === 'splash' ? 'Use icon background (240 dp canvas)' : 'Fill background', settings.background, v => setSetting('background', v, { inspector: true })));
  if (output.id === 'splash' && settings.background) {
    bgSection.push(chips([['full', 'Full canvas'], ['safe', 'Safe zone only']], settings.bgArea || 'full', v => {
      const s = settingsOf(ui.active);
      if (v === 'safe' && s.bgArea !== 'safe' && !s.radius) s.radius = 50;
      setSetting('bgArea', v, { inspector: true });
    }, 'Background area'));
  }
  if (output.forceBackground || settings.background) bgSection.push(colourPicker('Background', settings.backgroundColor, v => setSetting('backgroundColor', v, { inspector: true })));
  if (output.forceBackground) bgSection.push(h('p', { class: 'muted small' }, 'App Store icons must be opaque, so a background is always used.'));
  if (output.roundCorners) {
    bgSection.push(slider('Round corners', settings.radius, { min: 0, max: 50, onInput: v => setSetting('radius', v), onCommit: () => renderInspector() }));
    if (output.id === 'splash' && settings.radius > 0) {
      bgSection.push(h('p', { class: 'muted small' }, safeZoneBackground(output, settings)
        ? 'Rounds the safe-zone background. 50% makes a circle that matches the Android 12 crop.'
        : settings.background
        ? 'Rounds the icon background. Android 12 and newer crop splash icons to a circle, so the corners show on older Android versions and custom splash screens.'
        : 'Without an icon background, rounding trims the artwork corners.'));
    }
  }
  if (!output.mono) parts.push(section(output.id === 'brand' ? 'Icon background' : 'Background', ...bgSection));

  if (output.id === 'brand') {
    parts.push(section('Welcome screen background',
      colourPicker('Welcome background', settings.welcomeBackground, v => { settings.welcomeBackground = v; ui.view = 'context'; renderAll(); })));
  }

  if (output.id === 'sizes') {
    const add = h('input', { type: 'number', min: 1, max: 4096, placeholder: 'e.g. 180', 'aria-label': 'New size in px', class: 'hex-input' });
    const addSize = () => {
      const size = Math.round(Number(add.value));
      if (!(size >= 1 && size <= 4096)) { toast('Enter a size from 1 to 4096 px.', 'error'); return; }
      if (settings.sizes.includes(size)) { toast(`${size} px is already in the list.`, 'error'); return; }
      setSetting('sizes', [...settings.sizes, size].sort((a, b) => a - b), { inspector: true });
    };
    add.addEventListener('keydown', event => { if (event.key === 'Enter') addSize(); });
    parts.push(section('Export sizes',
      h('div', { class: 'size-list' }, ...settings.sizes.map(size => h('span', { class: 'size-chip' }, `${size} px`,
        h('button', { type: 'button', class: 'size-remove', 'aria-label': `Remove ${size} px`, onclick: () => { if (settings.sizes.length > 1) setSetting('sizes', settings.sizes.filter(n => n !== size), { inspector: true }); } }, '×')))),
      h('div', { class: 'hex-row' }, add, h('button', { type: 'button', class: 'btn', onclick: addSize }, 'Add'))));
  }

  const exportParts = [];
  const formatLabel = f => (output.mono && f === 'png' ? 'PNG set' : f === 'xml' ? 'Vector XML' : f.toUpperCase());
  if (output.formats.length > 1) exportParts.push(chips(output.formats.map(f => [f, formatLabel(f)]), settings.format, v => setSetting('format', v, { inspector: true }), 'Format'));
  if (output.mono) {
    const nameInput = h('input', { class: 'hex-input', value: settings.resourceName, spellcheck: false, 'aria-label': 'Resource name' });
    nameInput.addEventListener('change', () => {
      const name = nameInput.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '') || 'ic_stat_notification';
      nameInput.value = name;
      setSetting('resourceName', name);
    });
    exportParts.push(h('label', { class: 'num-field' }, h('span', {}, 'Resource name'), nameInput));
    exportParts.push(h('p', { class: 'muted small' }, {
      xml: 'Android Vector Drawable (24 dp). Put it in res/drawable/ and use it as the notification small icon.',
      svg: '24 × 24 SVG of plain paths with real cut-outs. Android Studio\'s Vector Asset import accepts it.',
      png: 'Zip with drawable-mdpi to drawable-xxxhdpi PNGs (24 to 96 px). Unzip into res/.'
    }[settings.format]));
  }
  const showResolution = settings.format === 'png' && settings.resolution !== undefined;
  if (showResolution) {
    exportParts.push(chips([[1, '1×'], [2, '2×'], [3, '3×'], [4, '4×'], ['custom', 'Custom']], settings.resolution, v => setSetting('resolution', v, { inspector: true }), 'PNG resolution'));
    if (settings.resolution === 'custom') exportParts.push(numberField('Width', settings.customSize, v => setSetting('customSize', clamp(v, 1, 4096), { inspector: true }), 'px'));
    exportParts.push(h('p', { class: 'muted small' }, `PNG at ${pngWidth(output, settings)} px wide. The design canvas does not change.`));
  }
  if (output.id === 'splash' && settings.format !== 'png') {
    exportParts.push(h('p', { class: 'muted small' }, settings.format === 'xml'
      ? 'Android Vector Drawable. Put it in res/drawable/ and use it as the splash icon. No import step needed.'
      : 'Plain paths only, so Android Studio\'s Vector Asset import accepts it.'));
    if (art.kind === 'png') {
      exportParts.push(h('div', { class: 'suggest' },
        h('p', {}, 'Your logo is a PNG. Android vectors cannot contain images, so convert it to vector shapes first.'),
        h('button', { type: 'button', class: 'btn btn-light', onclick: () => guard(convertLogoToVector) }, 'Convert logo to vector')));
    }
  }
  if (output.id === 'brand') exportParts.push(h('p', { class: 'muted small' }, 'Icon exports as PNG only. Use Copy image or Download on the Welcome screen tab for the screen preview.'));
  if (output.id === 'appicon') exportParts.push(h('p', { class: 'muted small' }, 'Flattened PNG with no alpha channel, ready for App Store Connect.'));
  exportParts.push(h('button', { type: 'button', class: 'btn btn-block', onclick: () => guard(exportActive) }, 'Export this asset'));
  parts.push(section('Export', ...exportParts));

  panel.replaceChildren(...parts);
}

/* -------------------------------------------------------------------------- */
/* Export and copy                                                            */
/* -------------------------------------------------------------------------- */

async function exportActive() {
  const output = active();
  await ensurePrepared(output.id);
  const files = await exportFiles(output, settingsOf(output.id), artFor(output.id));
  if (files.some(file => file.filename.includes('/'))) {
    // Files in folders (Android res/drawable-*) are delivered as one zip.
    const entries = await Promise.all(files.map(async file => ({ path: file.filename, data: new Uint8Array(await file.blob.arrayBuffer()) })));
    const name = `${output.id}-android-res.zip`;
    downloadBlob(name, new Blob([createZip(entries)], { type: 'application/zip' }));
    toast(`Exported ${name} (${files.length} files)`);
    return;
  }
  files.forEach((file, index) => setTimeout(() => downloadBlob(file.filename, file.blob), index * 250));
  const note = files.warnings?.length ? ` Note: ${files.warnings.join(' ')}` : '';
  toast((files.length === 1 ? `Exported ${files[0].filename}.` : `Exported ${files.length} files.`) + note, note ? 'error' : 'ok');
}

/** PNG of whatever the stage shows: the asset, or its in-context preview. */
async function stagePng() {
  const output = active();
  await ensurePrepared(output.id);
  const settings = settingsOf(output.id);
  const art = artFor(output.id);
  if (ui.view === 'context' && output.contextLabel) {
    const { svg, width, height } = await contextSvg(output, settings, art, { tint: shade(600) });
    return svgToPng(svg, width * 3, height * 3);
  }
  const { w } = output.canvas(settings);
  return outputPng(output, settings, art, output.id === 'island' ? w * 4 : w < 400 ? w * 2 : w);
}

const stageFileName = () => `${ui.active}${ui.view === 'context' ? '-preview' : ''}.png`;

/** Files for the Export kit: every output with its current settings, plus the welcome screen. */
export async function studioKitEntries() {
  if (!doc.shared) return [];
  await ensureAllPrepared();
  const entries = [];
  for (const output of OUTPUTS) {
    let settings = settingsOf(output.id);
    let files;
    try {
      files = await exportFiles(output, settings, artFor(output.id));
    } catch (error) {
      if (!(error instanceof VectorExportError)) throw error;
      settings = { ...settings, format: 'png' }; // PNG logo: vectors are impossible, ship PNGs instead
      files = await exportFiles(output, settings, artFor(output.id));
    }
    if (output.id === 'splash' && settings.format !== 'png') {
      // The kit always carries both Android vector forms of the splash icon.
      const other = await exportFiles(output, { ...settings, format: settings.format === 'xml' ? 'svg' : 'xml' }, artFor(output.id));
      files = [...files, ...other];
    }
    for (const file of files) entries.push({ path: `${output.platform}/${file.filename}`, data: new Uint8Array(await file.blob.arrayBuffer()) });
  }
  const brand = outputById('brand');
  const { svg, width, height } = await contextSvg(brand, settingsOf('brand'), artFor('brand'));
  const png = await svgToPng(svg, width * 3, height * 3);
  entries.push({ path: 'android/welcome-screen-preview.png', data: new Uint8Array(await png.arrayBuffer()) });
  return entries;
}

/* -------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* -------------------------------------------------------------------------- */

function renderToolbar() {
  byId('undoBtn').disabled = !history.canUndo;
  byId('redoBtn').disabled = !history.canRedo;
  const output = active();
  setPressed('ovSafe', ui.overlays.safe);
  setPressed('ovGrid', ui.overlays.grid);
  setPressed('ovMask', ui.overlays.mask);
  byId('ovSafe').hidden = output.id !== 'splash';
  byId('ovMask').hidden = output.platform !== 'ios' || output.id === 'island';
  byId('zoomValue').textContent = `${Math.round(ui.zoom * 100)}%`;
}

function renderAll() {
  renderRail();
  renderToolbar();
  renderInspector();
  renderStage();
}

const isTyping = target => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function onKeyDown(event) {
  if (byId('studioView').hidden || isTyping(event.target) || byId('pasteDialog').open) return;
  const mod = event.metaKey || event.ctrlKey;
  if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
  if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return; }
  if ((event.key === 'Delete' || event.key === 'Backspace') && ui.selected) { event.preventDefault(); deleteSelected(); return; }
  if (event.key.toLowerCase() === 'x' && ui.selected && active().mono) { event.preventDefault(); toggleRole(ui.selected); return; }
  if (ui.pendingErase && event.key === 'Enter') { event.preventDefault(); confirmErase(); return; }
  if (event.key === 'Escape' && ui.pendingErase) { cancelErase(); return; }
  if (event.key === 'Escape') { ui.selected = null; ui.suggestion = null; ui.eraser = false; renderAll(); return; }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[event.key] && doc.shared && ui.view === 'canvas') {
    event.preventDefault();
    const step = event.shiftKey ? 0.02 : 0.005;
    const settings = settingsOf(ui.active);
    commit(() => {
      settings.offsetX = Math.round((settings.offsetX + arrows[event.key][0] * step) * 1000) / 1000;
      settings.offsetY = Math.round((settings.offsetY + arrows[event.key][1] * step) * 1000) / 1000;
    });
  }
}

/** Set up the Image Studio once its markup is in the page. */
export function initStudio() {
  byId('logoUpload').addEventListener('click', () => byId('logoInput').click());
  byId('stageUpload').addEventListener('click', () => byId('logoInput').click());
  byId('logoInput').addEventListener('change', event => guard(async () => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) setSharedLogo(await readArtwork(file));
  }));
  byId('brandInput').addEventListener('change', event => guard(async () => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const art = await readArtwork(file);
    commit(() => { doc.brandOwn = art; settingsOf('brand').erase = []; settingsOf('brand').crop = null; });
    toast(`Brand icon now uses ${art.name}. Other outputs are unchanged.`);
  }));

  const view = byId('studioView');
  view.addEventListener('dragover', event => { event.preventDefault(); view.classList.add('dragging'); });
  view.addEventListener('dragleave', event => { if (event.target === view) view.classList.remove('dragging'); });
  view.addEventListener('drop', event => guard(async () => {
    event.preventDefault();
    view.classList.remove('dragging');
    const file = event.dataTransfer.files?.[0];
    if (file) setSharedLogo(await readArtwork(file));
  }));

  const dialog = byId('pasteDialog');
  byId('logoPaste').addEventListener('click', () => { byId('pasteText').value = doc.shared?.kind === 'svg' ? cleanSvg(doc.shared.text) : ''; dialog.showModal(); });
  byId('pasteCancel').addEventListener('click', () => dialog.close());
  byId('pasteApply').addEventListener('click', () => guard(() => {
    const { text } = prepareSource(byId('pasteText').value.trim());
    dialog.close();
    setSharedLogo({ kind: 'svg', text, name: 'pasted.svg' });
  }));

  byId('undoBtn').addEventListener('click', undo);
  byId('redoBtn').addEventListener('click', redo);
  for (const [id, key] of [['ovSafe', 'safe'], ['ovGrid', 'grid'], ['ovMask', 'mask']]) {
    byId(id).addEventListener('click', () => { ui.overlays[key] = !ui.overlays[key]; renderToolbar(); renderStage(); });
  }
  byId('zoomOut').addEventListener('click', () => { ui.zoom = Math.max(0.5, ui.zoom - 0.25); renderToolbar(); renderStage(); });
  byId('zoomIn').addEventListener('click', () => { ui.zoom = Math.min(3, ui.zoom + 0.25); renderToolbar(); renderStage(); });
  byId('zoomValue').addEventListener('click', () => { ui.zoom = 1; renderToolbar(); renderStage(); });
  byId('viewCanvas').addEventListener('click', () => { ui.view = 'canvas'; renderStage(); });
  byId('viewContext').addEventListener('click', () => { ui.view = 'context'; ui.selected = null; renderStage(); });

  // Copy must start inside the click, with the PNG passed as a promise (Safari requirement).
  byId('stageCopy').addEventListener('click', () => {
    copyPng(stagePng()).then(() => toast('Copied. Paste it anywhere.'), error => toast(error.message, 'error'));
  });
  byId('stageDownload').addEventListener('click', () => guard(async () => {
    downloadBlob(stageFileName(), await stagePng());
    toast(`Downloaded ${stageFileName()}`);
  }));

  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', () => drawBoxes());
  subscribe(() => { if (!byId('studioView').hidden) renderInspector(); });
  renderAll();
}

/** Trace the shared PNG logo into vector shapes (same engine as the PNG to SVG tab) and use the result. */
async function convertLogoToVector() {
  const art = doc.shared;
  if (art?.kind !== 'png') return;
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The PNG could not be read.'));
    img.src = art.dataUrl;
  });
  const { result } = traceImage(image, { ...PRESETS.logo, removeBackground: 'auto', smoothEdges: true, shapes: true });
  useLogoSvg(result.svg, art.name.replace(/\.png$/i, '.svg'));
  toast('Converted to vector. Check the result: for fine-tuning use the PNG to SVG tab.');
}

/** Use SVG markup (e.g. from PNG to SVG) as the shared client logo. */
export function useLogoSvg(svg, name) {
  const { text } = prepareSource(svg);
  setSharedLogo({ kind: 'svg', text, name });
}

/** Redraw when the Image Studio tab is opened (palette may have changed). */
export function showStudio() {
  renderAll();
}

/* -------------------------------------------------------------------------- */
/* Logo colours, crop                                                         */
/* -------------------------------------------------------------------------- */

/** Main colours of a logo (background left out), for one-click colour picking. */
export async function logoColours(art) {
  if (!art) return [];
  // Full resolution (up to 1024 px): thin text colours vanish when the logo is shrunk first.
  const raster = await rasterizeArtwork(art);
  const { data, width, height } = raster.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, raster.width, raster.height);
  const analysis = analyse({ data, width, height }, { scale: 1 });
  return analysis.colours
    .filter(c => c.index !== analysis.background && c.area > 0.001)
    .sort((a, b) => b.area - a.area)
    .slice(0, 6)
    .map(c => c.hex.toUpperCase());
}

function chooseCrop(shape) {
  const output = active();
  const settings = settingsOf(output.id);
  if (shape === 'none') { if (settings.crop) commit(() => { settings.crop = null; }); return; }
  const size = artworkSize(sourceArt(output.id));
  const current = settings.crop;
  // Square and circle share the same box, so switching between them keeps your framing.
  const keep = current && current.shape !== 'rect' && shape !== 'rect';
  guard(() => openCropDialog(keep ? { ...current, shape } : current && shape === 'rect' ? { ...current, shape } : defaultCrop(shape, size)));
}

/**
 * Crop editor: the whole artwork with a box on top. Drag inside the box to
 * move it, drag a corner to resize. Square and circle keep a 1:1 box.
 */
async function openCropDialog(start) {
  const output = active();
  const id = output.id;
  const settings = settingsOf(id);
  const source = sourceArt(id);
  const size = artworkSize(source);
  const base = canErase(output) ? await erasedArtwork(source, settings.erase || [], settings.tolerance) : await rasterizeArtwork(source);
  const box = { ...start };
  const locked = () => box.shape === 'square' || box.shape === 'circle';
  const aspect = size.h / size.w; // fraction-width per fraction-height for a 1:1 box

  const maxW = 520;
  const maxH = 380;
  const scale = Math.min(maxW / size.w, maxH / size.h);
  const dw = Math.round(size.w * scale);
  const dh = Math.round(size.h * scale);
  const img = h('img', { src: base.toDataURL('image/png'), alt: '', draggable: false, style: `width:${dw}px;height:${dh}px` });
  const frameEl = h('div', { class: 'crop-box' });
  const handles = ['nw', 'ne', 'sw', 'se'].map(corner => h('span', { class: `crop-handle crop-${corner}`, 'data-corner': corner }));
  frameEl.append(...handles);
  const area = h('div', { class: 'crop-area checker', style: `width:${dw}px;height:${dh}px` }, img, frameEl);

  const draw = () => {
    frameEl.classList.toggle('is-circle', box.shape === 'circle');
    Object.assign(frameEl.style, { left: `${box.x * dw}px`, top: `${box.y * dh}px`, width: `${box.w * dw}px`, height: `${box.h * dh}px` });
  };
  const shapeChips = chips([['square', 'Square'], ['circle', 'Circle'], ['rect', 'Free']], box.shape, value => {
    box.shape = value;
    if (locked()) {
      // Make the box 1:1 around its centre.
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      let side = Math.min(box.w * size.w, box.h * size.h);
      side = Math.min(side, 2 * cx * size.w, 2 * (1 - cx) * size.w, 2 * cy * size.h, 2 * (1 - cy) * size.h);
      box.w = side / size.w;
      box.h = side / size.h;
      box.x = cx - box.w / 2;
      box.y = cy - box.h / 2;
    }
    shapeChips.querySelectorAll('.chip').forEach(chip => chip.classList.toggle('active', chip.dataset.value === value));
    draw();
  }, 'Crop shape');

  let drag = null;
  area.addEventListener('pointerdown', event => {
    const corner = event.target.dataset?.corner;
    if (!corner && event.target !== frameEl) return;
    event.preventDefault();
    area.setPointerCapture(event.pointerId);
    drag = { corner, sx: event.clientX, sy: event.clientY, start: { ...box } };
  });
  area.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = (event.clientX - drag.sx) / dw;
    const dy = (event.clientY - drag.sy) / dh;
    const s = drag.start;
    if (!drag.corner) {
      box.x = clamp(s.x + dx, 0, 1 - s.w);
      box.y = clamp(s.y + dy, 0, 1 - s.h);
    } else {
      const left = drag.corner.includes('w');
      const top = drag.corner.includes('n');
      const ax = left ? s.x + s.w : s.x; // anchor: the opposite corner
      const ay = top ? s.y + s.h : s.y;
      let px = clamp((left ? s.x : s.x + s.w) + dx, 0, 1);
      let py = clamp((top ? s.y : s.y + s.h) + dy, 0, 1);
      let w = Math.max(0.02, Math.abs(px - ax));
      let hh = Math.max(0.02, Math.abs(py - ay));
      if (locked()) {
        const room = Math.min(left ? ax : 1 - ax, (top ? ay : 1 - ay) * aspect);
        const side = Math.min(Math.max(w, hh * aspect), room);
        w = side;
        hh = side / aspect;
      }
      box.w = w;
      box.h = hh;
      box.x = left ? ax - w : ax;
      box.y = top ? ay - hh : ay;
    }
    draw();
  });
  const end = () => { drag = null; };
  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);

  const dialog = h('dialog', { class: 'dialog crop-dialog', 'aria-label': 'Crop' },
    h('h3', {}, 'Crop'),
    h('p', { class: 'muted small' }, 'Drag the box to move it. Drag a corner to resize.'),
    shapeChips,
    area,
    h('div', { class: 'btn-row dialog-actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => { Object.assign(box, defaultCrop(box.shape, size)); draw(); } }, 'Reset'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-accent', onclick: () => { dialog.close(); commit(() => { settings.crop = { ...box }; }); } }, 'Apply crop')));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  draw();
  dialog.showModal();
}
