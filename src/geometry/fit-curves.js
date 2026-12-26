import { signedArea } from './polygon.js';

// Adds a fitted outline to every loop: `loop.curve` = list of segments, each
// [x0,y0, x1,y1] (line) or [x0,y0, cx1,cy1, cx2,cy2, x1,y1] (cubic Bezier),
// and `loop.ring` = the same outline as a flat point list for the mesh.
function fitCurves(loopsByColor, labels, w, h, strength, smooth, isPixelArt){
  // how far a fitted outline may stray from the pixel edge, in pixels
  // (0.75 is the least that turns every staircase into a straight line)
  const stray = 0.75 + (strength-1)*(isPixelArt ? 0.02 : 0.35);
  // How far a blur has to cut off a corner for it to count as one. In pixel
  // art there is no room to stray further, so there this is what the
  // strength changes: the higher, the fewer corners stay sharp.
  const cornerGap = 0.55 + (isPixelArt ? (strength-1)*0.05 : 0);

  const outline = splitIntoChains(loopsByColor, labels, w, h);
  const strokes = joinChainsIntoStrokes(outline, stray);
  const thickness = localThickness(labels, w, h, Math.ceil(stray));
  for (const s of strokes) s.cornerGap = cornerGap;
  for (const s of strokes) prepareStroke(s, w, v => Math.max(0.75, Math.min(stray, 0.5*thickness(v))));

  const joints = new Map(); // grid vertex -> where it ended up, for T-junctions along a stroke
  const jointOwner = new Map();
  for (const s of strokes) for (const at of s.joints) jointOwner.set(s.verts[at], { stroke: s, at });
  const endsAt = new Map(); // grid vertex -> strokes that end there
  for (const s of strokes) if (!s.closed) for (const v of [s.verts[0], s.verts[s.length]]){
    if (!endsAt.has(v)) endsAt.set(v, []);
    endsAt.get(v).push(s);
  }
  let dirty = strokes;
  for (let round = 0; ; round++){
    // a stroke may end on another stroke, whose shape depends on its own ends
    let moved = new Set(dirty);
    for (let i = 0; i < 4 && moved.size; i++) moved = drawStrokes(moved, joints, endsAt, w, stray, smooth);
    // (re)cut whatever changed, or has a joint at the end of a piece that moved
    for (const s of strokes){
      const stale = v => joints.has(v) && joints.get(v) !== s.cutWith.get(v);
      if (!s.changed && !s.parts.some(({ chain }) => stale(chain.verts[0]) || stale(chain.verts[chain.verts.length-1]))) continue;
      cutStrokeIntoChains(s, joints, w, Math.max(w, h));
      s.cutWith = new Map(s.parts.flatMap(({ chain }) => [chain.verts[0], chain.verts[chain.verts.length-1]].map(v => [v, joints.get(v)])));
      s.changed = false;
    }

    // Curves that would touch or cross are fitted again, closer to the
    // pixels around that spot. At allowance 0 the result is the original
    // pixel edge, which never crosses anything, so this always ends well.
    const clashes = findClashes(outline.chains, w, h);
    for (const color of loopsByColor) for (const loop of color){
      const chains = outline.chainsOf.get(loop);
      loop.ring = joinPieces(chains, c => c.points);
      const was = signedArea(loop.pts), now = signedArea(loop.ring);
      if (now*was <= 0 || Math.abs(now) < 0.3*Math.abs(was)){
        for (const { chain } of chains) if (!chain.frame) clashes.push([chain, -1]);
      }
    }
    if (clashes.length === 0) break;
    const again = new Set();
    for (const [chain, at] of clashes) for (const s of tighten(chain, at, stray, round, jointOwner)) again.add(s);
    if (again.size === 0) break;
    dirty = [...again];
  }
  for (const color of loopsByColor) for (const loop of color){
    loop.curve = [];
    for (const { chain, forward } of outline.chainsOf.get(loop)){
      if (forward) for (const s of chain.segs) loop.curve.push(s);
      else for (let i = chain.segs.length-1; i >= 0; i--) loop.curve.push(reverseSegment(chain.segs[i]));
    }
  }
}

function reverseSegment(s){
  return s.length === 4 ? [s[2],s[3], s[0],s[1]] : [s[6],s[7], s[4],s[5], s[2],s[3], s[0],s[1]];
}

// closed point list out of consecutive chains (shared end points kept once)
function joinPieces(chains, pointsOf){
  const ring = [];
  for (const { chain, forward } of chains){
    const pts = pointsOf(chain), last = pts.length-1;
    for (let i = 0; i < last; i++) ring.push(pts[forward ? i : last-i]);
  }
  return ring;
}

