import { sqDist } from '../core/palette.js';
import { labelRegions } from './tracer.js';

// Pixel art is often enlarged, so that each original pixel is a block of
// many. If this image is one of those, returns its picture at one pixel per
// block, { w, h, data }, else null. The blocks have to be square, on a
// regular grid, and form actual staircases (a plain logo whose edges happen
// to be multiples of 10 is not pixel art).
function readPixelBlocks(img, maxDim){
  const W = img.width, H = img.height;
  if (Math.max(W, H) > 4096 || Math.min(W, H) < 16) return null;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, W, H).data;
  const differ = (p, q) => {
    p *= 4; q *= 4;
    const a = px[p+3], b = px[q+3];
    return Math.abs(px[p]*a-px[q]*b) + Math.abs(px[p+1]*a-px[q+1]*b) + Math.abs(px[p+2]*a-px[q+2]*b) + 255*Math.abs(a-b) > 60*255;
  };
  // how many color changes there are at every column / row boundary
  const cols = new Float64Array(W), rows = new Float64Array(H);
  let across = 0, down = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){
    const p = y*W+x;
    if (x > 0 && differ(p, p-1)){ cols[x]++; across++; }
    if (y > 0 && differ(p, p-W)){ rows[y]++; down++; }
  }
  if (!across || !down) return null;
  // the offset of the grid with this block size, if nearly all changes are on it
  const offsetOf = (counts, total, size) => {
    const sums = new Float64Array(size);
    counts.forEach((c, i) => { sums[i % size] += c; });
    const best = sums.indexOf(Math.max(...sums));
    return sums[best] >= 0.93*total ? best : -1;
  };
  for (let size = Math.floor(Math.min(W, H)/6); size >= 2; size--){
    const ox = offsetOf(cols, across, size), oy = offsetOf(rows, down, size);
    if (ox < 0 || oy < 0) continue;
    // a partial block at the border counts if at least half of it is there
    const x0 = ox*2 >= size ? ox-size : ox, y0 = oy*2 >= size ? oy-size : oy;
    const w = Math.round((W-x0)/size), h = Math.round((H-y0)/size);
    if (Math.max(w, h) > maxDim) return null;
    const from = (i, o, max) => Math.max(0, Math.min(max-1, o + i*size + (size >> 1)));
    const source = new Int32Array(w*h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) source[y*w+x] = from(y, y0, H)*W + from(x, x0, W);
    let runs = 0, single = 0;
    const countRuns = (lines, length, changes) => {
      for (let i = 1; i < lines; i++) for (let j = 0, run = 0; j <= length; j++){
        if (j < length && changes(i, j)){ run++; continue; }
        if (run){ runs++; if (run === 1) single++; }
        run = 0;
      }
    };
    countRuns(w, h, (x, y) => differ(source[y*w+x], source[y*w+x-1]));
    countRuns(h, w, (y, x) => differ(source[y*w+x], source[y*w+x-w]));
    if (single < 0.2*runs) return null;
    const data = new Uint8ClampedArray(w*h*4);
    source.forEach((p, i) => { for (let c = 0; c < 4; c++) data[i*4+c] = px[p*4+c]; });
    return { w, h, data };
  }
  return null;
}

// Tidies the label map before fitting, since curves can only be as clean as
// the areas they go around. Returns a new map; -1 is still background.
function cleanLabels(labels, palette, data, w, h, strength, isPixelArt){
  // in pixel art every pixel is there on purpose: no blur, no specks
  const out = isPixelArt ? Int32Array.from(labels) : absorbEdgeBlur(labels, palette, data, w, h, strength < 4 ? 2 : 3);
  joinDiagonals(out, palette, data, w, h);
  if (!isPixelArt) dropSpecks(out, palette, w, h, strength);
  return out;
}

