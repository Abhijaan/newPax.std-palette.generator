/**
 * Palette page controller: brand colour input, shades, text-on-primary check,
 * export chips and the Home preview.
 *
 * Colour maths lives in palette-engine.js (unchanged); file contents come from
 * palette-files.js. This file only handles the page.
 */
import { generate, normalizeHex } from '../palette-engine.js';
import { byId, guard, h, toast } from '../core/dom.js';
import { copyPng, copyText, downloadBlob, downloadData } from '../core/files.js';
import { elementToPng } from '../core/snapshot.js';
import { store, update, subscribe } from '../core/store.js';
import { eyedropperButton } from '../core/eyedropper.js';
import { previewTokens, primaryShadeFor } from './preview-tokens.js';
import { AA_TEXT, contrastRatio, prefersLightText } from './contrast.js';
import { PALETTE_FORMATS, paletteFile } from './palette-files.js';

/** Internal low-saturation threshold, unchanged from the original tool. */
const LOW_SATURATION_THRESHOLD = 20;
const DEFAULT_SEED = '#20294F';

const ui = { mode: 'light', format: 'xml' };

/** Generate from a valid HEX and refresh everything that depends on the palette. */
function applySeed(seed) {
  const palette = generate(seed, LOW_SATURATION_THRESHOLD);
  update({ palette, seed });
  byId('seedHex').value = seed;
  byId('seedPicker').value = seed;
  byId('seedHex').removeAttribute('aria-invalid');
  byId('fallbackNote').hidden = palette.mode !== 'fallback';
  renderSwatches();
  renderOnPrimary();
  renderPreview();
}

function renderSwatches() {
  const primary = primaryShadeFor(ui.mode);
  byId('swatches').replaceChildren(...store.palette.colors.map(({ name, hex }) => {
    const shade = Number(name.replace('BrandPrimary', ''));
    const isSeed = shade === 600;
    const isPrimary = shade === primary;
    const tag = [isSeed ? 'BRAND' : '', isPrimary ? 'PRIMARY' : ''].filter(Boolean).join(' · ');
    return h('button', {
      type: 'button',
      class: `swatch${isPrimary ? ' is-primary' : ''}${prefersLightText(hex) ? ' on-dark' : ''}`,
      style: `background:${hex}`,
      'aria-label': `Copy Primary ${shade}, ${hex}${tag ? `, ${tag.toLowerCase()}` : ''}`,
      onclick: () => guard(async () => { await copyText(hex); toast(`Copied ${hex}`); })
    },
    h('span', { class: 'swatch-tag' }, tag),
    h('span', { class: 'swatch-text' }, h('strong', {}, String(shade)), h('span', { class: 'swatch-hex' }, hex)));
  }));
}

/** Contrast of the text-on-primary colours against the primary shade of each mode. */
function renderOnPrimary() {
  const shadeHex = n => store.palette.colors.find(c => c.name === `BrandPrimary${n}`).hex;
  for (const mode of ['light', 'dark']) {
    const text = store.onPrimary[mode];
    const background = shadeHex(primaryShadeFor(mode));
    const ratio = contrastRatio(text, background);
    const sample = byId(`${mode}Sample`);
    sample.style.background = background;
    sample.style.color = text;
    const badge = byId(`${mode}Badge`);
    badge.textContent = `${ratio.toFixed(1)}:1 ${ratio >= AA_TEXT ? 'Pass' : 'Low'}`;
    badge.dataset.pass = String(ratio >= AA_TEXT);
    byId(`${mode}Against`).textContent = `on ${background}`;
  }
}

function renderPreview() {
  const phone = byId('phonePreview');
  phone.dataset.mode = ui.mode;
  for (const [property, value] of Object.entries(previewTokens(store.palette.colors, ui.mode, store.onPrimary[ui.mode]))) {
    phone.style.setProperty(property, value);
  }
  for (const mode of ['light', 'dark']) {
    const button = byId(mode === 'light' ? 'modeLight' : 'modeDark');
    button.classList.toggle('active', ui.mode === mode);
    button.setAttribute('aria-pressed', String(ui.mode === mode));
  }
}

