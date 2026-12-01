/**
 * Map a generated palette to the Home preview's CSS variables.
 *
 * Mirrors the app's Kotlin ExtraBrandColors mapping exactly:
 * - Light mode: bdN = BrandPrimaryN.
 * - Dark mode: the scale is reversed, bd100 = 1000 … bd1000 = 100.
 * Colours are never tinted or transformed. Pure function, no DOM.
 */

const LIGHT_NEUTRALS = {
  '--mock-surface': '#FFFFFF',
  '--mock-text': '#242424',
  '--mock-muted': '#777777',
  '--map-bg': '#F2F3F3',
  '--banner-text100': '#FFFFFF',
  '--banner-text200': '#E6E6E6'
};

const DARK_NEUTRALS = {
  '--mock-surface': '#202020',
  '--mock-text': '#F4F4F4',
  '--mock-muted': '#BBBBBB',
  '--map-bg': '#383B43',
  '--banner-text100': '#111111',
  '--banner-text200': '#333333'
};

/**
 * @param {Array<{name: string, hex: string}>} colors Palette colours from `generate()`.
 * @param {'light'|'dark'} mode
 * @param {string} onPrimary Text colour on the primary colour for this mode.
 * @returns {Record<string, string>} CSS custom properties.
 */
export function previewTokens(colors, mode, onPrimary) {
  const base = Object.fromEntries(colors.map(({ name, hex }) => [Number(name.replace('BrandPrimary', '')), hex]));
  const dark = mode === 'dark';
  const bd = n => (dark ? base[1100 - n] : base[n]);

  return {
    ...(dark ? DARK_NEUTRALS : LIGHT_NEUTRALS),
    '--bd600': bd(600),
    '--bd300': bd(300),
    '--banner-bg': bd(900),
    '--promo-end': base[800],
    '--on-primary': onPrimary
  };
}

/** Which shade the app treats as primary in each mode. */
export const primaryShadeFor = mode => (mode === 'dark' ? 500 : 600);