// A chain is a run of pixel edges between two "break" vertices (where three
// or more areas meet, or an outline runs into the image border), or a whole
// loop without any. Vertices are numbered y*(w+1)+x.
function splitIntoChains(loopsByColor, labels, w, h){
  const VW = w+1;
  const labelAt = (x,y) => (x < 0 || y < 0 || x >= w || y >= h) ? -1 : labels[y*w+x];
  const isBreak = v => {
    const x = v % VW, y = (v-x)/VW;
    const tl = labelAt(x-1,y-1), tr = labelAt(x,y-1), bl = labelAt(x-1,y), br = labelAt(x,y);
    const up = tl !== tr, down = bl !== br, left = tl !== bl, right = tr !== br;
    if (up + down + left + right > 2) return true;
    const onX = x === 0 || x === w, onY = y === 0 || y === h;
    if (onX && onY) return false;
    return (onY && (up || down)) || (onX && (left || right));
  };
  // unique number per undirected pixel edge
  const edgeId = (a, b) => 2*Math.min(a, b) + (Math.abs(a-b) === 1 ? 0 : 1);
  const isFrameEdge = (a, b) => {
    const x = a % VW, y = (a-x)/VW;
    return Math.abs(a-b) === 1 ? (y === 0 || y === h) : (x === 0 || x === w);
  };
  const facesBackground = (a, b) => {
    const m = Math.min(a, b), x = m % VW, y = (m-x)/VW;
    return labelAt(x, y) === -1 || (Math.abs(a-b) === 1 ? labelAt(x, y-1) : labelAt(x-1, y)) === -1;
  };

  const byEdge = new Map(), chains = [], chainsOf = new Map();
  function getChain(verts, closed){
    const n = verts.length;
    let forward, key;
    if (closed){
      // canonical start: the lowest-numbered edge, walked low to high
      let at = 0; key = Infinity;
      for (let i = 0; i < n; i++){
        const id = edgeId(verts[i], verts[(i+1)%n]);
        if (id < key){ key = id; at = i; }
      }
      forward = verts[at] < verts[(at+1)%n];
      const turned = [];
      for (let i = 0; i <= n; i++) turned.push(verts[forward ? (at+i)%n : (at+1-i+2*n)%n]);
      verts = turned;
    } else {
      const first = edgeId(verts[0], verts[1]), last = edgeId(verts[n-2], verts[n-1]);
      key = Math.min(first, last);
      forward = first === last ? verts[0] < verts[1] : first < last;
      if (!forward) verts = verts.slice().reverse();
    }
    let chain = byEdge.get(key);
    if (!chain){
      chain = { verts, closed, frame: isFrameEdge(verts[0], verts[1]), outer: facesBackground(verts[0], verts[1]) };
      byEdge.set(key, chain);
      chains.push(chain);
    }
    return { chain, forward };
  }

  for (const color of loopsByColor) for (const loop of color){
    const pts = loop.pts, walk = [], breaks = [];
    for (let i = 0; i < pts.length; i++){
      const [x0,y0] = pts[i], [x1,y1] = pts[(i+1)%pts.length];
      const step = Math.sign(x1-x0) + Math.sign(y1-y0)*VW;
      const end = y1*VW + x1;
      for (let v = y0*VW + x0; v !== end; v += step){
        if (isBreak(v)) breaks.push(walk.length);
        walk.push(v);
      }
    }
    if (breaks.length === 0){ chainsOf.set(loop, [getChain(walk, true)]); continue; }
    chainsOf.set(loop, breaks.map((from, i) => {
      const to = i+1 < breaks.length ? breaks[i+1] : breaks[0] + walk.length;
      const verts = [];
      for (let k = from; k <= to; k++) verts.push(walk[k % walk.length]);
      return getChain(verts, false);
    }));
  }
  return { chains, chainsOf, VW };
}

// Where exactly three chains meet, two of them usually are one outline that
// the third runs into (a color seam ending at a black contour). Those two
// are fitted as a single stroke so the contour stays smooth across the seam.
function joinChainsIntoStrokes({ chains, VW }, stray){
  const ends = new Map();
  for (const chain of chains){
    chain.next = [null, null]; // continuation at its start / end
    if (chain.closed || chain.frame) continue;
    const n = chain.verts.length;
    for (const end of [0, 1]){
      const v = chain.verts[end ? n-1 : 0];
      const far = chain.verts[Math.max(0, Math.min(n-1, end ? n-1-Math.ceil(4+2*stray) : Math.ceil(4+2*stray)))];
      const dx = far%VW - v%VW, dy = Math.floor(far/VW) - Math.floor(v/VW), len = Math.hypot(dx, dy) || 1;
      if (!ends.has(v)) ends.set(v, []);
      ends.get(v).push({ chain, end, dx: dx/len, dy: dy/len });
    }
  }
  for (const list of ends.values()){
    if (list.length !== 3) continue;
    let best = null, bestDot = -0.6; // at least ~127 degrees apart
    for (const [a, b] of [[0,1],[0,2],[1,2]]){
      const dot = list[a].dx*list[b].dx + list[a].dy*list[b].dy;
      if (dot < bestDot && list[a].chain !== list[b].chain){ bestDot = dot; best = [list[a], list[b]]; }
    }
    if (!best) continue;
    best[0].chain.next[best[0].end] = best[1];
    best[1].chain.next[best[1].end] = best[0];
  }

  const strokes = [];
  for (const start of chains){
    if (start.stroke) continue;
    // walk back to the beginning (or all the way round)
    let chain = start, enter = 0;
    for (;;){
      const before = chain.next[enter];
      if (!before || before.chain === start) break;
      chain = before.chain; enter = 1-before.end;
    }
    const stroke = { parts: [], verts: [], joints: [], frame: start.frame, closed: start.closed, outer: start.outer };
    const first = chain;
    for (;;){
      const verts = enter === 0 ? chain.verts : chain.verts.slice().reverse();
      stroke.parts.push({ chain, forward: enter === 0 });
      chain.stroke = stroke;
      stroke.outer = stroke.outer && chain.outer;
      for (let i = stroke.verts.length ? 1 : 0; i < verts.length; i++) stroke.verts.push(verts[i]);
      const after = chain.next[1-enter];
      if (!after) break;
      stroke.joints.push(stroke.verts.length-1);
      chain = after.chain; enter = after.end;
      if (chain === first){ stroke.closed = true; break; }
    }
    strokes.push(stroke);
  }
  return strokes;
}

