/**
 * Colour reduction for tracing: find the few flat colours a logo is made of.
 * Pure functions on RGBA arrays (Node-testable).
 */

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** Opaque pixels as [r,g,b] samples (at most `limit`, evenly spaced). */
export function samplePixels(pixels, alphaCut = 128, limit = 40000) {
  const total = pixels.length / 4;
  const step = Math.max(1, Math.floor(total / limit));
  const out = [];
  for (let i = 0; i < total; i += step) {
    const o = i * 4;
    if (pixels[o + 3] >= alphaCut) out.push([pixels[o], pixels[o + 1], pixels[o + 2]]);
  }
  return out;
}

/**
 * Samples from flat areas only: pixels that match their neighbours `reach`
 * pixels away. Edge blends, drop shadows and JPEG noise sit on gradients, so
 * they barely vote. Each coarse colour is capped at `perBucket` samples so a
 * big white background cannot drown out a small logo colour.
 * Falls back to `samplePixels` when too few flat pixels exist.
 */
export function flatSamples(pixels, width, height, { reach = 1, maxDiff = 20, perBucket = 2500, alphaCut = 128 } = {}) {
  const mask = flatMask(pixels, width, height, { reach, maxDiff, alphaCut });
  const flat = [];
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) flat.push(i * 4);
  if (flat.length < 200) return samplePixels(pixels, alphaCut);
  const key = o => (pixels[o] >> 4) << 8 | (pixels[o + 1] >> 4) << 4 | (pixels[o + 2] >> 4);
  const counts = new Map();
  for (const o of flat) counts.set(key(o), (counts.get(key(o)) || 0) + 1);
  const seen = new Map();
  const out = [];
  for (const o of flat) {
    const k = key(o);
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    const step = Math.max(1, Math.ceil(counts.get(k) / perBucket));
    if (n % step === 0) out.push([pixels[o], pixels[o + 1], pixels[o + 2]]);
  }
  return out;
}

/** 1 for opaque pixels that match their neighbours `reach` pixels away (inside a flat colour area). */
export function flatMask(pixels, width, height, { reach = 1, maxDiff = 20, alphaCut = 128 } = {}) {
  const r = Math.max(1, Math.round(reach));
  const mask = new Uint8Array(width * height);
  const near = (o, q) => pixels[q + 3] >= alphaCut
    && Math.abs(pixels[o] - pixels[q]) <= maxDiff && Math.abs(pixels[o + 1] - pixels[q + 1]) <= maxDiff && Math.abs(pixels[o + 2] - pixels[q + 2]) <= maxDiff;
  for (let y = r; y < height - r; y += 1) for (let x = r; x < width - r; x += 1) {
    const i = y * width + x;
    const o = i * 4;
    if (pixels[o + 3] < alphaCut) continue;
    if (near(o, o - r * 4) && near(o, o + r * 4) && near(o, o - r * width * 4) && near(o, o + r * width * 4)
      && near(o, o - r * (width + 1) * 4) && near(o, o + r * (width + 1) * 4)) mask[i] = 1;
  }
  return mask;
}

/**
 * Typical width in pixels of a hard colour edge (median over strong
 * horizontal transitions). About 2 for a clean logo; larger for a blurry,
 * upscaled or heavily compressed one. 0 when no strong edge is found.
 */
export function edgeWidth(pixels, width, height, { flatDiff = 10, strong = 80 } = {}) {
  const runs = [];
  const diff = (o, q) => Math.max(Math.abs(pixels[o] - pixels[q]), Math.abs(pixels[o + 1] - pixels[q + 1]), Math.abs(pixels[o + 2] - pixels[q + 2]));
  const flatAt = (x, y) => {
    const o = (y * width + x) * 4;
    return (x === width - 1 || diff(o, o + 4) < flatDiff) && (y === height - 1 || diff(o, o + width * 4) < flatDiff);
  };
  for (let y = 0; y < height; y += 2) {
    let x = 0;
    while (x < width) {
      if (flatAt(x, y)) { x += 1; continue; }
      const start = x;
      while (x < width && !flatAt(x, y)) x += 1;
      if (start > 0 && x < width && diff((y * width + start - 1) * 4, (y * width + x) * 4) > strong) runs.push(x - start);
      if (runs.length > 20000) break;
    }
  }
  if (runs.length < 20) return 0;
  runs.sort((a, b) => a - b);
  return runs[runs.length >> 1];
}

/**
 * k-means with deterministic farthest-point seeding.
 * @returns {{centres: number[][], error: number}} error = mean distance to the nearest centre.
 */
