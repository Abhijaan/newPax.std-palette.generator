/**
 * PNG to SVG page controller.
 *
 * The heavy lifting is in vectorize.js (pure). This file prepares the working
 * image, runs the two steps when settings change, and draws the comparison.
 */
import { byId, guard, h, toast } from '../core/dom.js';
import { copyText, downloadData, readDataUrl } from '../core/files.js';
import { analyse, buildSvg, PRESETS } from './vectorize.js';
import { prepareWork } from './trace-image.js';
import { flattenSvg, toCleanSvg, toVectorDrawable } from '../studio/android-vector.js';

const settings = { preset: 'logo', colours: 'auto', detail: PRESETS.logo.detail, corners: PRESETS.logo.corners, specks: PRESETS.logo.specks, removeBackground: 'auto', smoothEdges: true, shapes: true, removeShadows: true };
const state = { source: null, work: null, analysis: null, result: null, edits: {}, view: 'compare', split: 50, outline: false, zoom: 1, ms: 0 };
let onUseInStudio = () => {};

let runTimer = 0;
/** Re-run the pipeline. `from` = 'work' | 'analyse' | 'trace' says how much changed. */
function run(from = 'trace') {
  if (!state.source) return;
  clearTimeout(runTimer);
  byId('vecBusy').hidden = false;
  runTimer = setTimeout(() => guard(() => {
    const started = performance.now();
    if (from === 'work') state.work = prepareWork(state.source.image, settings.smoothEdges);
    if (from === 'work' || from === 'analyse') {
      state.analysis = analyse(state.work, { colours: settings.colours, removeBackground: settings.removeBackground, scale: state.work.scale, removeShadows: settings.removeShadows });
      state.edits = {};
    }
    state.result = buildSvg(state.analysis, { detail: settings.detail, corners: settings.corners, specks: settings.specks, shapes: settings.shapes, scale: state.work.scale, edits: state.edits });
    state.ms = Math.round(performance.now() - started);
    byId('vecBusy').hidden = true;
    render();
  }), 60);
}

async function loadFile(file) {
  if (!file) return;
  if (!/image\/(png|jpe?g|webp|gif)/.test(file.type) && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) throw new Error('Choose a PNG (or JPG/WebP) image.');
  const dataUrl = await readDataUrl(file);
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be read.'));
    img.src = dataUrl;
  });
  state.source = { name: file.name.replace(/\.[^.]+$/, ''), dataUrl, image, width: image.naturalWidth, height: image.naturalHeight, size: file.size };
  run('work');
}

/* ------------------------------------------------------------------ render */

const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
const svgUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Outline view: every path as a thin line so nodes and curves can be checked. */
function outlineSvg(svg) {
  return svg.replace(/<g fill="[^"]*"/g, '<g fill="none" stroke="#4C9AFF" stroke-width="1"').replace(/<(path|circle|ellipse|rect) /g, '<$1 vector-effect="non-scaling-stroke" ');
}