// -> function giving the approximate width, in pixels, of the thinnest area
// touching a grid vertex. Strong settings must not treat a thin line as noise.
function localThickness(labels, w, h, reach){
  const VW = w+1;
  if (reach <= 1) return () => Infinity;
  // distance from every pixel to the nearest pixel of another label
  const dist = new Float32Array(labels.length).fill(1e6);
  const relax = (p, q, d) => {
    const via = labels[q] === labels[p] ? dist[q]+d : d;
    if (via < dist[p]) dist[p] = via;
  };
  for (let p = 0; p < labels.length; p++){
    const x = p % w;
    if (x > 0) relax(p, p-1, 1);
    if (p >= w){ relax(p, p-w, 1); if (x > 0) relax(p, p-w-1, 1.4); if (x < w-1) relax(p, p-w+1, 1.4); }
  }
  for (let p = labels.length-1; p >= 0; p--){
    const x = p % w;
    if (x < w-1) relax(p, p+1, 1);
    if (p+w < labels.length){ relax(p, p+w, 1); if (x < w-1) relax(p, p+w+1, 1.4); if (x > 0) relax(p, p+w-1, 1.4); }
  }
  return v => {
    const vx = v % VW, vy = (v-vx)/VW;
    let thinnest = Infinity;
    for (let j = vy-1; j <= vy; j++) for (let i = vx-1; i <= vx; i++){
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      // climb towards the middle of the area
      let x = i, y = j;
      for (let step = 0; step < reach+1; step++){
        let bx = x, by = y;
        for (let b = Math.max(0, y-1); b <= Math.min(h-1, y+1); b++){
          for (let a = Math.max(0, x-1); a <= Math.min(w-1, x+1); a++){
            if (labels[b*w+a] === labels[y*w+x] && dist[b*w+a] > dist[by*w+bx]){ bx = a; by = b; }
          }
        }
        if (bx === x && by === y) break;
        x = bx; y = by;
      }
      thinnest = Math.min(thinnest, 2*dist[y*w+x]-1);
    }
    return thinnest;
  };
}

// Precomputes what fitting needs: the corners of the pixel path, how far the
// fit may stray at each, and the path as dense points. Positions along a
// stroke are counted in pixel edges; dense points sit every half edge.
function prepareStroke(s, w, allowanceAt){
  const VW = w+1;
  if (s.closed){
    // start at a turn, not in the middle of a straight run
    s.verts.pop();
    const n = s.verts.length;
    let at = 0;
    while (at < n && s.verts[(at+1)%n]-s.verts[at] === s.verts[at]-s.verts[(at-1+n)%n]) at++;
    s.verts = s.verts.slice(at).concat(s.verts.slice(0, at+1));
    s.joints = s.joints.map(j => (j-at+n)%n);
  }
  const verts = s.verts;
  s.length = verts.length-1;
  s.turns = [0]; // positions of the pixel path's corners, and both ends
  for (let i = 1; i < s.length; i++){
    if (verts[i+1]-verts[i] !== verts[i]-verts[i-1]) s.turns.push(i);
  }
  if (!s.closed) s.turns.push(s.length);
  // specks of a few pixels only keep their size if the fit stays close
  const speck = verts[0] === verts[s.length] && s.length <= 12;
  s.allow = s.turns.map(i => s.frame ? 0 : speck ? 0.4 : allowanceAt(verts[i]));

  const total = 2*s.length + (s.closed ? 0 : 1);
  s.rawX = new Float64Array(total); s.rawY = new Float64Array(total);
  for (let h = 0; h < total; h++){
    const a = verts[h >> 1], b = verts[(h+1) >> 1];
    s.rawX[h] = (a%VW + b%VW)/2; s.rawY[h] = (Math.floor(a/VW) + Math.floor(b/VW))/2;
  }
}

// Shapes the given strokes, records where their joints ended up, and returns
// the strokes ending on a joint that moved because of it.
function drawStrokes(strokes, joints, endsAt, w, stray, smooth){
  const VW = w+1, moved = new Set();
  for (const s of strokes){
    drawStroke(s, joints, w, stray, smooth);
    s.changed = true;
    for (const at of s.joints){
      const v = s.verts[at], h = (2*at) % s.X.length, x = s.X[h], y = s.Y[h];
      const old = joints.get(v);
      if (old && Math.hypot(x-old[0], y-old[1]) < 0.005) continue;
      joints.set(v, [x, y]);
      for (const e of endsAt.get(v) || []) moved.add(e);
    }
  }
  return moved;
}

