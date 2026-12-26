// ---------------------------------------------------------------
// Tiny offline ZIP writer (STORE method — no compression needed for
// text STLs) so "download all as STL" doesn't pull in a third-party
// library and stays fully client-side.
// ---------------------------------------------------------------
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++){
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
// running CRC-32: start from 0 and feed the result back in for each chunk
function crc32(bytes, crc){
  crc = ~crc;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// files: [{ name, data }], where data is a string or a generator yielding
// strings/Uint8Arrays. Generators are consumed one chunk at a time and handed
// straight to a Blob, so a large export never sits in memory as a whole.
function makeZip(files){
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear()-1980) << 9) | ((now.getMonth()+1) << 5) | now.getDate();
  const localParts = [];
  const centralParts = [];
  const records = [];
  let offset = 0;

  for (const f of files){
    const nameBytes = encoder.encode(f.name);
    const dataParts = [];
    let crc = 0, size = 0;
    for (const chunk of typeof f.data === 'string' ? [f.data] : f.data){
      const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
      crc = crc32(bytes, crc);
      size += bytes.length;
      dataParts.push(new Blob([bytes]));
    }

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, ...dataParts);
    records.push({ nameBytes, crc, size, offset });
    offset += localHeader.length + size;
  }

  let centralSize = 0;
  for (const r of records){
    const centralHeader = new Uint8Array(46 + r.nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, r.crc, true);
    cv.setUint32(20, r.size, true);
    cv.setUint32(24, r.size, true);
    cv.setUint16(28, r.nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, r.offset, true);
    centralHeader.set(r.nameBytes, 46);
    centralParts.push(centralHeader);
    centralSize += centralHeader.length;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, records.length, true);
  ev.setUint16(10, records.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], {type:'application/zip'});
}

export { crc32, makeZip };
