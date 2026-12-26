import { buildSolidMesh } from '../geometry/mesh.js';

// builds a ready-to-download STL for one layer: real-world width in mm
// is user-chosen; height follows proportionally so aspect ratio matches
// the original image exactly, keeping every layer in registration.
// Binary STL: a fifth of the size of the text form, and detailed layers
// don't run into the browser's maximum string length.
function layerToSTL(layer, printWidthMM, thicknessMM, zOffsetMM = 0){
  const { verts, tris } = buildSolidMesh(layer, printWidthMM, thicknessMM, zOffsetMM);
  const count = tris.length/3;
  const bytes = new Uint8Array(84 + 50*count);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('vectorized ' + layer.hex)); // 80-byte header
  view.setUint32(80, count, true);
  let at = 84;
  const put = v => { view.setFloat32(at, v, true); at += 4; };
  for (let i = 0; i < tris.length; i += 3){
    const a = tris[i]*3, b = tris[i+1]*3, c = tris[i+2]*3;
    const ux = verts[b]-verts[a], uy = verts[b+1]-verts[a+1], uz = verts[b+2]-verts[a+2];
    const vx = verts[c]-verts[a], vy = verts[c+1]-verts[a+1], vz = verts[c+2]-verts[a+2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    put(nx/len); put(ny/len); put(nz/len);
    for (const v of [a, b, c]){ put(verts[v]); put(verts[v+1]); put(verts[v+2]); }
    at += 2; // unused attribute bytes
  }
  return bytes;
}

// ---------------------------------------------------------------
// 3MF export: bundles every color layer into a single 3MF package as

export { layerToSTL };