function renderFormats() {
  byId('formatChips').replaceChildren(...PALETTE_FORMATS.map(format => h('button', {
    type: 'button', class: `chip${format.id === ui.format ? ' active' : ''}`, 'aria-pressed': String(format.id === ui.format),
    onclick: () => { ui.format = format.id; renderFormats(); }
  }, format.label)));
  const current = PALETTE_FORMATS.find(f => f.id === ui.format);
  byId('formatHelp').textContent = current.help;
  byId('paletteDownload').textContent = `Download ${current.label}`;
}

/** Keep a colour picker and HEX field in sync; `onValid` gets each complete HEX. */
function bindColourPair(pickerId, hexId, onValid) {
  const picker = byId(pickerId);
  const field = byId(hexId);
  picker.addEventListener('input', () => { field.value = picker.value.toUpperCase(); field.removeAttribute('aria-invalid'); onValid(field.value); });
  field.addEventListener('input', () => {
    try {
      const hex = normalizeHex(field.value);
      picker.value = hex;
      field.removeAttribute('aria-invalid');
      onValid(hex);
    } catch { /* still typing */ }
  });
  field.addEventListener('change', () => {
    try { field.value = normalizeHex(field.value); } catch {
      field.setAttribute('aria-invalid', 'true');
      toast('Enter a six-digit HEX colour, like #20294F.', 'error');
    }
  });
}

/** Swatches of the logo's own colours (set when a logo is loaded in Image Studio), or a way to load one. */
function renderLogoColours() {
  const host = byId('logoColours');
  const colours = store.logoColours || [];
  host.replaceChildren(
    h('span', { class: 'muted small' }, colours.length ? 'From the logo' : 'Pick the brand colour straight from the client logo'),
    ...colours.map(hex => h('button', { type: 'button', class: `logo-swatch${hex === store.seed ? ' active' : ''}`, style: `background:${hex}`, title: hex, 'aria-label': `Use ${hex} from the logo`, onclick: () => applySeed(hex) })),
    h('button', { type: 'button', class: 'link-btn', onclick: () => byId('logoInput').click() }, colours.length ? 'Change logo' : 'Upload logo'));
}

export function initPalette() {
  bindColourPair('seedPicker', 'seedHex', applySeed);
  const dropper = eyedropperButton(hex => applySeed(hex), 'Pick the brand colour from anywhere on screen');
  if (dropper) byId('seedDropper').replaceWith(dropper);
  renderLogoColours();
  subscribe(renderLogoColours);
  byId('resetBtn').addEventListener('click', () => applySeed(DEFAULT_SEED));
  byId('copyAllBtn').addEventListener('click', () => guard(async () => {
    await copyText(store.palette.colors.map(c => `Primary ${c.name.replace('BrandPrimary', '')}: ${c.hex}`).join('\n'));
    toast('Copied all 10 shades');
  }));

  for (const mode of ['light', 'dark']) {
    bindColourPair(`${mode}Picker`, `${mode}Hex`, hex => {
      update({ onPrimary: { ...store.onPrimary, [mode]: hex } });
      renderOnPrimary();
      renderPreview();
    });
  }

  byId('modeLight').addEventListener('click', () => { ui.mode = 'light'; renderSwatches(); renderPreview(); });
  byId('modeDark').addEventListener('click', () => { ui.mode = 'dark'; renderSwatches(); renderPreview(); });

  byId('paletteDownload').addEventListener('click', () => guard(() => {
    const file = paletteFile(ui.format, store.palette, store.seed);
    downloadData(file.filename, file.data, file.type);
    toast(`Downloaded ${file.filename}`);
  }));

  const previewName = () => `home-preview-${ui.mode}.png`;
  // Copy starts inside the click with the PNG as a promise, which Safari requires.
  byId('homeCopy').addEventListener('click', () => {
    copyPng(elementToPng(byId('phonePreview'), 2)).then(() => toast('Preview copied. Paste it anywhere.'), error => toast(error.message, 'error'));
  });
  byId('homeDownload').addEventListener('click', () => guard(async () => {
    downloadBlob(previewName(), await elementToPng(byId('phonePreview'), 2));
    toast(`Downloaded ${previewName()}`);
  }));

  renderFormats();
  applySeed(DEFAULT_SEED);
}
