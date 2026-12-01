import test from 'node:test';
import assert from 'node:assert/strict';
import { generate } from '../assets/js/palette-engine.js';
import { previewTokens, primaryShadeFor } from '../assets/js/palette/preview-tokens.js';
import { contrastRatio } from '../assets/js/palette/contrast.js';
import { paletteFile, xcassetsEntries, allPaletteEntries } from '../assets/js/palette/palette-files.js';

const palette = generate('#20294F', 20);
const hex = n => palette.colors.find(c => c.name === `BrandPrimary${n}`).hex;

test('light preview maps bdN straight to BrandPrimaryN', () => {
  const tokens = previewTokens(palette.colors, 'light', '#FFFFFF');
  assert.equal(tokens['--bd600'], hex(600));
  assert.equal(tokens['--banner-bg'], hex(900));
  assert.equal(tokens['--promo-end'], hex(800));
});

test('dark preview reverses the scale (bd600 = 500, bd900 = 200)', () => {
  const tokens = previewTokens(palette.colors, 'dark', '#FFFFFF');
  assert.equal(tokens['--bd600'], hex(500));
  assert.equal(tokens['--banner-bg'], hex(200));
  assert.equal(tokens['--banner-text100'], '#111111');
  assert.equal(primaryShadeFor('dark'), 500);
});

test('contrastRatio matches WCAG reference values', () => {
  assert.equal(Math.round(contrastRatio('#FFFFFF', '#000000')), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
});

test('palette files: JSON seed always equals the generated shade 600', () => {
  const file = paletteFile('json', palette, '#20294F');
  const data = JSON.parse(file.data);
  assert.equal(data.seed, data.colors.BrandPrimary600);
});

test('Xcode export is a complete asset catalog folder', () => {
  const entries = xcassetsEntries(palette);
  assert.equal(entries.length, 11);
  assert.ok(entries.some(e => e.path === 'BrandColors.xcassets/BrandPrimary600.colorset/Contents.json'));
  assert.equal(paletteFile('xcode', palette, '#20294F').filename, 'BrandColors.xcassets.zip');
});

test('Export kit palette entries cover every format', () => {
  const paths = allPaletteEntries(palette, '#20294F').map(e => e.path);
  for (const name of ['palette/colors.xml', 'palette/BrandColorPalette.kt', 'palette/BrandPrimary.swift', 'palette/brand-primary-palette.json']) assert.ok(paths.includes(name), name);
});
