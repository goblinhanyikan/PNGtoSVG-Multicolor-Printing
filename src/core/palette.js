// --- k-means++ style palette extraction ---
// Works on a weighted histogram of every opaque pixel, not a sample, so a
// thin or small area can't be skipped. The random source is seeded, so the
// same image and settings always give the same palette.
function extractPalette(data, isOpaque, k){
  const colors = colorHistogram(data, isOpaque);
  if (colors.length <= k) return colors.map(c => [c[0], c[1], c[2]]);

  const random = seededRandom(1);
  let best = null, bestError = Infinity;
  for (let attempt = 0; attempt < 4; attempt++){
    const { centroids, error } = kMeans(colors, k, random);
    if (error < bestError){ bestError = error; best = centroids; }
  }
  return best.map(c => c.map(Math.round));
}

// -> [[r, g, b, pixelCount], ...]: exact colors when there are few enough,
// otherwise the averages of 32x32x32 color bins
function colorHistogram(data, isOpaque){
  const MAX_EXACT = 4096;
  const exact = new Map();
  for (let i = 0; i < isOpaque.length && exact.size <= MAX_EXACT; i++){
    if (!isOpaque[i]) continue;
    const rgb = (data[i*4] << 16) | (data[i*4+1] << 8) | data[i*4+2];
    exact.set(rgb, (exact.get(rgb) || 0) + 1);
  }
  if (exact.size <= MAX_EXACT){
    return [...exact].map(([rgb, count]) => [rgb >> 16, (rgb >> 8) & 255, rgb & 255, count]);
  }
  const sums = new Float64Array(32768 * 4);
  for (let i = 0; i < isOpaque.length; i++){
    if (!isOpaque[i]) continue;
    const r = data[i*4], g = data[i*4+1], b = data[i*4+2];
    const bin = (((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)) * 4;
    sums[bin] += r; sums[bin+1] += g; sums[bin+2] += b; sums[bin+3]++;
  }
  const out = [];
  for (let bin = 0; bin < sums.length; bin += 4){
    const count = sums[bin+3];
    if (count) out.push([sums[bin]/count, sums[bin+1]/count, sums[bin+2]/count, count]);
  }
  return out;
}

// small seeded generator (mulberry32), returns floats in [0, 1)
function seededRandom(seed){
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function kMeans(colors, k, random){
  // k-means++ seeding: each next center is picked with probability
  // proportional to (pixel count x squared distance to nearest center)
  const minDist = new Float64Array(colors.length).fill(1);
  const centroids = [];
  while (centroids.length < k){
    let sum = 0;
    for (let i = 0; i < colors.length; i++) sum += minDist[i] * colors[i][3];
    if (sum === 0) break;
    let r = random() * sum, pick = -1;
    for (let i = 0; i < colors.length; i++){
      const weight = minDist[i] * colors[i][3];
      if (weight === 0) continue;
      pick = i;
      r -= weight;
      if (r <= 0) break;
    }
    const c = colors[pick].slice(0, 3);
    for (let i = 0; i < colors.length; i++){
      const d = sqDist(colors[i], c);
      if (centroids.length === 0 || d < minDist[i]) minDist[i] = d;
    }
    centroids.push(c);
  }

  for (let iter = 0; iter < 12; iter++){
    const sums = centroids.map(() => [0,0,0,0]);
    for (const p of colors){
      const s = sums[nearestColor(centroids, p[0], p[1], p[2])];
      s[0] += p[0]*p[3]; s[1] += p[1]*p[3]; s[2] += p[2]*p[3]; s[3] += p[3];
    }
    let moved = 0;
    sums.forEach((s, c) => {
      if (s[3] === 0) return;
      const next = [s[0]/s[3], s[1]/s[3], s[2]/s[3]];
      moved = Math.max(moved, sqDist(next, centroids[c]));
      centroids[c] = next;
    });
    if (moved < 0.01) break;
  }

  let error = 0;
  for (const p of colors) error += sqDist(p, centroids[nearestColor(centroids, p[0], p[1], p[2])]) * p[3];
  return { centroids, error };
}

function sqDist(a,b){
  const dr=a[0]-b[0], dg=a[1]-b[1], db=a[2]-b[2];
  return dr*dr+dg*dg+db*db;
}

function nearestColor(palette, r, g, b){
  let best = 0, bestD = Infinity;
  for (let i = 0; i < palette.length; i++){
    const c = palette[i];
    const dr=r-c[0], dg=g-c[1], db=b-c[2];
    const d = dr*dr+dg*dg+db*db;
    if (d < bestD){ bestD = d; best = i; }
  }
  return best;
}


export { extractPalette, colorHistogram, seededRandom, kMeans, sqDist, nearestColor };
