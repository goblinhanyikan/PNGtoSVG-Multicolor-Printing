import { signedArea } from './polygon.js';

// numbers every 4-connected region of equal label (background stays -1)
function labelRegions(labels, w, h){
  const region = new Int32Array(labels.length).fill(-1);
  const stack = new Int32Array(labels.length);
  let count = 0;
  for (let start = 0; start < labels.length; start++){
    const color = labels[start];
    if (color === -1 || region[start] !== -1) continue;
    let top = 0;
    region[start] = count;
    stack[top++] = start;
    while (top > 0){
      const p = stack[--top], x = p % w;
      if (x > 0 && labels[p-1] === color && region[p-1] === -1){ region[p-1] = count; stack[top++] = p-1; }
      if (x < w-1 && labels[p+1] === color && region[p+1] === -1){ region[p+1] = count; stack[top++] = p+1; }
      if (p >= w && labels[p-w] === color && region[p-w] === -1){ region[p-w] = count; stack[top++] = p-w; }
      if (p+w < labels.length && labels[p+w] === color && region[p+w] === -1){ region[p+w] = count; stack[top++] = p+w; }
    }
    count++;
  }
  return region;
}

// --- boundary tracing: labels -> for each color, an array of closed
// rectilinear loops { pts, edgeTypes, tight, region, isHole }.
//
// Pixel sides are walked with the solid always on the same hand, which
// settles two things that otherwise have to be guessed afterwards: outer
// boundaries always have positive signedArea and holes negative, and where
// two pixels touch only at a corner the walk stays on its own pixel, so a
// loop never crosses itself there. `region` says which connected region a
// loop belongs to, i.e. which outer boundary a hole goes with.
//
// Each edge is tagged 'outer' (faces background/image edge) or 'inner'
// (faces a different opaque color — a seam that must stay exact). Points
// are only stored where the direction or that tag changes.
function traceLoops(labels, w, h, colorCount){
  const region = labelRegions(labels, w, h);
  const loopsByColor = Array.from({ length: colorCount }, () => []);
  const visited = new Uint8Array(labels.length); // one bit per pixel side

  // sides: 0 top, 1 right, 2 bottom, 3 left — walked clockwise on screen
  const STEP_X = [1,0,-1,0], STEP_Y = [0,1,0,-1];   // travel direction along a side
  const OUT_X = [0,1,0,-1], OUT_Y = [-1,0,1,0];     // pixel across a side
  const START_X = [0,1,1,0], START_Y = [0,0,1,1];   // corner where a side starts
  const labelAt = (x,y) => (x < 0 || y < 0 || x >= w || y >= h) ? -1 : labels[y*w+x];

  // true if a large curve at this corner could reach a pixel that isn't
  // `wanted`: checks the pixels diagonally behind the corner pixel x,y
  const isTight = (x, y, dx, dy, wanted) =>
    labelAt(x+dx, y+dy) !== wanted ||
    labelAt(x+2*dx, y+dy) !== wanted ||
    labelAt(x+dx, y+2*dy) !== wanted;

  for (let start = 0; start < labels.length; start++){
    const color = labels[start];
    if (color === -1) continue;
    const startX = start % w, startY = (start - startX) / w;
    for (let startSide = 0; startSide < 4; startSide++){
      if (visited[start] & (1 << startSide)) continue;
      if (labelAt(startX + OUT_X[startSide], startY + OUT_Y[startSide]) === color) continue;

      const pts = [], edgeTypes = [], tight = [];
      let x = startX, y = startY, side = startSide;
      let lastSide = -1, lastType = '';
      do {
        visited[y*w+x] |= 1 << side;
        const type = labelAt(x + OUT_X[side], y + OUT_Y[side]) === -1 ? 'outer' : 'inner';
        if (side !== lastSide || type !== lastType){
          pts.push([x + START_X[side], y + START_Y[side]]);
          edgeTypes.push(type);
          const back = (side+3) & 3;
          const ox = x + OUT_X[side], oy = y + OUT_Y[side];
          const convex = labelAt(x + OUT_X[back], y + OUT_Y[back]) !== color;
          tight.push(convex
            ? isTight(x, y, -OUT_X[side]-OUT_X[back], -OUT_Y[side]-OUT_Y[back], color)
            : isTight(ox, oy, OUT_X[side]+STEP_X[side], OUT_Y[side]+STEP_Y[side], -1));
          lastSide = side; lastType = type;
        }
        const turn = (side+1) & 3;
        const nx = x + STEP_X[side], ny = y + STEP_Y[side];
        if (labelAt(nx, ny) !== color){
          side = turn;                                  // convex corner, same pixel
        } else if (labelAt(nx + OUT_X[side], ny + OUT_Y[side]) !== color){
          x = nx; y = ny;                               // straight on
        } else {
          x = nx + OUT_X[side]; y = ny + OUT_Y[side];   // concave corner
          side = (side+3) & 3;
        }
      } while (x !== startX || y !== startY || side !== startSide);

      // the walk may have started in the middle of a straight run
      if (lastSide === startSide && lastType === edgeTypes[0]){
        pts.shift(); edgeTypes.shift(); tight.shift();
      }
      loopsByColor[color].push({ pts, edgeTypes, tight, region: region[start], isHole: signedArea(pts) < 0 });
    }
  }
  return loopsByColor;
}

export { labelRegions, traceLoops };