// Antialiased edges leave a thin rim whose color is a mix of the two areas
// it separates. Pixels of such a rim go to whichever of the two they are
// closer to. "Thin" = not part of any block x block square of one label.
function absorbEdgeBlur(labels, palette, data, w, h, block){
  const inSquares = size => {
    const mask = new Uint8Array(labels.length);
    for (let y = 0; y + size <= h; y++){
      for (let x = 0; x + size <= w; x++){
        const c = labels[y*w+x];
        let same = true;
        for (let j = 0; j < size && same; j++){
          for (let i = 0; i < size; i++) if (labels[(y+j)*w+x+i] !== c){ same = false; break; }
        }
        if (same) for (let j = 0; j < size; j++) mask.fill(1, (y+j)*w+x, (y+j)*w+x+size);
      }
    }
    return mask;
  };
  const solid = inSquares(2), thick = block === 2 ? solid : inSquares(block);
  // is color c roughly on the straight line between a and b?
  const isMix = (c, a, b) => {
    const ab = sqDist(a, b);
    if (ab === 0) return false;
    const t = ((c[0]-a[0])*(b[0]-a[0]) + (c[1]-a[1])*(b[1]-a[1]) + (c[2]-a[2])*(b[2]-a[2])) / ab;
    if (t < 0 || t > 1) return false;
    const on = [a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1]), a[2]+t*(b[2]-a[2])];
    return sqDist(c, on) < 0.06*ab;
  };
  // Colors that mostly appear as solid areas are real, so a thin part that
  // matches one well is a thin part of the drawing, not blur.
  const count = new Uint32Array(palette.length), inSolid = new Uint32Array(palette.length);
  for (let p = 0; p < labels.length; p++) if (labels[p] !== -1){ count[labels[p]]++; inSolid[labels[p]] += solid[p]; }

  const out = Int32Array.from(labels);
  const near = [];
  for (let p = 0; p < labels.length; p++){
    const c = labels[p];
    if (c === -1 || thick[p]) continue;
    const pixel = [data[p*4], data[p*4+1], data[p*4+2]];
    if (inSolid[c] > 0.5*count[c] && sqDist(pixel, palette[c]) < 300) continue;
    const x = p % w, y = (p-x)/w;
    near.length = 0;
    for (let j = Math.max(0, y-block); j <= Math.min(h-1, y+block); j++){
      for (let i = Math.max(0, x-block); i <= Math.min(w-1, x+block); i++){
        const l = labels[j*w+i];
        if (l !== -1 && l !== c && solid[j*w+i] && !near.includes(l)) near.push(l);
      }
    }
    let best = -1, bestD = Infinity;
    for (let a = 0; a < near.length; a++){
      for (let b = a+1; b < near.length; b++){
        if (!isMix(pixel, palette[near[a]], palette[near[b]])) continue;
        for (const l of [near[a], near[b]]){
          const d = sqDist(pixel, palette[l]);
          if (d < bestD){ bestD = d; best = l; }
        }
      }
    }
    if (best !== -1) out[p] = best;
  }
  return out;
}

// gives areas smaller than `minArea` pixels to the larger neighbour with the
// most similar color (in place)
function dropSpecks(labels, palette, w, h, minArea){
  if (minArea <= 1) return;
  for (let pass = 0; pass < 3; pass++){
    // background counts as an area here too, so pinholes get filled
    const region = labelRegions(labels.map(l => l === -1 ? palette.length : l), w, h);
    const size = [];
    for (const r of region) size[r] = (size[r] || 0) + 1;
    const choice = new Map(); // region -> { gap, label }
    const consider = (p, q) => {
      const r = region[p], o = region[q];
      if (o === r || size[o] < size[r] || (size[o] === size[r] && o < r)) return;
      const a = labels[p], b = labels[q];
      const gap = a === -1 || b === -1 ? 1e6 : sqDist(palette[a], palette[b]);
      if (!choice.has(r) || gap < choice.get(r).gap) choice.set(r, { gap, label: b });
    };
    for (let p = 0; p < labels.length; p++){
      if (size[region[p]] >= minArea) continue;
      const x = p % w;
      if (x > 0) consider(p, p-1);
      if (x < w-1) consider(p, p+1);
      if (p >= w) consider(p, p-w);
      if (p+w < labels.length) consider(p, p+w);
    }
    if (choice.size === 0) return;
    for (let p = 0; p < labels.length; p++){
      if (choice.has(region[p])) labels[p] = choice.get(region[p]).label;
    }
  }
}

// Where two pixels of one label touch only at a corner, one of the other two
// pixels is recolored so the shape is properly connected there: a one pixel
// wide diagonal line becomes a line instead of a string of beads. The pixel
// is always taken from the largest area around, never from a small detail.
function joinDiagonals(labels, palette, data, w, h){
  const SPARE = 8; // areas smaller than this don't give up pixels
  const colorGap = (p, l) => l === -1 ? 0 : sqDist([data[p*4], data[p*4+1], data[p*4+2]], palette[l]);
  for (let pass = 0; pass < 3; pass++){
    const region = labelRegions(labels.map(l => l === -1 ? palette.length : l), w, h);
    const size = [];
    for (const r of region) size[r] = (size[r] || 0) + 1;
    let changed = false;
    for (let y = 0; y+1 < h; y++){
      for (let x = 0; x+1 < w; x++){
        const tl = y*w+x, tr = tl+1, bl = tl+w, br = bl+1;
        const A = labels[tl], B = labels[tr], C = labels[bl], D = labels[br];
        const main = A === D, anti = B === C;
        if ((!main && !anti) || A === B || A === C || B === D) continue;
        let best = null;
        const offer = (p, to) => {
          const area = size[region[p]], gap = colorGap(p, to);
          if (area < SPARE || (best && (area < best.area || (area === best.area && gap >= best.gap)))) return;
          best = { p, to, area, gap };
        };
        // background never cuts through between two different colors
        if (main && (A !== -1 || anti)){ offer(tr, A); offer(bl, A); }
        if (anti && (B !== -1 || main)){ offer(tl, B); offer(br, B); }
        if (!best) continue;
        labels[best.p] = best.to;
        changed = true;
      }
    }
    if (!changed) break;
  }
}

export { readPixelBlocks, cleanLabels, absorbEdgeBlur, dropSpecks, joinDiagonals };
