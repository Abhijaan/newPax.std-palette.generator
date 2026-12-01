import test from 'node:test';
import assert from 'node:assert/strict';
import { toAbsoluteCubic, parseTransform, transformCommands, serialize, shapeToPath, multiply } from '../assets/js/vector/pathdata.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('relative commands, H/V and Z become absolute M/L/Z', () => {
  const cmds = toAbsoluteCubic('m10 10 h20 v10 l-20 0 z');
  assert.deepEqual(cmds, [['M', 10, 10], ['L', 30, 10], ['L', 30, 20], ['L', 10, 20], ['Z']]);
});

test('quadratic and smooth curves become cubics through the same end points', () => {
  const cmds = toAbsoluteCubic('M0 0Q10 10 20 0T40 0');
  assert.equal(cmds.filter(c => c[0] === 'C').length, 2);
  assert.deepEqual(cmds[2].slice(5), [40, 0]);
});

test('a full circle made of arcs stays on the circle', () => {
  const cmds = toAbsoluteCubic(shapeToPath('circle', { cx: 50, cy: 50, r: 40 }));
  const curves = cmds.filter(c => c[0] === 'C');
  assert.ok(curves.length >= 4);
  for (const c of curves) near(Math.hypot(c[5] - 50, c[6] - 50), 40, 1e-6);
});

test('rounded rect converts to a closed path with arcs', () => {
  const d = shapeToPath('rect', { x: 0, y: 0, width: 100, height: 40, rx: 10 });
  assert.match(d, /A10 10/);
  assert.equal(toAbsoluteCubic(d).at(-1)[0], 'Z');
});

test('transforms: translate, scale and rotate compose in SVG order', () => {
  const m = parseTransform('translate(10 20) scale(2)');
  assert.deepEqual(m, [2, 0, 0, 2, 10, 20]);
  const r = parseTransform('rotate(90)');
  near(r[0], 0); near(r[1], 1);
  const moved = transformCommands([['M', 1, 1]], multiply(m, [1, 0, 0, 1, 0, 0]));
  assert.deepEqual(moved, [['M', 12, 22]]);
  assert.equal(serialize([['M', 1.23456, 2], ['Z']]), 'M1.23 2Z');
});
