/**
 * WCAG 2.x contrast ratio between two HEX colours. Pure function.
 */

function luminance(hex) {
  const channel = offset => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Contrast ratio, from 1 (none) to 21 (black on white). */
export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** True when white text reads better than near-black text on `hex`. */
export const prefersLightText = hex => contrastRatio('#FFFFFF', hex) >= contrastRatio('#1C1C1E', hex);

/** Minimum ratio for normal body text (WCAG AA). */
export const AA_TEXT = 4.5;
