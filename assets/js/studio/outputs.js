/**
 * Output definitions: one entry per asset in the left rail.
 *
 * Each output says how big its design canvas is, which controls it shows, and
 * how it renders. Fixed sizes come from the platform guidelines and must not
 * change when the export resolution changes.
 */
import { placeArtwork } from './geometry.js';

/** Android splash icon spec (dp). */
export const SPLASH = { plain: 288, withBackground: 240, safePlain: 192, safeWithBackground: 160 };
/** Android notification (status bar) icon size in dp, and its PNG densities. */
export const NOTIFICATION_DP = 24;
export const NOTIFICATION_DENSITIES = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];
/** Brand icon design canvas (px). */
export const BRAND_SIZE = 200;
/** iOS Dynamic Island asset height (px). */
export const ISLAND_HEIGHT = 18;
/** Apple's app icon corner radius as a fraction of the side, for preview masks only. */
export const IOS_CORNER = 0.2237;

export const OUTPUTS = [
  {
    id: 'splash', platform: 'android', label: 'Splash icon',
    meta: s => `${s.background ? 240 : 288} dp · ${s.format.toUpperCase()}`,
    defaults: { background: false, backgroundColor: '#FFFFFF', bgArea: 'full', radius: 0, padding: 0, scale: 1, offsetX: 0, offsetY: 0, format: 'xml', resolution: 1, customSize: 576 },
    // xml = Android Vector Drawable, svg = flattened Android-safe SVG.
    formats: ['xml', 'svg', 'png'],
    canvas: s => { const side = s.background ? SPLASH.withBackground : SPLASH.plain; return { w: side, h: side }; },
    sizeLabel: s => s.background ? '240 × 240 dp · with icon background' : '288 × 288 dp · no icon background',
    contextLabel: 'Splash screen',
    layers: true,
    roundCorners: true
  },
  {
    id: 'brand', platform: 'android', label: 'Brand icon + Welcome',
    meta: () => '200 px PNG · welcome screen',
    defaults: { background: false, backgroundColor: '#FFFFFF', radius: 0, padding: 0.12, scale: 1, offsetX: 0, offsetY: 0, format: 'png', resolution: 1, customSize: 400, tolerance: 24, erase: [], welcomeBackground: '#F36D21', ownSource: null },
    formats: ['png'],
    canvas: () => ({ w: BRAND_SIZE, h: BRAND_SIZE }),
    sizeLabel: () => '200 × 200 px design canvas',
    contextLabel: 'Welcome screen',
    raster: true,
    roundCorners: true
  },
  {
    id: 'notification', platform: 'android', label: 'Notification icon',
    meta: s => `${s.monoColor === '#000000' ? 'Black' : 'White'} · 24 dp · ${{ xml: 'Vector XML', svg: 'SVG', png: 'PNG set' }[s.format]}`,
    defaults: { background: false, backgroundColor: '#FFFFFF', padding: 0.08, scale: 1, offsetX: 0, offsetY: 0, monoColor: '#FFFFFF', threshold: 60, invert: false, roles: {}, erase: [], tolerance: 24, resourceName: 'ic_stat_notification', format: 'xml', fitVisible: true, visibleBox: null },
    formats: ['xml', 'png', 'svg'],
    canvas: () => ({ w: NOTIFICATION_DP, h: NOTIFICATION_DP }),
    sizeLabel: () => '24 × 24 dp · one colour on transparent',
    contextLabel: 'Status bar',
    layers: true,
    mono: true
  },
  {
    id: 'appicon', platform: 'ios', label: 'App icon',
    meta: () => '1024 px · no alpha',
    defaults: { background: true, backgroundColor: '#FFFFFF', padding: 0.12, scale: 1, offsetX: 0, offsetY: 0, format: 'png' },
    formats: ['png'],
    canvas: () => ({ w: 1024, h: 1024 }),
    sizeLabel: () => '1024 × 1024 px · opaque PNG for the App Store',
    contextLabel: 'Home screen',
    layers: true,
    forceBackground: true
  },
  {
    id: 'sizes', platform: 'ios', label: 'Icon sizes',
    meta: s => s.sizes.join(', '),
    defaults: { background: false, backgroundColor: '#FFFFFF', padding: 0, scale: 1, offsetX: 0, offsetY: 0, format: 'png', sizes: [90, 1024] },
    formats: ['svg', 'png'],
    canvas: () => ({ w: 1024, h: 1024 }),
    sizeLabel: s => `Square · exports ${s.sizes.map(n => `${n} px`).join(', ')}`,
    layers: true
  },
  {
    id: 'island', platform: 'ios', label: 'Dynamic Island',
    meta: s => `${s.width} × 18 px`,
    defaults: { background: false, backgroundColor: '#000000', padding: 0.04, scale: 1, offsetX: 0, offsetY: 0, format: 'svg', width: 120, resolution: 1, customSize: 360 },
    formats: ['svg', 'png'],
    canvas: s => ({ w: s.width, h: ISLAND_HEIGHT }),
    sizeLabel: s => `${s.width} × 18 px · fixed height`,
    layers: true
  }
];

export const outputById = id => OUTPUTS.find(output => output.id === id);

/** Fresh settings for every output. */
export function defaultSettings() {
  return Object.fromEntries(OUTPUTS.map(output => [output.id, structuredClone(output.defaults)]));
}

/** Artwork rectangle for an output, in its canvas units (or scaled to `outWidth`). */
export function artworkRect(output, settings, artSize, outWidth) {
  const { w, h } = output.canvas(settings);
  const k = outWidth ? outWidth / w : 1;
  const place = (srcW, srcH) => placeArtwork({
    srcW, srcH, boxW: w * k, boxH: h * k,
    padding: settings.padding, scale: settings.scale, offsetX: settings.offsetX, offsetY: settings.offsetY
  });
  // Notification icon: fit the part that stays visible after cut-outs, not the whole logo.
  const visible = output.mono && settings.fitVisible && settings.visibleBox;
  if (!visible) return place(artSize.w, artSize.h);
  const r = place(visible.w, visible.h);
  const s = r.w / visible.w;
  return { x: r.x - visible.x * s, y: r.y - visible.y * s, w: artSize.w * s, h: artSize.h * s };
}

/** Pixel width of a PNG export, from the resolution chips (1× to 4× or custom). */
export function pngWidth(output, settings) {
  const { w } = output.canvas(settings);
  if (settings.resolution === 'custom') return Math.max(1, Math.min(4096, Math.round(settings.customSize || w)));
  return Math.round(w * (settings.resolution || 1));
}

/** Background colour to draw, or null for transparent. */
/** Splash: true when the icon background is drawn only inside the safe zone. */
export const safeZoneBackground = (output, settings) => output.id === 'splash' && Boolean(settings.background) && settings.bgArea === 'safe';

export const backgroundOf = (output, settings) => (!output.mono && (output.forceBackground || settings.background) ? settings.backgroundColor : null);

/** Outputs edited as pixels: the Brand icon always, the notification icon when the logo is a PNG. */
export const isRasterMode = (output, art) => Boolean(output.raster || (output.mono && art?.kind === 'png'));