// Computes the final outline as dense points: s.X/s.Y, one per half pixel
// edge, and s.sharp, marking the points that are real corners. Between
// corners the outline is a straight line if that fits, else the smoothest
// curve that stays within the allowance.
function drawStroke(s, joints, w, stray, smooth){
  const VW = w+1, { verts, closed, turns, allow, rawX, rawY } = s, total = rawX.length;
  const X = s.X = rawX.slice(), Y = s.Y = rawY.slice();
  s.sharp = new Uint8Array(total);
  if (s.frame){
    for (const t of turns) s.sharp[2*t] = 1;
    return;
  }
  const place = v => joints.get(v) || [v % VW, Math.floor(v/VW)];
  const wrap = h => closed ? ((h % total)+total) % total : h;

  if (!s.limits){
    // allowance per dense point: that of the stricter neighbouring turn
    s.limits = new Float32Array(total);
    for (let i = 0; i < turns.length; i++){
      const next = i+1 < turns.length ? i+1 : 0, end = next ? 2*turns[next] : total;
      for (let h = 2*turns[i]; h < end; h++) s.limits[h] = Math.min(allow[i], allow[next]);
    }
    turns.forEach((t, i) => { s.limits[2*t] = allow[i]; });
    s.corners = null;
  }
  const smoothPart = (from, count, first, last) => {
    const x = new Float64Array(count), y = new Float64Array(count), lim = new Float64Array(count);
    for (let i = 0; i < count; i++){ const h = wrap(from+i); x[i] = rawX[h]; y[i] = rawY[h]; lim[i] = s.limits[h]; }
    if (first){ [x[0], y[0]] = first; [x[count-1], y[count-1]] = last; }
    smoothSection(x, y, lim, stray, !!first, closed && !first ? total/2 : Infinity);
    return { x, y };
  };
  const firstEnd = closed ? null : place(verts[0]), lastEnd = closed ? null : place(verts[s.length]);

  if (!s.corners) s.corners = findCorners(s, stray);
  if (s.corners.length === 0){
    // smooth the stroke as a whole; a closed one with enough overlap for its
    // seam to vanish
    const pad = closed ? Math.min(2*total, Math.ceil(80*stray)) : 0;
    const whole = smoothPart(-pad, total+2*pad, firstEnd, lastEnd);
    for (let h = 0; h < total; h++){ X[h] = whole.x[h+pad]; Y[h] = whole.y[h+pad]; }
    if (!closed) s.sharp[0] = s.sharp[total-1] = 1;
    return;
  }

  const corners = s.corners.map(c => ({ ...c }));
  if (!closed){
    corners.unshift({ h: 0, x: firstEnd[0], y: firstEnd[1], allow: 0 });
    corners.push({ h: total-1, x: lastEnd[0], y: lastEnd[1], allow: 0 });
  }
  const gapAfter = c => { // half edges to the next corner
    const g = corners[(c+1) % corners.length].h - corners[c].h;
    return closed && g <= 0 ? g+total : g;
  };
  for (let c = 0; c < corners.length - (closed ? 0 : 1); c++){
    const a = corners[c], b = corners[(c+1) % corners.length], m = gapAfter(c);
    s.sharp[a.h] = s.sharp[b.h] = 1;
    // is the straight line from corner to corner good enough?
    const lx = b.x-a.x, ly = b.y-a.y, l = Math.hypot(lx, ly) || 1;
    let straight = l > 0.5, along = 0;
    for (let i = 1; i < m && straight; i++){
      const h = wrap(a.h+i), dx = rawX[h]-a.x, dy = rawY[h]-a.y, t = (dx*lx+dy*ly)/l;
      if (Math.abs(dx*ly-dy*lx)/l > 1.1*Math.min(stray, s.limits[h]) || t < along-1 || t > l+1) straight = false;
      along = Math.max(along, t);
    }
    if (straight && m > 8) straight = lineFit(rawX, rawY, closed, a.h, a.h+m).error < 0.1;
    if (straight || m < 4){
      for (let i = 0; i <= m; i++){ const h = wrap(a.h+i); X[h] = a.x+lx*i/m; Y[h] = a.y+ly*i/m; }
    } else {
      const part = smoothPart(a.h, m+1, [a.x, a.y], [b.x, b.y]);
      for (let i = 0; i <= m; i++){ const h = wrap(a.h+i); X[h] = part.x[i]; Y[h] = part.y[i]; }
    }
  }

  // "corner smoothing" rounds the corners that are left, where both sides
  // face the background
  if (smooth > 0 && s.outer) corners.forEach((corner, c) => {
    if (corner.allow === 0) return;
    const r = Math.floor(Math.min(2*smooth*Math.min(1, corner.allow/0.75), gapAfter(c)/2, gapAfter((c-1+corners.length) % corners.length)/2));
    if (r < 1) return;
    const h = corner.h, i0 = wrap(h-r), i1 = wrap(h+r);
    const ax = X[i0], ay = Y[i0], cx = X[h], cy = Y[h], bx = X[i1], by = Y[i1];
    for (let i = 0; i <= 2*r; i++){
      const t = i/(2*r), g = wrap(h-r+i);
      X[g] = (1-t)*(1-t)*ax + 2*t*(1-t)*cx + t*t*bx;
      Y[g] = (1-t)*(1-t)*ay + 2*t*(1-t)*cy + t*t*by;
    }
    s.sharp[h] = 0;
  });
}

// Real corners of a stroke, as [{ h, x, y, allow }] in order: places where
// the pixel path runs straight on both sides, in clearly different
// directions, and a plain blur of the outline would visibly cut the corner
// off (which it doesn't do to round shapes). The corner goes where the two
// straight lines meet.
function findCorners(s, stray){
  const { closed, turns, allow, rawX, rawY } = s, total = rawX.length;
  const scale = Math.sqrt(stray/0.75), reach = 7*scale;
  const wrap = h => ((h % total)+total) % total;
  // a dot is round, unless it was marked to stay on the pixels
  if (closed && total < 36*scale && allow.every(a => a > 0)) return [];

  const pad = closed ? Math.ceil(40*scale) : 0, n = total+2*pad;
  const bx = new Float64Array(n), by = new Float64Array(n);
  for (let i = 0; i < n; i++){ const h = wrap(i-pad); bx[i] = rawX[h]; by[i] = rawY[h]; }
  const fixed = weights(new Float64Array(n).fill(1), !closed);
  if (n > 4) solveSmooth(bx, by, fixed, new Float64Array(n-3).fill(Math.pow(24*scale/(2*Math.PI), 6)));
  const blurGap = (x, y, h) => {
    let best = Infinity;
    for (let i = Math.max(0, h+pad-10); i <= Math.min(n-1, h+pad+10); i++) best = Math.min(best, Math.hypot(bx[i]-x, by[i]-y));
    return best;
  };

  const found = [];
  turns.forEach((t, i) => {
    if (!closed && (i === 0 || i === turns.length-1)) return;
    const h = 2*t, x = rawX[h], y = rawY[h];
    if (allow[i] === 0){ found.push({ h, x, y, allow: 0, error: -1 }); return; }
    const A = lineFit(rawX, rawY, closed, h-reach, h), B = lineFit(rawX, rawY, closed, h, h+reach);
    const turn = A.dx*B.dy - A.dy*B.dx;
    if (Math.max(A.error, B.error) > 0.13 || Math.abs(Math.atan2(turn, A.dx*B.dx + A.dy*B.dy)) < 0.65) return;
    const u = Math.abs(turn) > 0.1 ? ((B.x-A.x)*B.dy - (B.y-A.y)*B.dx)/turn : 0; // no meeting point at a U-turn
    let mx = u ? A.x+A.dx*u-x : 0, my = u ? A.y+A.dy*u-y : 0;
    const shift = Math.hypot(mx, my), max = Math.min(allow[i], stray)*1.5;
    if (shift > max){ mx *= max/shift; my *= max/shift; }
    if (blurGap(x+mx, y+my, h) < s.cornerGap*scale) return;
    found.push({ h, x: x+mx, y: y+my, allow: allow[i], error: A.error+B.error+0.01*shift });
  });
  // Several turns of the staircase can qualify around one corner: keep the
  // best. If two are equally good it is a bevel, which is better off smooth.
  const distance = (a, b) => { const d = Math.abs(a.h-b.h); return closed ? Math.min(d, total-d) : d; };
  return found.filter(c => c.allow === 0 || !found.some(o =>
    o !== c && distance(o, c) < reach*0.8 && o.error < c.error+1e-6));
}

