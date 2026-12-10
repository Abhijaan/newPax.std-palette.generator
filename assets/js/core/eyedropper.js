/**
 * Screen colour picker (eyedropper). Uses the browser's EyeDropper API
 * (Chrome and Edge), which can pick any pixel on screen, including a logo
 * open in another window. Returns null where the browser has no support,
 * so the button simply does not appear.
 */
import { h, toast } from './dom.js';

export const hasEyedropper = () => typeof window !== 'undefined' && 'EyeDropper' in window;

/** Open the eyedropper; resolves to "#RRGGBB" or null if cancelled. */
export async function pickScreenColour() {
  try {
    const { sRGBHex } = await new window.EyeDropper().open();
    return sRGBHex.toUpperCase();
  } catch {
    return null; // Escape pressed
  }
}

const ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20.7 5.6 18.4 3.3a1 1 0 0 0-1.4 0l-3.1 3.1-1.4-1.4-1.4 1.4 1.4 1.4-8.3 8.3A2 2 0 0 0 3.6 17v2.4c0 .6.4 1 1 1H7a2 2 0 0 0 1.4-.6l8.3-8.3 1.4 1.4 1.4-1.4-1.4-1.4 3.1-3.1a1 1 0 0 0 0-1.4ZM7 18.4H5.6V17l8.3-8.3 1.4 1.4L7 18.4Z"/></svg>';

/** An eyedropper button that calls `onPick(hex)`; null when unsupported. */
export function eyedropperButton(onPick, label = 'Pick a colour from the screen') {
  if (!hasEyedropper()) return null;
  const button = h('button', { type: 'button', class: 'icon-btn eyedropper-btn', title: label, 'aria-label': label });
  button.innerHTML = ICON;
  button.addEventListener('click', async () => {
    const hex = await pickScreenColour();
    if (!hex) return;
    onPick(hex);
    toast(`Picked ${hex}`);
  });
  return button;
}
