/**
 * CRC-32 (IEEE 802.3), used by both the ZIP writer and the PNG encoder.
 * Pure function, no DOM.
 */
const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Return the CRC-32 of a byte array, optionally continuing from a previous CRC. */
export function crc32(bytes, previous = 0) {
  let crc = (previous ^ 0xFFFFFFFF) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) crc = TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