// best-fit line through the dense points a..b: a point on it, its direction
// (from a to b) and the mean squared distance to it
function lineFit(X, Y, closed, a, b){
  const total = X.length;
  a = Math.ceil(a); b = Math.floor(b);
  if (!closed){ a = Math.max(0, a); b = Math.min(total-1, b); }
  const wrap = h => ((h % total)+total) % total, first = wrap(a), last = wrap(b);
  let n = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0;
  for (let i = a; i <= b; i++){
    const h = wrap(i), x = X[h]-X[first], y = Y[h]-Y[first];
    n++; mx += x; my += y; xx += x*x; xy += x*y; yy += y*y;
  }
  mx /= n; my /= n; xx = xx/n-mx*mx; xy = xy/n-mx*my; yy = yy/n-my*my;
  const angle = Math.atan2(2*xy, xx-yy)/2;
  let dx = Math.cos(angle), dy = Math.sin(angle);
  if (dx*(X[last]-X[first]) + dy*(Y[last]-Y[first]) < 0){ dx = -dx; dy = -dy; }
  return { x: mx+X[first], y: my+Y[first], dx, dy, error: Math.max(0, (xx+yy)/2 - Math.sqrt((xx-yy)*(xx-yy)/4 + xy*xy)) };
}

// Replaces a point list by the smoothest curve near it: least squares with a
// penalty on changes in curvature, so lines and circles pass unchanged while
// the staircase disappears. Wherever the result strays further than `limits`
// allows, the penalty is lowered locally and the fit repeated.
// `loop`: half the length of the closed outline this is part of, if any.
function smoothSection(x, y, limits, stray, pinEnds, loop){
  const n = x.length;
  const scale = stray/0.75;
  if (n < 5) return;
  // up to half of a closed loop, or it would shrink
  const widest = Math.min(54*Math.pow(scale, 0.35), pinEnds ? 3*n : n, loop);

  // Pixel edges run 1.41 times too long on diagonals, so first get a rough
  // outline to measure real distances with, then fit points spaced evenly
  // along that.
  const u = x.slice(), v = y.slice();
  solveSmooth(u, v, weights(limits, pinEnds), new Float64Array(n-3).fill(Math.pow(Math.min(widest, 14*scale)/(2*Math.PI), 6)));
  const dist = new Float64Array(n);
  for (let i = 1; i < n; i++) dist[i] = dist[i-1] + Math.max(0.02, Math.hypot(u[i]-u[i-1], v[i]-v[i-1]));
  const m = Math.max(5, Math.ceil(dist[n-1]/0.45)+1), gap = dist[n-1]/(m-1);
  const ex = new Float64Array(m), ey = new Float64Array(m), el = new Float64Array(m);
  for (let i = 0, j = 0; i < m; i++){
    const d = i*gap;
    while (j < n-2 && dist[j+1] < d) j++;
    const t = Math.max(0, Math.min(1, (d-dist[j])/(dist[j+1]-dist[j])));
    ex[i] = x[j]+(x[j+1]-x[j])*t; ey[i] = y[j]+(y[j+1]-y[j])*t;
    el[i] = Math.min(limits[j], limits[j+1]);
  }

  const stiff = new Float64Array(m-3).fill(Math.pow(widest/(2*Math.PI), 6));
  const weight = weights(el, pinEnds), near = 3+Math.ceil(4*scale);
  let fx, fy;
  const solve = stiffness => {
    const px = ex.slice(), py = ey.slice();
    solveSmooth(px, py, weight, stiffness);
    return [px, py];
  };
  // divides `values` by 6 around every point that strayed too far
  const relax = (px, py, values, least) => {
    let strayed = false, until = 0;
    for (let i = 0; i < m; i++){
      if (Math.hypot(px[i]-ex[i], py[i]-ey[i]) <= Math.max(el[i], 0.01)) continue;
      strayed = true;
      for (let r = Math.max(until, i-near); r <= Math.min(m-4, i+near-3); r++) values[r] = Math.max(least, values[r]/6);
      until = Math.max(until, i+near-2);
    }
    return strayed;
  };
  for (let round = 0; round < 14; round++){
    [fx, fy] = solve(stiff);
    if (!relax(fx, fy, stiff, 0)) break;
  }

  // Once it fits, let the curvature change in few places instead of a bit
  // everywhere: straight sides stay straight right up to a rounded corner.
  if (loop >= 24 && m >= 24){
    const boost = new Float64Array(m-3).fill(300), jerk = new Float64Array(m-3);
    let px = fx, py = fy;
    for (let round = 0; round < 7; round++){
      let mean = 0;
      for (let r = 0; r < m-3; r++){
        jerk[r] = Math.hypot(px[r]-3*px[r+1]+3*px[r+2]-px[r+3], py[r]-3*py[r+1]+3*py[r+2]-py[r+3]);
        mean += jerk[r]/(m-3);
      }
      if (mean < 1e-9) break; // already a perfect line
      [px, py] = solve(stiff.map((k, r) => k*Math.max(0.1, Math.min(boost[r], mean/(jerk[r]+mean*0.002)))));
      if (!relax(px, py, boost, 1)){ fx = px; fy = py; }
    }
  }
  for (let i = 0; i < n; i++){
    const p = Math.min(m-1, dist[i]/gap), j = Math.min(m-2, Math.floor(p)), t = p-j;
    x[i] = fx[j]+(fx[j+1]-fx[j])*t; y[i] = fy[j]+(fy[j+1]-fy[j])*t;
  }
}

