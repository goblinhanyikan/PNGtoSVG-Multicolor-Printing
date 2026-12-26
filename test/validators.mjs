import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function signedTetraVol6(ax, ay, az, bx, by, bz, cx, cy, cz) {
  return (
    ax * (by * cz - bz * cy) +
    ay * (bz * cx - bx * cz) +
    az * (bx * cy - by * cx)
  );
}

/**
 * Validates an indexed solid mesh { verts, tris }:
 * finite coordinates, valid distinct indices, non-degenerate triangles,
 * closed oriented 2-manifold per indexed component (corner-touching regions
 * use disjoint vertex indices), positive volume per component, and Z bounds.
 */
export function validateSolidMesh(mesh, { expectedThicknessMM = null, tolerance = 1e-4 } = {}) {
  const { verts, tris } = mesh;
  assert.ok(Array.isArray(verts) && verts.length > 0 && verts.length % 3 === 0, 'invalid verts array');
  assert.ok(Array.isArray(tris) && tris.length > 0 && tris.length % 3 === 0, 'invalid tris array');

  const vertCount = verts.length / 3;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `non-finite vertex ${i / 3}`);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const parent = Int32Array.from({ length: vertCount }, (_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  const directedEdges = new Map();
  const usedVerts = new Set();
  const triVol6 = new Float64Array(tris.length / 3);

  for (let t = 0; t < tris.length; t += 3) {
    const ia = tris[t], ib = tris[t + 1], ic = tris[t + 2];
    assert.ok(
      Number.isInteger(ia) && ia >= 0 && ia < vertCount &&
      Number.isInteger(ib) && ib >= 0 && ib < vertCount &&
      Number.isInteger(ic) && ic >= 0 && ic < vertCount,
      `out-of-range triangle index at tri ${t / 3}`
    );
    assert.ok(ia !== ib && ib !== ic && ic !== ia, `repeated vertex index at tri ${t / 3}`);

    usedVerts.add(ia); usedVerts.add(ib); usedVerts.add(ic);
    union(ia, ib); union(ib, ic);

    const ax = verts[ia * 3], ay = verts[ia * 3 + 1], az = verts[ia * 3 + 2];
    const bx = verts[ib * 3], by = verts[ib * 3 + 1], bz = verts[ib * 3 + 2];
    const cx = verts[ic * 3], cy = verts[ic * 3 + 1], cz = verts[ic * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    assert.ok(area2 > 1e-12, `zero-area triangle at tri ${t / 3}`);

    triVol6[t / 3] = signedTetraVol6(ax, ay, az, bx, by, bz, cx, cy, cz);

    for (const [p, q] of [[ia, ib], [ib, ic], [ic, ia]]) {
      const key = `${p},${q}`;
      directedEdges.set(key, (directedEdges.get(key) || 0) + 1);
    }
  }

  for (const [key, count] of directedEdges) {
    assert.equal(count, 1, `non-manifold duplicate directed edge ${key}`);
    const [p, q] = key.split(',');
    assert.equal(directedEdges.get(`${q},${p}`), 1, `open or inconsistently wound edge ${key}`);
  }

  // Verify strictly positive enclosed volume for every connected component.
  const compVol6 = new Map();
  for (let t = 0; t < tris.length; t += 3) {
    const root = find(tris[t]);
    compVol6.set(root, (compVol6.get(root) || 0) + triVol6[t / 3]);
  }
  let totalVolume = 0;
  for (const [root, v6] of compVol6) {
    assert.ok(v6 > 0, `component ${root} has non-positive enclosed volume (${v6 / 6})`);
    totalVolume += v6 / 6;
  }

  if (expectedThicknessMM !== null) {
    assert.ok(Math.abs(minZ) <= tolerance, `expected minZ ~ 0, got ${minZ}`);
    assert.ok(Math.abs(maxZ - expectedThicknessMM) <= tolerance, `expected maxZ ~ ${expectedThicknessMM}, got ${maxZ}`);
  }

  return {
    vertexCount: vertCount,
    triangleCount: tris.length / 3,
    volume: totalVolume,
    bbox: { minX, maxX, minY, maxY, minZ, maxZ },
    componentCount: compVol6.size
  };
}

export function parseBinarySTL(bytes) {
  assert.ok(bytes instanceof Uint8Array && bytes.length >= 84, 'invalid binary STL buffer');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = new TextDecoder().decode(bytes.subarray(0, 80)).replace(/\0+$/, '');
  const triangleCount = view.getUint32(80, true);
  assert.equal(bytes.length, 84 + 50 * triangleCount, 'binary STL byte length mismatch');

  const triangles = [];
  for (let i = 0, o = 84; i < triangleCount; i++, o += 50) {
    triangles.push({
      normal: [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)],
      v0: [view.getFloat32(o + 12, true), view.getFloat32(o + 16, true), view.getFloat32(o + 20, true)],
      v1: [view.getFloat32(o + 24, true), view.getFloat32(o + 28, true), view.getFloat32(o + 32, true)],
      v2: [view.getFloat32(o + 36, true), view.getFloat32(o + 40, true), view.getFloat32(o + 44, true)],
      attr: view.getUint16(o + 48, true)
    });
  }
  return { header, triangleCount, triangles };
}

/**
 * Validates binary STL structure, finite floats, outward normals, non-degenerate
 * triangles, balanced directed-edge incidence (allowing corner-touching solids),
 * positive enclosed volume, and Z thickness.
 */
export function validateBinarySTL(bytes, { expectedThicknessMM = null, tolerance = 1e-3 } = {}) {
  const stl = parseBinarySTL(bytes);
  assert.ok(stl.triangleCount > 0, 'binary STL must contain triangles');

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let signedVol6 = 0;
  const edgeCounts = new Map();
  const vKey = v => `${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`;

  for (let i = 0; i < stl.triangles.length; i++) {
    const { normal, v0, v1, v2 } = stl.triangles[i];
    for (const vec of [normal, v0, v1, v2]) {
      for (const val of vec) assert.ok(Number.isFinite(val), `non-finite float in STL tri ${i}`);
    }
    for (const v of [v0, v1, v2]) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }

    const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
    const vx = v2[0] - v0[0], vy = v2[1] - v0[1], vz = v2[2] - v0[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const glen = Math.hypot(gx, gy, gz);
    assert.ok(glen > 1e-10, `degenerate STL triangle ${i}`);

    const nlen = Math.hypot(normal[0], normal[1], normal[2]);
    assert.ok(Math.abs(nlen - 1) < 1e-3, `STL triangle ${i} normal not unit length`);
    const dot = (normal[0] * gx + normal[1] * gy + normal[2] * gz) / (nlen * glen);
    assert.ok(dot > 0.99, `STL triangle ${i} normal disagrees with winding`);

    signedVol6 += signedTetraVol6(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);

    const k0 = vKey(v0), k1 = vKey(v1), k2 = vKey(v2);
    for (const [a, b] of [[k0, k1], [k1, k2], [k2, k0]]) {
      const ek = `${a}->${b}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) || 0) + 1);
    }
  }

  for (const [ek, count] of edgeCounts) {
    const [a, b] = ek.split('->');
    assert.equal(edgeCounts.get(`${b}->${a}`), count, `unbalanced STL edge ${ek}`);
  }

  const volume = signedVol6 / 6;
  assert.ok(volume > 0, `expected positive STL volume, got ${volume}`);

  if (expectedThicknessMM !== null) {
    assert.ok(Math.abs(minZ) <= tolerance, `expected STL minZ ~ 0, got ${minZ}`);
    assert.ok(Math.abs(maxZ - expectedThicknessMM) <= tolerance, `expected STL maxZ ~ ${expectedThicknessMM}, got ${maxZ}`);
  }

  return { ...stl, volume, bbox: { minX, maxX, minY, maxY, minZ, maxZ } };
}

/**
 * Tests whether 2D point (px, py) lies inside any top-cap triangle of a parsed STL.
 */
export function pointInTopCapXY(stl, px, py) {
  const eps = 1e-6;
  const maxZ = stl.bbox.maxZ;
  for (const { normal, v0, v1, v2 } of stl.triangles) {
    if (normal[2] <= 0.9 || Math.abs(v0[2] - maxZ) > 1e-3) continue;
    const d1 = (px - v1[0]) * (v0[1] - v1[1]) - (v0[0] - v1[0]) * (py - v1[1]);
    const d2 = (px - v2[0]) * (v1[1] - v2[1]) - (v1[0] - v2[0]) * (py - v2[1]);
    const d3 = (px - v0[0]) * (v2[1] - v0[1]) - (v2[0] - v0[0]) * (py - v0[1]);
    if (!((d1 < -eps || d2 < -eps || d3 < -eps) && (d1 > eps || d2 > eps || d3 > eps))) return true;
  }
  return false;
}

const TEST_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function independentCrc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = TEST_CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (~c) >>> 0;
}

/**
 * Parses and validates an uncompressed (STORE) ZIP container with independent CRC-32.
 */
export function parseZip(bytes) {
  assert.ok(bytes instanceof Uint8Array && bytes.length >= 22, 'invalid ZIP buffer');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; }
  }
  assert.ok(eocdOffset >= 0, 'ZIP EOCD signature not found');

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  assert.equal(cdOffset + cdSize, eocdOffset, 'ZIP central directory bounds mismatch');

  const entries = new Map();
  let pos = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    assert.equal(view.getUint32(pos, true), 0x02014b50, `invalid central header ${i}`);
    assert.equal(view.getUint16(pos + 10, true), 0, 'expected STORE compression');
    const cdCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    assert.equal(compSize, uncompSize, 'STORE size mismatch');
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `invalid local header for ${name}`);
    assert.equal(view.getUint32(localOffset + 14, true), cdCrc, `CRC mismatch for ${name}`);
    assert.equal(view.getUint32(localOffset + 18, true), uncompSize, `size mismatch for ${name}`);
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const payload = bytes.subarray(dataStart, dataStart + uncompSize);
    assert.equal(payload.length, uncompSize, `truncated payload for ${name}`);
    assert.equal(independentCrc32(payload), cdCrc, `CRC-32 check failed for ${name}`);
    entries.set(name, payload);
  }
  assert.equal(pos, cdOffset + cdSize, 'central directory did not end cleanly');
  return entries;
}

/**
 * Validates 3MF container entries, referential integrity (basematerials,
 * objects, components, build item), units, and embedded mesh geometry.
 * Does not perform official 3MF XSD schema validation.
 */
export function validate3MFCore(bytes, opts = {}) {
  const { expectedColors = null, expectedThicknessMM = null, expectedWidthMM = null, expectedHeightMM = null, tolerance = 1e-3 } = opts;
  const entries = parseZip(bytes);
  const decoder = new TextDecoder();

  for (const req of ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']) {
    assert.ok(entries.has(req), `3MF missing required entry: ${req}`);
  }
  assert.ok(decoder.decode(entries.get('[Content_Types].xml')).includes('3dmanufacturing-3dmodel+xml'));
  assert.ok(decoder.decode(entries.get('_rels/.rels')).includes('Target="/3D/3dmodel.model"'));

  const modelXml = decoder.decode(entries.get('3D/3dmodel.model'));
  assert.ok(modelXml.includes('unit="millimeter"'), '3dmodel.model missing unit="millimeter"');
  assert.ok(modelXml.includes('xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"'));

  const baseMatMatch = modelXml.match(/<basematerials id="(\d+)">([\s\S]*?)<\/basematerials>/);
  assert.ok(baseMatMatch, 'missing <basematerials>');
  const materialsId = Number(baseMatMatch[1]);
  const baseColors = [...baseMatMatch[2].matchAll(/<base\s+name="([^"]+)"\s+displaycolor="([^"]+)"\/>/g)]
    .map(m => ({ name: m[1], displaycolor: m[2] }));
  assert.ok(baseColors.length > 0, 'empty <basematerials>');

  if (expectedColors) {
    assert.deepEqual(
      baseColors.map(b => b.displaycolor.toUpperCase()).sort(),
      expectedColors.map(c => c.toUpperCase() + 'FF').sort(),
      'basematerials colors mismatch'
    );
  }

  const partObjects = new Map();
  let parentObject = null;
  for (const [, attrs, body] of modelXml.matchAll(/<object\s+([^>]+)>([\s\S]*?)<\/object>/g)) {
    const id = Number(attrs.match(/\bid="(\d+)"/)?.[1]);
    assert.ok(Number.isInteger(id), `invalid object id: ${attrs}`);
    if (body.includes('<mesh>')) {
      const pid = Number(attrs.match(/\bpid="(\d+)"/)?.[1]);
      const pindex = Number(attrs.match(/\bpindex="(\d+)"/)?.[1]);
      assert.equal(pid, materialsId, `part ${id} pid does not reference basematerials ${materialsId}`);
      assert.ok(pindex >= 0 && pindex < baseColors.length, `part ${id} pindex out of range`);

      const verts = [];
      for (const vm of body.matchAll(/<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"\/>/g)) {
        verts.push(Number(vm[1]), Number(vm[2]), Number(vm[3]));
      }
      const tris = [];
      for (const tm of body.matchAll(/<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"\/>/g)) {
        tris.push(Number(tm[1]), Number(tm[2]), Number(tm[3]));
      }
      const meshStats = validateSolidMesh({ verts, tris }, { expectedThicknessMM, tolerance });
      if (expectedWidthMM !== null) {
        assert.ok(meshStats.bbox.minX >= -tolerance && meshStats.bbox.maxX <= expectedWidthMM + tolerance);
      }
      if (expectedHeightMM !== null) {
        assert.ok(meshStats.bbox.minY >= -tolerance && meshStats.bbox.maxY <= expectedHeightMM + tolerance);
      }
      partObjects.set(id, { id, pid, pindex, color: baseColors[pindex].displaycolor, meshStats });
    } else if (body.includes('<components>')) {
      const compIds = [...body.matchAll(/<component\s+objectid="(\d+)"[^>]*\/>/g)].map(m => Number(m[1]));
      parentObject = { id, compIds };
    }
  }

  assert.ok(parentObject, 'missing parent component object');
  assert.equal(parentObject.compIds.length, partObjects.size, 'component count mismatch');
  for (const cid of parentObject.compIds) assert.ok(partObjects.has(cid), `missing component objectid ${cid}`);

  const itemMatch = modelXml.match(/<build[^>]*>[\s\S]*?<item\s+objectid="(\d+)"[^>]*\/>[\s\S]*?<\/build>/);
  assert.ok(itemMatch && Number(itemMatch[1]) === parentObject.id, '<build><item> must reference parent object');

  return { entries, materialsId, baseColors, partObjects, parentObject };
}

/**
 * Validates Bambu/Orca slicer metadata structure separately from 3MF core.
 * Structural check only — does not test live desktop slicer imports.
 */
export function validate3MFSlicerMetadata({ entries, baseColors, partObjects, parentObject }) {
  const decoder = new TextDecoder();
  assert.ok(entries.has('Metadata/project_settings.config'), 'missing project_settings.config');
  assert.ok(entries.has('Metadata/model_settings.config'), 'missing model_settings.config');

  const proj = JSON.parse(decoder.decode(entries.get('Metadata/project_settings.config')));
  assert.deepEqual(
    proj.filament_colour.map(c => c.toUpperCase()),
    baseColors.map(b => b.displaycolor.slice(0, 7).toUpperCase()),
    'filament_colour mismatch'
  );

  const modelCfg = decoder.decode(entries.get('Metadata/model_settings.config'));
  assert.ok(modelCfg.includes(`<object id="${parentObject.id}">`));
  assert.ok(modelCfg.includes(`<metadata key="object_id" value="${parentObject.id}"/>`));
  [...partObjects.keys()].forEach((pid, idx) => {
    assert.ok(modelCfg.includes(`<part id="${pid}" subtype="normal_part">`));
    assert.ok(modelCfg.includes(`<metadata key="extruder" value="${idx + 1}"/>`));
  });
}

/**
 * Independent ZIP + XML well-formedness check using Python stdlib.
 * Returns { available: false } when python3 is not installed.
 */
export function validateZipAndXmlWithPython(bytes, xmlEntries = []) {
  const script = `
import sys, io, zipfile, xml.etree.ElementTree as ET
data = sys.stdin.buffer.read()
with zipfile.ZipFile(io.BytesIO(data), 'r') as zf:
    bad = zf.testzip()
    if bad is not None:
        sys.stderr.write(f"CRC failure in {bad}\\n")
        sys.exit(2)
    for name in sys.argv[1:]:
        ET.fromstring(zf.read(name))
print("OK")
`;
  const res = spawnSync('python3', ['-c', script, ...xmlEntries], {
    input: Buffer.from(bytes),
    encoding: 'utf8'
  });
  if (res.error && res.error.code === 'ENOENT') return { available: false };
  assert.equal(res.status, 0, `Python independent validator failed: ${res.stderr}`);
  return { available: true, stdout: res.stdout.trim() };
}