export function kmeans(samples, k, iterations = 12) {
  if (!samples.length) return { centres: [], error: 0 };
  // Seed 1: the most common coarse colour; next seeds: the sample farthest from existing seeds.
  const buckets = new Map();
  for (const s of samples) {
    const key = (s[0] >> 4) << 8 | (s[1] >> 4) << 4 | (s[2] >> 4);
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  const topKey = [...buckets.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const centres = [samples.find(s => ((s[0] >> 4) << 8 | (s[1] >> 4) << 4 | (s[2] >> 4)) === topKey).slice()];
  const nearest = samples.map(s => dist2(s, centres[0]));
  while (centres.length < k) {
    let best = -1;
    let bestD = 0;
    for (let i = 0; i < samples.length; i += 1) if (nearest[i] > bestD) { bestD = nearest[i]; best = i; }
    if (best < 0 || bestD < 1) break;
    centres.push(samples[best].slice());
    for (let i = 0; i < samples.length; i += 1) nearest[i] = Math.min(nearest[i], dist2(samples[i], centres[centres.length - 1]));
  }

  const assign = new Int32Array(samples.length);
  for (let it = 0; it < iterations; it += 1) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < samples.length; i += 1) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centres.length; c += 1) { const d = dist2(samples[i], centres[c]); if (d < bd) { bd = d; bi = c; } }
      assign[i] = bi;
      const sum = sums[bi];
      sum[0] += samples[i][0]; sum[1] += samples[i][1]; sum[2] += samples[i][2]; sum[3] += 1;
    }
    centres.forEach((c, i) => { const s = sums[i]; if (s[3]) { c[0] = s[0] / s[3]; c[1] = s[1] / s[3]; c[2] = s[2] / s[3]; } });
  }
  let error = 0;
  const clusterSum = centres.map(() => 0);
  const clusterCount = centres.map(() => 0);
  for (let i = 0; i < samples.length; i += 1) {
    const d = Math.sqrt(dist2(samples[i], centres[assign[i]]));
    error += d;
    clusterSum[assign[i]] += d;
    clusterCount[assign[i]] += 1;
  }
  // Worst mean error of any cluster that holds a real share of the samples.
  let worst = 0;
  centres.forEach((_, c) => { if (clusterCount[c] >= samples.length * 0.004) worst = Math.max(worst, clusterSum[c] / clusterCount[c]); });
  return { centres: centres.map(c => c.map(Math.round)), error: error / samples.length, worst };
}

/**
 * Pick the palette. `count` = 'auto' or a number. Auto stops at the first
 * k whose average error is small (flat logo colours), then merges near-duplicates.
 */
export function choosePalette(samples, count = 'auto', maxAuto = 8) {
  if (!samples.length) return [];
  if (count !== 'auto') return mergeClose(kmeans(samples, Number(count)).centres);
  // Keep adding colours while some cluster still mixes clearly different colours.
  let result = kmeans(samples, 1);
  for (let k = 2; k <= maxAuto && (result.error > 7 || result.worst > 14); k += 1) {
    const next = kmeans(samples, k);
    if (result.error - next.error < 1.2 && result.worst - next.worst < 4) break; // more colours stopped helping
    result = next;
  }
  return mergeClose(result.centres);
}

/**
 * Anti-aliased edges create in-between colours (grey around black text on
 * white). A small colour that sits on the line between two other colours may
 * be such a blend. vectorize.js also checks it is only a thin band before
 * dropping it, so a real grey (like a tagline) is kept.
 */
export function dropEdgeBlends(centres, samples, maxShare = 0.2, maxDistance = 20) {
  const blends = blendCandidates(centres, samples, maxShare, maxDistance);
  return centres.filter((_, i) => !blends.includes(i));
}

/** Indices of small colours that sit between two bigger colours (possible anti-aliasing blends). */
export function blendCandidates(centres, samples, maxShare = 0.2, maxDistance = 20) {
  if (centres.length < 3) return [];
  const counts = new Array(centres.length).fill(0);
  for (const s of samples) {
    let best = 0;
    let bd = Infinity;
    centres.forEach((c, i) => { const d = dist2(s, c); if (d < bd) { bd = d; best = i; } });
    counts[best] += 1;
  }
  const isBlend = i => {
    if (counts[i] / samples.length > maxShare) return false;
    const c = centres[i];
    for (let a = 0; a < centres.length; a += 1) for (let b = a + 1; b < centres.length; b += 1) {
      if (a === i || b === i || counts[a] < counts[i] || counts[b] < counts[i]) continue;
      const A = centres[a];
      const B = centres[b];
      const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
      if (!len2) continue;
      const t = ((c[0] - A[0]) * ab[0] + (c[1] - A[1]) * ab[1] + (c[2] - A[2]) * ab[2]) / len2;
      if (t < 0.15 || t > 0.85) continue;
      const p = [A[0] + t * ab[0], A[1] + t * ab[1], A[2] + t * ab[2]];
      if (Math.sqrt(dist2(c, p)) < maxDistance) return true;
    }
    return false;
  };
  return centres.map((_, i) => i).filter(isBlend);
}

/** Merge centres that are visually the same colour. */
export function mergeClose(centres, limit = 22) {
  const out = [];
  for (const c of centres) if (!out.some(o => Math.sqrt(dist2(o, c)) < limit)) out.push(c);
  return out;
}

/** Label every pixel with its nearest palette index, or -1 when transparent. */
export function labelPixels(pixels, palette, alphaCut = 128) {
  const total = pixels.length / 4;
  const labels = new Int16Array(total);
  const cache = new Map();
  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    if (pixels[o + 3] < alphaCut || !palette.length) { labels[i] = -1; continue; }
    const key = pixels[o] << 16 | pixels[o + 1] << 8 | pixels[o + 2];
    let label = cache.get(key);
    if (label === undefined) {
      let bd = Infinity;
      const px = [pixels[o], pixels[o + 1], pixels[o + 2]];
      palette.forEach((c, idx) => { const d = dist2(px, c); if (d < bd) { bd = d; label = idx; } });
      cache.set(key, label);
    }
    labels[i] = label;
  }
  return labels;
}

/** Index of the colour covering most of the image border, if it covers over half of it; else -1. */
export function borderColour(labels, width, height) {
  const counts = new Map();
  let total = 0;
  const add = i => { const l = labels[i]; total += 1; if (l >= 0) counts.set(l, (counts.get(l) || 0) + 1); };
  for (let x = 0; x < width; x += 1) { add(x); add((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { add(y * width); add(y * width + width - 1); }
  let best = -1;
  let bestCount = 0;
  for (const [label, count] of counts) if (count > bestCount) { best = label; bestCount = count; }
  return bestCount > total * 0.5 ? best : -1;
}

export const toHex = c => `#${c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