// how strongly each point holds on to its place: fixed ones (nearly) fully
function weights(limits, pinEnds){
  const weight = new Float64Array(limits.length);
  for (let i = 0; i < weight.length; i++) weight[i] = limits[i] === 0 ? 1e8 : 1;
  if (pinEnds) weight[0] = weight[weight.length-1] = 1e8;
  return weight;
}

// Solves (weight + D'*stiff*D) u = weight*x in place, for both coordinates,
// with D the third difference. The matrix is symmetric with three side
// diagonals; LDL' factorization takes time proportional to the length.
function solveSmooth(u, v, weight, stiff){
  const n = u.length;
  const d0 = weight.slice(), d1 = new Float64Array(n), d2 = new Float64Array(n), d3 = new Float64Array(n);
  for (let i = 0; i < n; i++){ u[i] *= weight[i]; v[i] *= weight[i]; }
  for (let r = 0; r < n-3; r++){
    const k = stiff[r];
    d0[r] += k; d0[r+1] += 9*k; d0[r+2] += 9*k; d0[r+3] += k;
    d1[r] -= 3*k; d1[r+1] -= 9*k; d1[r+2] -= 3*k;
    d2[r] += 3*k; d2[r+1] += 3*k;
    d3[r] -= k;
  }
  for (let i = 0; i < n; i++){
    const p = d0[i], a = d1[i]/p, b = d2[i]/p, c = d3[i]/p;
    if (i+1 < n){ d0[i+1] -= a*d1[i]; d1[i+1] -= a*d2[i]; d2[i+1] -= a*d3[i]; u[i+1] -= a*u[i]; v[i+1] -= a*v[i]; }
    if (i+2 < n){ d0[i+2] -= b*d2[i]; d1[i+2] -= b*d3[i]; u[i+2] -= b*u[i]; v[i+2] -= b*v[i]; }
    if (i+3 < n){ d0[i+3] -= c*d3[i]; u[i+3] -= c*u[i]; v[i+3] -= c*v[i]; }
    d1[i] = a; d2[i] = b; d3[i] = c; u[i] /= p; v[i] /= p;
  }
  for (let i = n-2; i >= 0; i--){
    let su = d1[i]*u[i+1], sv = d1[i]*v[i+1];
    if (i+2 < n){ su += d2[i]*u[i+2]; sv += d2[i]*v[i+2]; }
    if (i+3 < n){ su += d3[i]*u[i+3]; sv += d3[i]*v[i+3]; }
    u[i] -= su; v[i] -= sv;
  }
}

function pointOnSegment(s, t){
  const r = 1-t;
  if (s.length === 4) return [s[0]*r+s[2]*t, s[1]*r+s[3]*t];
  const a = r*r*r, b = 3*r*r*t, c = 3*r*t*t, d = t*t*t;
  return [a*s[0]+b*s[2]+c*s[4]+d*s[6], a*s[1]+b*s[3]+c*s[5]+d*s[7]];
}

// Hands every chain its piece of the stroke as a few lines and cubic curves:
// chain.segs (rounded to what the SVG stores), plus the same thing flattened
// as chain.points with chain.at, the stroke position of each point.
function cutStrokeIntoChains(s, joints, w, size){
  const VW = w+1, total = s.X.length;
  // small canvases get printed or shown larger, so they need finer steps
  const digits = size < 100 ? 1000 : 100, flatness = Math.min(0.02, size/20000), accuracy = Math.min(0.06, size/6000);
  const round = v => Math.round(v*digits)/digits;
  const place = v => joints.get(v) || [v % VW, Math.floor(v/VW)];
  s.parts.forEach(({ chain, forward }, k) => {
    let from = 0, to = 2*s.length;
    if (s.closed && s.joints.length){
      from = 2*s.joints[(k-1+s.joints.length) % s.joints.length]; to = 2*s.joints[k];
      if (to <= from) to += total;
    } else {
      if (k > 0) from = 2*s.joints[k-1];
      if (k < s.joints.length) to = 2*s.joints[k];
    }
    const n = to-from+1, pts = new Array(n), sharp = new Array(n);
    for (let i = 0; i < n; i++){
      const h = (from+i) % total;
      pts[i] = [s.X[h], s.Y[h]]; sharp[i] = s.sharp[h] === 1;
    }
    const verts = chain.verts;
    if (!chain.closed){
      const ends = [place(verts[0]), place(verts[verts.length-1])];
      if (!forward) ends.reverse();
      pts[0] = ends[0]; pts[n-1] = ends[1];
    }
    // direction of the outline at a point, looking both ways or only one
    const direction = (i, side) => {
      const inside = q => chain.closed ? ((q % (n-1)) + n-1) % (n-1) : Math.max(0, Math.min(n-1, q));
      const smoothEnd = (i === 0 || i === n-1) && !sharp[i];
      let a = i-2, b = i+2;
      if (sharp[i] || (smoothEnd && !chain.closed)){
        // a joint lies on a smooth stroke: use the stroke's points beyond it
        if (smoothEnd){
          const h0 = ((from+i-2) % total + total) % total, h1 = (from+i+2) % total;
          if (s.closed || (from+i-2 >= 0 && from+i+2 < total)) return unit(s.X[h1]-s.X[h0], s.Y[h1]-s.Y[h0]);
        }
        if (side > 0) a = i; else b = i;
      }
      const p = pts[inside(a)], q = pts[inside(b)];
      return unit(q[0]-p[0], q[1]-p[1]);
    };

    let segs = [], spans = [];
    let start = 0;
    for (let i = 1; i < n; i++){
      if (i < n-1 && !sharp[i]) continue;
      fitCubics(pts, start, i, direction, accuracy, (seg, a, b) => { segs.push(seg.map(round)); spans.push([(from+a)/2, (from+b)/2]); });
      start = i;
    }
    if (!forward){ segs = segs.reverse().map(reverseSegment); spans = spans.reverse().map(([a, b]) => [b, a]); }

    chain.segs = []; chain.points = [[segs[0][0], segs[0][1]]]; chain.at = [spans[0][0]];
    segs.forEach((seg, i) => {
      const m = seg.length;
      if (seg[0] === seg[m-2] && seg[1] === seg[m-1] && (segs.length > 1)) return;
      chain.segs.push(seg);
      let steps = 1;
      if (m === 8){
        const bend = Math.max(Math.hypot(seg[0]-2*seg[2]+seg[4], seg[1]-2*seg[3]+seg[5]), Math.hypot(seg[2]-2*seg[4]+seg[6], seg[3]-2*seg[5]+seg[7]));
        steps = Math.max(1, Math.min(24, Math.ceil(Math.sqrt(bend*0.75/flatness))));
      }
      for (let q = 1; q <= steps; q++){
        chain.points.push(q === steps ? [seg[m-2], seg[m-1]] : pointOnSegment(seg, q/steps));
        chain.at.push(spans[i][0]+(spans[i][1]-spans[i][0])*q/steps);
      }
    });
    if (chain.segs.length === 0){ chain.segs = [segs[0]]; chain.points.push([segs[0][0], segs[0][1]]); chain.at.push(spans[0][1]); }
  });
}