function render() {
  const { source, result, analysis } = state;
  byId('vecEmpty').hidden = Boolean(source);
  byId('vecWorkspace').hidden = !source;
  byId('vecSourceName').textContent = source ? `${source.name}.png` : 'No image yet';
  byId('vecSourceMeta').textContent = source ? `${source.width} × ${source.height} px · ${kb(source.size)}` : 'PNG, JPG or WebP';
  const thumb = byId('vecThumb');
  thumb.replaceChildren(...(source ? [h('img', { src: source.dataUrl, alt: '' })] : []));
  for (const id of ['vecDownload', 'vecCopy', 'vecUse', 'vecXml']) byId(id).disabled = !result;
  renderControls();
  if (!source || !result) return;

  const found = Object.entries(result.shapes).filter(([, n]) => n).map(([type, n]) => `${n} ${type === 'path' ? (n === 1 ? 'outline' : 'outlines') : type + (n === 1 ? '' : 's')}`).join(' · ');
  byId('vecStats').textContent = `${found || 'nothing traced'} · ${result.nodes} curve nodes · ${kb(result.bytes)} · ${state.ms} ms`;

  const box = byId('vecCompare');
  const ratio = source.height / source.width;
  // Fit the stage width (vector output stays sharp at any size; zoom goes beyond it).
  const available = Math.max(320, (byId('vecWorkspace').clientWidth || 760) - 32);
  const width = Math.min(available, 760, ratio > 1.4 ? 520 / ratio * 1.4 : 760) * state.zoom;
  box.style.width = `${width}px`;
  box.style.height = `${width * ratio}px`;

  const svg = state.outline ? outlineSvg(result.svg) : result.svg;
  const original = byId('vecOriginal');
  const traced = byId('vecTraced');
  original.src = source.dataUrl;
  traced.src = svgUrl(svg);
  original.hidden = state.view === 'svg' && !state.outline;
  traced.hidden = state.view === 'original';
  original.style.opacity = state.outline && state.view !== 'original' ? '0.35' : '1';
  const showSplit = state.view === 'compare' && !state.outline;
  traced.style.clipPath = showSplit ? `inset(0 0 0 ${state.split}%)` : 'none';
  byId('vecHandle').hidden = !showSplit;
  byId('vecHandle').style.left = `${state.split}%`;
  for (const [id, view] of [['vecViewCompare', 'compare'], ['vecViewSvg', 'svg'], ['vecViewOriginal', 'original']]) {
    byId(id).classList.toggle('active', state.view === view);
    byId(id).setAttribute('aria-pressed', String(state.view === view));
  }
  byId('vecOutline').classList.toggle('active', state.outline);
  byId('vecOutline').setAttribute('aria-pressed', String(state.outline));
  byId('vecZoomValue').textContent = `${Math.round(state.zoom * 100)}%`;

  renderColours(analysis);
}

function chipGroup(id, options, current, onPick) {
  byId(id).replaceChildren(...options.map(([value, label]) => h('button', {
    type: 'button', class: `chip${String(value) === String(current) ? ' active' : ''}`, 'aria-pressed': String(String(value) === String(current)),
    onclick: () => onPick(value)
  }, label)));
}

