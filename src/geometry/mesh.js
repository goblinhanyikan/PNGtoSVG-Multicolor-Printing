import earcut from '../vendor/earcut.cjs';
import { tessellateLoop } from './polygon.js';

// builds a closed, watertight triangle mesh (in real-world units) for one
// color layer: triangulated top/bottom caps (via earcut, with holes) plus
// vertical side walls along every ring. Returns an indexed mesh
// { verts: [x,y,z, ...], tris: [a,b,c, ...] } in which neighbouring
// triangles share vertices — 3MF readers rely on that to see one solid
// instead of loose triangles.
function buildSolidMesh(layer, printWidthMM, thicknessMM, zOffsetMM = 0){
  const CURVE_SEGMENTS = 8;
  const scale = printWidthMM / layer.w;
  const verts = [], tris = [];

  // one outer boundary per connected region, plus that region's holes
  const islands = new Map();
  for (const loop of layer.loops){
    // Image Y points down, printer Y points up: flip it, or the print comes
    // out mirrored. Flipping also reverses the winding, so restore that.
    const ring = tessellateLoop(loop, layer.smooth, CURVE_SEGMENTS)
      .map(([x, y]) => [x, layer.h - y])
      .reverse();
    if (!islands.has(loop.region)) islands.set(loop.region, []);
    const rings = islands.get(loop.region);
    if (loop.isHole) rings.push(ring); else rings.unshift(ring);
  }

  for (const rings of islands.values()){
    const coords = [], ringStarts = [];
    for (const ring of rings){
      ringStarts.push(coords.length/2);
      for (const p of ring) coords.push(p[0], p[1]);
    }

    // point i becomes vertex base+2i (bottom) and base+2i+1 (top)
    const base = verts.length/3;
    const z0 = zOffsetMM, z1 = zOffsetMM + thicknessMM;
    for (let i = 0; i < coords.length; i += 2){
      const x = coords[i]*scale, y = coords[i+1]*scale;
      verts.push(x, y, z0, x, y, z1);
    }

    const ringEdges = [];
    rings.forEach((ring, r) => {
      for (let i = 0; i < ring.length; i++){
        ringEdges.push(ringStarts[r] + i, ringStarts[r] + (i+1)%ring.length);
      }
    });

    const cap = triangulateCap(coords, ringStarts.slice(1), ringEdges);
    for (let i = 0; i < cap.length; i += 3){
      const a = base + 2*cap[i], b = base + 2*cap[i+1], c = base + 2*cap[i+2];
      tris.push(a+1, b+1, c+1, a, c, b);
    }
    for (let i = 0; i < ringEdges.length; i += 2){
      const a = base + 2*ringEdges[i], b = base + 2*ringEdges[i+1];
      tris.push(a, b, b+1, a, b+1, a+1);
    }
  }
  return { verts, tris };
}

// Triangulates one region (counter-clockwise triangles) using every ring
// point. earcut drops points that lie on a straight line between their
// neighbours; the side walls still use those points, which would leave
// hairline open edges. So any triangle edge without a matching partner is
// split at the points lying on it.
function triangulateCap(coords, holeStarts, ringEdges){
  const tris = earcut.default(coords, holeStarts);
  for (let i = 0; i < tris.length; i += 3){
    if (cross(coords, tris[i], tris[i+1], tris[i+2]) < 0){
      const swap = tris[i+1]; tris[i+1] = tris[i+2]; tris[i+2] = swap;
    }
  }

  const n = coords.length/2;
  const directed = new Set();
  for (let i = 0; i < tris.length; i += 3){
    for (let e = 0; e < 3; e++) directed.add(tris[i+e]*n + tris[i+(e+1)%3]);
  }
  // the walls use each ring edge in the opposite direction
  for (let i = 0; i < ringEdges.length; i += 2) directed.add(ringEdges[i+1]*n + ringEdges[i]);

  const isOpen = (a, b) => !directed.has(b*n + a);
  const loosePoints = new Set();
  for (const edge of directed){
    const b = edge % n, a = (edge - b)/n;
    if (isOpen(a, b)){ loosePoints.add(a); loosePoints.add(b); }
  }
  if (loosePoints.size === 0) return tris;

  // bucket the candidate points into 1px columns, then rows, for lookup
  const columns = new Map();
  for (const p of loosePoints){
    const cx = Math.floor(coords[p*2]), cy = Math.floor(coords[p*2+1]);
    if (!columns.has(cx)) columns.set(cx, new Map());
    const rows = columns.get(cx);
    if (!rows.has(cy)) rows.set(cy, []);
    rows.get(cy).push(p);
  }

  // points strictly between a and b on the edge a-b, ordered from a to b
  function pointsOnEdge(a, b){
    const ax = coords[a*2], ay = coords[a*2+1];
    const dx = coords[b*2]-ax, dy = coords[b*2+1]-ay;
    const len = Math.hypot(dx, dy), pad = 1e-6;
    const found = [];
    const x0 = Math.min(ax, ax+dx), x1 = Math.max(ax, ax+dx);
    for (let cx = Math.floor(x0-pad); cx <= Math.floor(x1+pad); cx++){
      const rows = columns.get(cx);
      if (!rows) continue;
      // part of the edge inside this column
      let yA = ay, yB = ay+dy;
      if (Math.abs(dx) > pad){
        const tA = Math.min(1, Math.max(0, (cx-pad-ax)/dx)), tB = Math.min(1, Math.max(0, (cx+1+pad-ax)/dx));
        yA = ay + dy*tA; yB = ay + dy*tB;
      }
      for (let cy = Math.floor(Math.min(yA,yB)-pad); cy <= Math.floor(Math.max(yA,yB)+pad); cy++){
        for (const p of rows.get(cy) || []){
          if (p === a || p === b) continue;
          const px = coords[p*2]-ax, py = coords[p*2+1]-ay;
          const along = (px*dx + py*dy)/len;
          if (along > pad && along < len-pad && Math.abs(px*dy - py*dx)/len < 1e-7) found.push([along, p]);
        }
      }
    }
    return found.sort((p, q) => p[0]-q[0]).map(p => p[1]);
  }

  const out = [];
  // ab, bc, ca: extra points on each edge. Splits one edge at a time by
  // fanning from the opposite corner, until no edge has points left.
  function split(a, b, c, ab, bc, ca){
    if (ab.length){
      const chain = [a, ...ab, b], last = chain.length-2;
      for (let i = 0; i <= last; i++) split(chain[i], chain[i+1], c, [], i === last ? bc : [], i === 0 ? ca : []);
    } else if (bc.length) split(b, c, a, bc, ca, []);
    else if (ca.length) split(c, a, b, ca, [], []);
    else out.push(a, b, c);
  }
  for (let i = 0; i < tris.length; i += 3){
    const a = tris[i], b = tris[i+1], c = tris[i+2];
    split(a, b, c,
      isOpen(a, b) ? pointsOnEdge(a, b) : [],
      isOpen(b, c) ? pointsOnEdge(b, c) : [],
      isOpen(c, a) ? pointsOnEdge(c, a) : []);
  }
  return out;
}

// twice the signed area of triangle a,b,c (positive = counter-clockwise)
function cross(coords, a, b, c){
  const ax = coords[a*2], ay = coords[a*2+1];
  return (coords[b*2]-ax)*(coords[c*2+1]-ay) - (coords[c*2]-ax)*(coords[b*2+1]-ay);
}

export { buildSolidMesh, triangulateCap, cross };