function unit(x, y){
  const l = Math.hypot(x, y) || 1;
  return [x/l, y/l];
}

// Covers the dense points i0..i1 with as few lines/cubics as possible, each
// as long as it can be while staying on the points.
function fitCubics(pts, i0, i1, direction, accuracy, emit){
  while (i0 < i1){
    const t0 = direction(i0, 1);
    let good = null, lo = i0, hi = i1, step = Math.min(i1-i0, 16);
    for (;;){
      const j = Math.min(i1, i0+step);
      const seg = fitCubic(pts, i0, j, t0, direction(j, -1), accuracy);
      if (!seg){ hi = j; break; }
      good = seg; lo = j;
      if (j === i1){ hi = j; break; }
      step *= 2;
    }
    while (hi-lo > Math.max(1, (hi-i0) >> 4) || (!good && hi-lo > 1)){
      const j = (lo+hi) >> 1;
      const seg = fitCubic(pts, i0, j, t0, direction(j, -1), accuracy);
      if (seg){ good = seg; lo = j; } else hi = j;
    }
    if (!good){ lo = i0+1; good = [...pts[i0], ...pts[lo]]; }
    emit(good, i0, lo);
    i0 = lo;
  }
}

// best cubic through points i..j with given end directions, or a plain line
// if that is enough, or null if it can't stay within `accuracy`
function fitCubic(pts, i, j, t0, t1, accuracy){
  const [x0, y0] = pts[i], [x3, y3] = pts[j], n = j-i;
  const chord = Math.hypot(x3-x0, y3-y0);
  if (chord > 1e-9){
    let straight = true;
    for (let k = i+1; k < j && straight; k++){
      const d = ((x3-x0)*(pts[k][1]-y0) - (y3-y0)*(pts[k][0]-x0))/chord;
      const along = ((x3-x0)*(pts[k][0]-x0) + (y3-y0)*(pts[k][1]-y0))/chord;
      if (Math.abs(d) > accuracy/3 || along < -0.02 || along > chord+0.02) straight = false;
    }
    if (straight) return [x0, y0, x3, y3];
  }
  if (n < 2) return [x0, y0, x3, y3];
  const T = new Float64Array(n+1);
  for (let k = 1; k <= n; k++) T[k] = T[k-1] + Math.hypot(pts[i+k][0]-pts[i+k-1][0], pts[i+k][1]-pts[i+k-1][1]);
  const len = T[n];
  if (len < 1e-9) return [x0, y0, x3, y3];
  for (let k = 1; k <= n; k++) T[k] /= len;

  for (let pass = 0; pass < 3; pass++){
    // least squares for the two handle lengths a and b
    let c00 = 0, c01 = 0, c11 = 0, r0 = 0, r1 = 0;
    const dot = t0[0]*t1[0] + t0[1]*t1[1];
    for (let k = 1; k < n; k++){
      const t = T[k], u = 1-t, b0 = u*u*u, b1 = 3*u*u*t, b2 = 3*u*t*t, b3 = t*t*t;
      const ex = pts[i+k][0] - (b0+b1)*x0 - (b2+b3)*x3, ey = pts[i+k][1] - (b0+b1)*y0 - (b2+b3)*y3;
      c00 += b1*b1; c01 -= b1*b2*dot; c11 += b2*b2;
      r0 += b1*(ex*t0[0]+ey*t0[1]); r1 -= b2*(ex*t1[0]+ey*t1[1]);
    }
    const det = c00*c11 - c01*c01;
    let a = det > 1e-12 ? (r0*c11 - r1*c01)/det : 0, b = det > 1e-12 ? (c00*r1 - c01*r0)/det : 0;
    if (!(a > len*0.02 && b > len*0.02 && a < len*1.5 && b < len*1.5)) a = b = len/3;
    const seg = [x0, y0, x0+t0[0]*a, y0+t0[1]*a, x3-t1[0]*b, y3-t1[1]*b, x3, y3];
    let worst = 0;
    for (let k = 1; k < n; k++){
      const p = pointOnSegment(seg, T[k]);
      worst = Math.max(worst, Math.hypot(p[0]-pts[i+k][0], p[1]-pts[i+k][1]));
    }
    if (worst <= accuracy) return seg;
    if (worst > accuracy*12 || pass === 2) return null;
    // move each point's parameter to the nearest place on the curve
    for (let k = 1; k < n; k++){
      const t = T[k], u = 1-t, p = pointOnSegment(seg, t);
      const dx = 3*(u*u*(seg[2]-seg[0]) + 2*u*t*(seg[4]-seg[2]) + t*t*(seg[6]-seg[4]));
      const dy = 3*(u*u*(seg[3]-seg[1]) + 2*u*t*(seg[5]-seg[3]) + t*t*(seg[7]-seg[5]));
      const l = dx*dx+dy*dy;
      if (l > 1e-12) T[k] = Math.max(0, Math.min(1, t - ((p[0]-pts[i+k][0])*dx + (p[1]-pts[i+k][1])*dy)/l));
    }
  }
  return null;
}

