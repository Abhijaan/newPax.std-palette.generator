import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { crc32 } from '../assets/js/core/crc32.js';
import { createZip } from '../assets/js/core/zip.js';
import { encodeOpaquePng } from '../assets/js/core/png.js';

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
});

test('createZip writes local headers, central directory and end record', () => {
  const zip = createZip([{ path: 'a/b.txt', data: 'hello' }, { path: 'c.bin', data: new Uint8Array([1, 2, 3]) }]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034B50);
  const end = zip.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054B50);
  assert.equal(view.getUint16(end + 10, true), 2);
  assert.ok(new TextDecoder().decode(zip).includes('hello'));
});

test('encodeOpaquePng writes an RGB PNG with no alpha channel', async () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 0]); // red, transparent blue
  const png = await encodeOpaquePng(rgba, 2, 1, async bytes => new Uint8Array(deflateSync(bytes)));
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png[25], 2, 'colour type 2 = RGB');
  const idatLength = new DataView(png.buffer).getUint32(33);
  const pixels = inflateSync(png.slice(41, 41 + idatLength));
  assert.deepEqual([...pixels], [0, 255, 0, 0, 255, 255, 255], 'transparent pixel is flattened onto white');
});
