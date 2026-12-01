/**
 * Tidy-up pass (pure, Node-testable).
 *
 * Logos are built on rules that blur and pixels hide: edges are exactly
 * horizontal or vertical, letters share tops and baselines, stems line up.
 * This pass:
 *   1. makes near-horizontal / near-vertical straight edges exact, and
 *   2. snaps edges that are almost at the same height (or x position) across
 *      the whole image to one shared value.
 * It moves only straight edges and rectangle sides; curves follow their
 * endpoints so they keep their shape.
 */

/**
 * @param {Array<{start: number[], segments: object[]}>} loops Fitted loops from fit.js (points are shared arrays).
 * @param {Array<object>} rects Rectangle shapes ({x, y, w, h}) to align as well.
 * @param {object} options
 * @param {number} options.snap Edges closer than this (working px) share one value.
 * @param {number} options.minLength Ignore straight edges shorter than this.
 * @param {number} [options.angle=4] Degrees from horizontal/vertical that still count as level.
 * @returns {{snapped: number}} How many edges were straightened or aligned.
 */
export function regularize(loops, rects, { snap, minLength, angle = 4 }) {
  const slope = Math.tan(angle * Math.PI / 180);
  const members = { x: [], y: [] };

  for (const loop of loops) {
    const points = [loop.start, ...loop.segments.map(s => s.to)];
    const n = loop.segments.length;
    // Move point j's coordinate `axis` to `value`, dragging neighbouring curve handles along.
    const move = (j, axis, value) => {
      const k = axis === 'x' ? 0 : 1;
      const point = points[j % n];
      const delta = value - point[k];
      if (!delta) return;
      point[k] = value;
      const after = loop.segments[j % n];
      const before = loop.segments[(j - 1 + n) % n];
      if (after.type === 'C') after.c1[k] += delta;
      if (before.type === 'C') before.c2[k] += delta;
    };
    loop.segments.forEach((segment, j) => {
      if (segment.type !== 'L') return;
      const a = points[j];
      const b = points[j + 1];
      const dx = Math.abs(b[0] - a[0]);
      const dy = Math.abs(b[1] - a[1]);
      if (Math.hypot(dx, dy) < minLength) return;
      if (dy <= dx * slope) members.y.push({ value: (a[1] + b[1]) / 2, weight: dx, apply: v => { move(j, 'y', v); move(j + 1, 'y', v); } });
      else if (dx <= dy * slope) members.x.push({ value: (a[0] + b[0]) / 2, weight: dy, apply: v => { move(j, 'x', v); move(j + 1, 'x', v); } });
    });
  }

  for (const r of rects) {
    if (r.w < minLength && r.h < minLength) continue;
    members.y.push({ value: r.y, weight: r.w, apply: v => { r.h += r.y - v; r.y = v; } });
    members.y.push({ value: r.y + r.h, weight: r.w, apply: v => { r.h = v - r.y; } });
    members.x.push({ value: r.x, weight: r.h, apply: v => { r.w += r.x - v; r.x = v; } });
    members.x.push({ value: r.x + r.w, weight: r.h, apply: v => { r.w = v - r.x; } });
  }

  let snapped = 0;
  for (const axis of ['x', 'y']) {
    for (const cluster of clusters(members[axis], snap)) {
      const total = cluster.reduce((sum, m) => sum + m.weight, 0) || 1;
      const value = cluster.reduce((sum, m) => sum + m.value * m.weight, 0) / total;
      for (const m of cluster) m.apply(value);
      snapped += cluster.length;
    }
  }
  return { snapped };
}

/** Group values that lie within `gap` of their neighbour (sorted single-link clustering). */
export function clusters(members, gap) {
  const sorted = [...members].sort((a, b) => a.value - b.value);
  const groups = [];
  let current = [];
  for (const m of sorted) {
    // New group when the gap to the previous value is too big, or the group would get wider than 2 × gap.
    if (current.length && (m.value - current[current.length - 1].value > gap || m.value - current[0].value > gap * 2)) { groups.push(current); current = []; }
    current.push(m);
  }
  if (current.length) groups.push(current);
  return groups;
}