// -> [[chain, position], ...] for every spot where fitted chains touch or
// cross anywhere but at a shared end
function findClashes(chains, w, h){
  // cut everything into short pieces and sort those into 1px cells
  const px = [], owner = [], where = [];
  chains.forEach((chain, c) => {
    const pts = chain.points;
    for (let i = 0; i+1 < pts.length; i++){
      const [x0,y0] = pts[i], [x1,y1] = pts[i+1];
      const n = Math.max(1, Math.ceil(Math.hypot(x1-x0, y1-y0)/1.5));
      for (let j = 0; j < n; j++){
        const a = j/n, b = (j+1)/n;
        px.push(x0+(x1-x0)*a, y0+(y1-y0)*a, j+1 === n ? x1 : x0+(x1-x0)*b, j+1 === n ? y1 : y0+(y1-y0)*b);
        owner.push(c);
        where.push(chain.at[i]+(chain.at[i+1]-chain.at[i])*(a+b)/2);
      }
    }
  });
  const count = owner.length, W = w+5, H = h+5;
  const cell = v => Math.floor(v)+2;
  const clampX = v => Math.max(0, Math.min(W-1, v)), clampY = v => Math.max(0, Math.min(H-1, v));
  const starts = new Uint32Array(W*H+1);
  const eachCell = (i, fn) => {
    const o = i*4;
    const xa = clampX(cell(Math.min(px[o], px[o+2]))), xb = clampX(cell(Math.max(px[o], px[o+2])));
    const ya = clampY(cell(Math.min(px[o+1], px[o+3]))), yb = clampY(cell(Math.max(px[o+1], px[o+3])));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) fn(y*W+x);
  };
  for (let i = 0; i < count; i++) eachCell(i, c => { starts[c+1]++; });
  for (let c = 0; c < W*H; c++) starts[c+1] += starts[c];
  const fill = starts.slice(), items = new Uint32Array(starts[W*H]);
  for (let i = 0; i < count; i++) eachCell(i, c => { items[fill[c]++] = i; });

  const turn = (ax, ay, bx, by, cx, cy) => (bx-ax)*(cy-ay) - (by-ay)*(cx-ax);
  const clash = (i, j) => {
    const a = i*4, b = j*4;
    const ax = px[a], ay = px[a+1], bx = px[a+2], by = px[a+3], cx = px[b], cy = px[b+1], dx = px[b+2], dy = px[b+3];
    if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx) ||
        Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) return false;
    const same = (x0, y0, x1, y1) => x0 === x1 && y0 === y1;
    // meeting at a shared end is fine, lying on top of each other isn't
    const overlap = (sx, sy, x0, y0, x1, y1) => {
      const ux = x0-sx, uy = y0-sy, vx = x1-sx, vy = y1-sy;
      return ux*vx+uy*vy > 0 && Math.abs(ux*vy-uy*vx) < 1e-6;
    };
    if (same(ax, ay, cx, cy)) return overlap(ax, ay, bx, by, dx, dy);
    if (same(ax, ay, dx, dy)) return overlap(ax, ay, bx, by, cx, cy);
    if (same(bx, by, cx, cy)) return overlap(bx, by, ax, ay, dx, dy);
    if (same(bx, by, dx, dy)) return overlap(bx, by, ax, ay, cx, cy);
    const t1 = turn(ax, ay, bx, by, cx, cy), t2 = turn(ax, ay, bx, by, dx, dy);
    const t3 = turn(cx, cy, dx, dy, ax, ay), t4 = turn(cx, cy, dx, dy, bx, by);
    return t1*t2 <= 0 && t3*t4 <= 0;
  };
  const found = [];
  for (let c = 0; c < W*H; c++){
    for (let s = starts[c]; s < starts[c+1]; s++){
      const i = items[s];
      for (let t = s+1; t < starts[c+1]; t++){
        const j = items[t];
        if (clash(i, j)) found.push([chains[owner[i]], where[i]], [chains[owner[j]], where[j]]);
      }
    }
  }
  return found;
}

// Lowers the allowance around a clash (position -1: along the whole chain).
// Returns the strokes that have to be fitted again.
function tighten(chain, at, stray, round, jointOwner){
  const changed = [];
  const squeeze = (s, near) => {
    if (s.frame) return;
    const reach = round > 12 ? Infinity : 2+2*stray, { turns, allow } = s;
    let touched = false;
    for (let i = 0; i < turns.length; i++){
      // a turn counts as near if the runs next to it are
      const before = i > 0 ? turns[i-1] : 0, after = i+1 < turns.length ? turns[i+1] : s.length;
      const d = near === null ? 0 : after < near ? near-turns[i] : before > near ? turns[i]-near : 0;
      if (d > reach || allow[i] === 0) continue;
      allow[i] = round > 8 ? 0 : allow[i] > 0.75 ? Math.max(0.75, allow[i]/2) : allow[i] > 0.3 ? allow[i]*0.8 : 0;
      touched = true;
    }
    if (touched){ s.limits = null; changed.push(s); }
  };
  squeeze(chain.stroke, at === -1 ? null : at);
  if (changed.length === 0){
    // already at the pixel edge: the stroke this one ends on has to give way
    for (const v of [chain.verts[0], chain.verts[chain.verts.length-1]]){
      const o = jointOwner.get(v);
      if (o) squeeze(o.stroke, o.at);
    }
  }
  return changed;
}

export { fitCurves };
