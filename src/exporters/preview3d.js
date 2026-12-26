import { buildSolidMesh } from '../geometry/mesh.js';
import { buildBasePlateLayer } from '../geometry/base-plate.js';
import { hexToRgb, rgbToHex } from './svg.js';

function shadeHex(hex, factor) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.max(0, Math.min(255, Math.round(r * factor))),
    Math.max(0, Math.min(255, Math.round(g * factor))),
    Math.max(0, Math.min(255, Math.round(b * factor)))
  );
}

/**
 * Renders a lightweight, zero-dependency isometric 3D SVG preview of the
 * extruded multicolor layers (and optional base plate).
 */
export function renderIsometric3DPreview(layers, printWidthMM, thicknessMM, opts = {}) {
  if (!layers || !layers.length) return '';
  const baseThick = opts.baseThicknessMM > 0 ? opts.baseThicknessMM : 0;
  const lw = layers[0].w, lh = layers[0].h;
  const W = printWidthMM;
  const H = printWidthMM * (lh / lw);
  // Exaggerate thin extrusion slightly for visual clarity while keeping proportions.
  const visualScaleZ = Math.max(1, Math.min(8, (W * 0.08) / Math.max(0.1, thicknessMM + baseThick)));
  const visThick = thicknessMM * visualScaleZ;
  const visBase = baseThick * visualScaleZ;
  const totalZ = visBase + visThick;

  const yaw = -22 * Math.PI / 180;
  const pitch = 42 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);

  const project = (X, Y, Z) => {
    const x = X - W / 2, y = Y - H / 2;
    const rx = x * cy - y * sy;
    const ry = x * sy + y * cy;
    return [rx, -ry * sp - Z * cp, -ry * cp + Z * sp];
  };

  const viewDir = [sy * cp, -cy * cp, sp];
  const lLen = Math.hypot(0.45, -0.55, 0.70);
  const L = [0.45 / lLen, -0.55 / lLen, 0.70 / lLen];

  const renderList = baseThick > 0
    ? [
        { layer: buildBasePlateLayer(lw, lh, { hex: opts.baseColor || '#111111', keychainHole: !!opts.keychainHole }), z0: 0, dz: visBase },
        ...layers.map(layer => ({ layer, z0: visBase, dz: visThick }))
      ]
    : layers.map(layer => ({ layer, z0: 0, dz: visThick }));

  const wallTris = [];
  for (const { layer, z0, dz } of renderList) {
    const { verts, tris } = buildSolidMesh(layer, W, dz, z0);
    for (let i = 0; i < tris.length; i += 3) {
      const ia = tris[i] * 3, ib = tris[i + 1] * 3, ic = tris[i + 2] * 3;
      const ax = verts[ia], ay = verts[ia + 1], az = verts[ia + 2];
      const bx = verts[ib], by = verts[ib + 1], bz = verts[ib + 2];
      const cx = verts[ic], cy2 = verts[ic + 1], cz = verts[ic + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy2 - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nlen = Math.hypot(nx, ny, nz) || 1;
      const nnx = nx / nlen, nny = ny / nlen, nnz = nz / nlen;
      if (Math.abs(nnz) > 0.2) continue;
      if (nnx * viewDir[0] + nny * viewDir[1] + nnz * viewDir[2] <= 0) continue;
      const p0 = project(ax, ay, az), p1 = project(bx, by, bz), p2 = project(cx, cy2, cz);
      const ndotl = Math.max(0, nnx * L[0] + nny * L[1] + nnz * L[2]);
      wallTris.push({ p0, p1, p2, depth: (p0[2] + p1[2] + p2[2]) / 3, color: shadeHex(layer.hex, 0.45 + 0.35 * ndotl) });
    }
  }
  wallTris.sort((a, b) => a.depth - b.depth);

  const corners = [];
  for (const X of [0, W]) for (const Y of [0, H]) for (const Z of [0, totalZ]) corners.push(project(X, Y, Z));
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [u, v] of corners) {
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  const size = 320, pad = 20;
  const s = Math.min((size - 2 * pad) / Math.max(1e-6, maxU - minU), (size - 2 * pad) / Math.max(1e-6, maxV - minV));
  const tx = size / 2 - ((minU + maxU) / 2) * s;
  const ty = size / 2 - ((minV + maxV) / 2) * s;
  const toSvg = ([u, v]) => `${(u * s + tx).toFixed(1)},${(v * s + ty).toFixed(1)}`;

  const affineForZ = zPlane => {
    const pO = project(0, H, zPlane);
    const pX = project(W / lw, H, zPlane);
    const pY = project(0, H - H / lh, zPlane);
    return `matrix(${((pX[0] - pO[0]) * s).toFixed(4)} ${((pX[1] - pO[1]) * s).toFixed(4)} ${((pY[0] - pO[0]) * s).toFixed(4)} ${((pY[1] - pO[1]) * s).toFixed(4)} ${(pO[0] * s + tx).toFixed(2)} ${(pO[1] * s + ty).toFixed(2)})`;
  };

  const wallsSvg = wallTris
    .map(t => `<polygon points="${toSvg(t.p0)} ${toSvg(t.p1)} ${toSvg(t.p2)}" fill="${t.color}"/>`)
    .join('');

  const topLayerPaths = (list, zPlane) => {
    const paths = list.map(item => {
      const m = item.layer.svgString.match(/<path[^>]+d="([^"]+)"/);
      return m ? `<path fill-rule="evenodd" fill="${item.layer.hex}" d="${m[1]}"/>` : '';
    }).join('');
    return `<g transform="${affineForZ(zPlane)}">${paths}</g>`;
  };

  const baseTop = baseThick > 0 ? topLayerPaths([renderList[0]], visBase) : '';
  const colorTop = topLayerPaths(baseThick > 0 ? renderList.slice(1) : renderList, totalZ);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${wallsSvg}${baseTop}${colorTop}</svg>`;
}
