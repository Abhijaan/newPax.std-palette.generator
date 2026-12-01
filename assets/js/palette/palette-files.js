/**
 * Turn a palette into downloadable files, one entry per export format.
 * Uses the existing serializers in palette-exporters.js unchanged.
 * Pure: returns `{ filename, data, type }` or ZIP entries, never downloads.
 */
import { assetContents, kotlinExport, paletteObject, swiftExport, xmlExport } from '../palette-exporters.js';
import { createZip } from '../core/zip.js';

/** Export formats shown as chips, in display order. */
export const PALETTE_FORMATS = [
  { id: 'xml', label: 'Android XML', help: 'One colors.xml resource file.' },
  { id: 'kotlin', label: 'Compose (.kt)', help: 'One Kotlin file using your BrandColorPalette class.' },
  { id: 'xcode', label: 'Xcode colours', help: 'A ready BrandColors.xcassets folder (zipped). Drag it into Xcode.' },
  { id: 'swift', label: 'SwiftUI', help: 'One .swift file with Color declarations.' },
  { id: 'json', label: 'JSON', help: 'One .json file with the seed and all ten shades.' }
];

/** ZIP entries for an Xcode asset catalog with one colour set per shade. */
export function xcassetsEntries(palette, folder = 'BrandColors.xcassets') {
  const info = `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`;
  return [
    { path: `${folder}/Contents.json`, data: info },
    ...palette.colors.map(color => ({ path: `${folder}/${color.name}.colorset/Contents.json`, data: assetContents(color.hex) }))
  ];
}

/**
 * Build the file for one format.
 * @param {string} format One of PALETTE_FORMATS ids.
 * @param {object} palette Result of generate().
 * @param {string} seed The seed the palette was generated from.
 */
export function paletteFile(format, palette, seed) {
  switch (format) {
    case 'json': return { filename: 'brand-primary-palette.json', data: `${JSON.stringify(paletteObject(palette, seed), null, 2)}\n`, type: 'application/json' };
    case 'xml': return { filename: 'colors.xml', data: xmlExport(palette), type: 'application/xml' };
    case 'kotlin': return { filename: 'BrandColorPalette.kt', data: kotlinExport(palette), type: 'text/plain' };
    case 'swift': return { filename: 'BrandPrimary.swift', data: swiftExport(palette), type: 'text/plain' };
    case 'xcode': return { filename: 'BrandColors.xcassets.zip', data: createZip(xcassetsEntries(palette)), type: 'application/zip' };
    default: throw new Error(`Unknown export format: ${format}`);
  }
}

/** Every palette file as ZIP entries under `folder`, for the Export kit. */
export function allPaletteEntries(palette, seed, folder = 'palette') {
  return [
    ...['json', 'xml', 'kotlin', 'swift'].map(format => {
      const file = paletteFile(format, palette, seed);
      return { path: `${folder}/${file.filename}`, data: file.data };
    }),
    ...xcassetsEntries(palette, `${folder}/BrandColors.xcassets`)
  ];
}
