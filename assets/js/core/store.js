/**
 * Shared application state.
 *
 * The palette page writes the current palette here; the Image Studio and the
 * Export kit read it. Features talk through this object, never by reading each
 * other's DOM.
 */
const listeners = new Set();

export const store = {
  /** Result of palette-engine `generate()`, or null before the first run. */
  palette: null,
  /** Seed as shown to the user, e.g. "#20294F". */
  seed: '#20294F',
  /** Text colour on primary, per theme. */
  onPrimary: { light: '#FFFFFF', dark: '#FFFFFF' }
};

/** Merge `patch` into the store and notify subscribers. */
export function update(patch) {
  Object.assign(store, patch);
  listeners.forEach(listener => listener(store));
}

/** Call `listener` on every change. Returns an unsubscribe function. */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** HEX of BrandPrimary<shade> in the current palette. */
export function shade(n) {
  return store.palette?.colors.find(color => color.name === `BrandPrimary${n}`)?.hex ?? '#000000';
}