function renderControls() {
  chipGroup('vecPresets', Object.entries(PRESETS).map(([key, p]) => [key, p.label]), settings.preset, key => {
    Object.assign(settings, { preset: key, colours: PRESETS[key].colours, detail: PRESETS[key].detail, corners: PRESETS[key].corners, specks: PRESETS[key].specks });
    syncSliders();
    run('analyse');
  });
  chipGroup('vecColours', [['auto', 'Auto'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [6, '6'], [8, '8']], settings.colours, value => {
    settings.colours = value === 'auto' ? 'auto' : Number(value);
    settings.preset = '';
    run('analyse');
  });
  chipGroup('vecBackground', [['auto', 'Auto'], [true, 'Remove'], [false, 'Keep']], settings.removeBackground, value => {
    settings.removeBackground = value === 'auto' ? 'auto' : value === true || value === 'true';
    run('analyse');
  });
  byId('vecSmooth').checked = settings.smoothEdges;
  byId('vecShapes').checked = settings.shapes;
  byId('vecShadows').checked = settings.removeShadows;
}

function syncSliders() {
  for (const [key, id, unit] of [['detail', 'vecDetail', ' px'], ['corners', 'vecCorners', '°'], ['specks', 'vecSpecks', ' px²']]) {
    byId(id).value = settings[key];
    byId(`${id}Value`).textContent = `${settings[key]}${unit}`;
  }
}

function renderColours(analysis) {
  const list = byId('vecColourList');
  if (!analysis) { list.replaceChildren(); return; }
  list.replaceChildren(...[...analysis.colours].filter(c => c.area > 0).sort((a, b) => b.area - a.area).map(colour => {
    const isBackground = colour.index === analysis.background;
    const edit = state.edits[colour.index] || {};
    const hex = edit.hex || colour.hex;
    const picker = h('input', { type: 'color', value: hex, 'aria-label': `Change ${hex}`, disabled: isBackground });
    picker.addEventListener('change', () => { state.edits[colour.index] = { ...edit, hex: picker.value.toUpperCase() }; run('trace'); });
    return h('div', { class: `vec-colour${edit.hidden || isBackground ? ' is-off' : ''}` },
      picker,
      h('span', { class: 'mono' }, hex),
      h('span', { class: 'muted small' }, isBackground ? 'background, removed' : `${Math.max(0.1, colour.area * 100).toFixed(1)}%`),
      isBackground ? h('span') : h('button', {
        type: 'button', class: 'icon-btn', 'aria-label': `${edit.hidden ? 'Show' : 'Hide'} ${hex}`,
        onclick: () => { state.edits[colour.index] = { ...edit, hidden: !edit.hidden }; run('trace'); }
      }, edit.hidden ? 'Show' : 'Hide'));
  }));
}

/* ------------------------------------------------------------------ wiring */

export function initVector({ useInStudio }) {
  onUseInStudio = useInStudio;
  const input = byId('vecInput');
  for (const id of ['vecUpload', 'vecEmptyUpload']) byId(id).addEventListener('click', () => input.click());
  input.addEventListener('change', () => guard(async () => { const file = input.files?.[0]; input.value = ''; await loadFile(file); }));

  const view = byId('vectorView');
  view.addEventListener('dragover', event => { event.preventDefault(); view.classList.add('dragging'); });
  view.addEventListener('dragleave', event => { if (event.target === view) view.classList.remove('dragging'); });
  view.addEventListener('drop', event => guard(async () => { event.preventDefault(); view.classList.remove('dragging'); await loadFile(event.dataTransfer.files?.[0]); }));
  // Paste an image straight from the clipboard while this page is open.
  document.addEventListener('paste', event => {
    if (view.hidden) return;
    const file = [...(event.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (file) guard(() => loadFile(file));
  });

  for (const [key, id, unit] of [['detail', 'vecDetail', ' px'], ['corners', 'vecCorners', '°'], ['specks', 'vecSpecks', ' px²']]) {
    byId(id).addEventListener('input', event => {
      settings[key] = Number(event.target.value);
      settings.preset = '';
      byId(`${id}Value`).textContent = `${settings[key]}${unit}`;
      run('trace');
    });
  }
  byId('vecSmooth').addEventListener('change', event => { settings.smoothEdges = event.target.checked; run('work'); });
  byId('vecShapes').addEventListener('change', event => { settings.shapes = event.target.checked; run('trace'); });
  byId('vecShadows').addEventListener('change', event => { settings.removeShadows = event.target.checked; run('analyse'); });

  for (const [id, v] of [['vecViewCompare', 'compare'], ['vecViewSvg', 'svg'], ['vecViewOriginal', 'original']]) byId(id).addEventListener('click', () => { state.view = v; render(); });
  byId('vecOutline').addEventListener('click', () => { state.outline = !state.outline; render(); });
  byId('vecZoomIn').addEventListener('click', () => { state.zoom = Math.min(4, state.zoom * 1.5); render(); });
  byId('vecZoomOut').addEventListener('click', () => { state.zoom = Math.max(0.5, state.zoom / 1.5); render(); });
  byId('vecZoomValue').addEventListener('click', () => { state.zoom = 1; render(); });

  // Drag anywhere on the comparison to move the divider.
  const box = byId('vecCompare');
  const moveSplit = event => {
    const r = box.getBoundingClientRect();
    state.split = Math.max(0, Math.min(100, (event.clientX - r.left) / r.width * 100));
    byId('vecTraced').style.clipPath = `inset(0 0 0 ${state.split}%)`;
    byId('vecHandle').style.left = `${state.split}%`;
  };
  box.addEventListener('pointerdown', event => { if (state.view !== 'compare' || state.outline) return; box.setPointerCapture(event.pointerId); moveSplit(event); box.onpointermove = moveSplit; });
  box.addEventListener('pointerup', () => { box.onpointermove = null; });

  // The SVG download is flattened to plain paths in one <svg>: Android Studio, Xcode and design tools all accept it.
  byId('vecDownload').addEventListener('click', () => guard(() => {
    downloadData(`${state.source.name}.svg`, toCleanSvg(flattenSvg(state.result.svg)), 'image/svg+xml');
    toast(`Downloaded ${state.source.name}.svg`);
  }));
  byId('vecXml').addEventListener('click', () => guard(() => {
    const flat = flattenSvg(state.result.svg);
    const name = `${state.source.name.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '') || 'logo'}.xml`;
    downloadData(name, toVectorDrawable(flat, flat.width, flat.height), 'application/xml');
    toast(`Downloaded ${name}. Put it in res/drawable/.`);
  }));
  byId('vecCopy').addEventListener('click', () => guard(async () => { await copyText(state.result.svg); toast('SVG code copied.'); }));
  byId('vecUse').addEventListener('click', () => guard(() => onUseInStudio(state.result.svg, `${state.source.name}.svg`)));

  syncSliders();
  render();
}
