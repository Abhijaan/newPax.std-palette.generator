/**
 * Application entry point: page tabs, the client chip and the Export kit.
 * Each page initialises itself; they share data only through core/store.js.
 */
import { byId, guard, toast } from './core/dom.js';
import { downloadData } from './core/files.js';
import { createZip } from './core/zip.js';
import { store, subscribe } from './core/store.js';
import { initPalette } from './palette/palette-page.js';
import { allPaletteEntries } from './palette/palette-files.js';
import { initStudio, showStudio, studioKitEntries, useLogoSvg } from './studio/studio-page.js';
import { initVector } from './vector/vector-page.js';

const PAGES = [['palette', 'paletteView', 'tabPalette'], ['studio', 'studioView', 'tabStudio'], ['vector', 'vectorView', 'tabVector']];

function showPage(page) {
  for (const [name, view, tab] of PAGES) {
    const active = name === page;
    byId(view).hidden = !active;
    byId(tab).classList.toggle('active', active);
    byId(tab).setAttribute('aria-selected', String(active));
  }
  if (page === 'studio') showStudio();
}

const slug = text => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';

async function exportKit() {
  const button = byId('exportKit');
  button.disabled = true;
  button.textContent = 'Building kit…';
  try {
    const studio = await studioKitEntries();
    const entries = [...allPaletteEntries(store.palette, store.seed), ...studio];
    const name = `${slug(byId('clientName').value)}-app-kit.zip`;
    downloadData(name, createZip(entries), 'application/zip');
    toast(studio.length ? `Downloaded ${name}` : `Downloaded ${name} (colours only: add a logo in Image Studio for icons)`);
  } finally {
    button.disabled = false;
    button.textContent = 'Export kit (.zip)';
  }
}

byId('tabPalette').addEventListener('click', () => showPage('palette'));
byId('tabStudio').addEventListener('click', () => showPage('studio'));
byId('tabVector').addEventListener('click', () => showPage('vector'));
byId('exportKit').addEventListener('click', () => guard(exportKit));
subscribe(() => { byId('clientDot').style.background = store.seed; });

initPalette();
initStudio();
initVector({
  useInStudio(svg, name) {
    useLogoSvg(svg, name);
    showPage('studio');
  }
});
showPage('palette');
