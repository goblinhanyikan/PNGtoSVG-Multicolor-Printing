// Curves are cut back at most this far on corners flagged `tight`, so a
// large smoothing value can't sweep across a neighbouring pixel's area.
const MAX_TIGHT_RADIUS = 3;


// Where to cut a corner for rounding: { from, corner, to }, or null to keep
// it sharp. A vertex is only rounded if BOTH its incident edges are 'outer'
// (background-facing). Any vertex touching an 'inner' (seam) edge is left
// exactly where it is, so two adjacent colors keep meeting with zero gap no
// matter how much smoothing is applied.
function cutCorner(loop, i, amount){
  const { pts, edgeTypes, tight } = loop;
  const n = pts.length, prevIdx = (i-1+n)%n;
  if (!(amount > 0) || edgeTypes[prevIdx] !== 'outer' || edgeTypes[i] !== 'outer') return null;
  const max = tight[i] ? Math.min(amount, MAX_TIGHT_RADIUS) : amount;
  const corner = pts[i];
  const towards = other => {
    const dx = other[0]-corner[0], dy = other[1]-corner[1];
    const len = Math.hypot(dx, dy);
    const r = Math.min(max, len*0.5);
    return [corner[0] + dx*r/len, corner[1] + dy*r/len];
  };
  return { from: towards(pts[prevIdx]), corner, to: towards(pts[(i+1)%n]) };
}

// tessellate one loop (respecting the same seam-safe rounding as the SVG
// path) into a flat point ring, so curves become straight segments a
// triangulator can consume.
function tessellateLoop(loop, amount, segments){
  if (loop.ring) return loop.ring; // already flattened by fitCurves
  const out = [];
  const push = p => {
    const last = out[out.length-1];
    if (!last || !samePoint(last, p)) out.push(p);
  };
  loop.pts.forEach((pt, i) => {
    const cut = cutCorner(loop, i, amount);
    if (!cut){ push(pt); return; }
    const { from, corner, to } = cut;
    push(from);
    for (let s = 1; s < segments; s++){
      const t = s/segments, a = (1-t)*(1-t), b = 2*t*(1-t), c = t*t;
      push([a*from[0] + b*corner[0] + c*to[0], a*from[1] + b*corner[1] + c*to[1]]);
    }
    push(to);
  });
  // the ring closes by itself, so the last point must not repeat the first
  while (out.length > 1 && samePoint(out[0], out[out.length-1])) out.pop();
  return out;
}

function samePoint(a, b){
  return Math.abs(a[0]-b[0]) <= 1e-9 && Math.abs(a[1]-b[1]) <= 1e-9;
}

function signedArea(loop){
  let s = 0;
  const n = loop.length;
  for (let i = 0; i < n; i++){
    const [x1,y1] = loop[i], [x2,y2] = loop[(i+1)%n];
    s += x1*y2 - x2*y1;
  }
  return s/2;
}

export { MAX_TIGHT_RADIUS, cutCorner, tessellateLoop, samePoint, signedArea };
