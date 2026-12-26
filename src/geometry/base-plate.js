import { buildLoopPath } from '../exporters/svg.js';

/**
 * Builds a synthetic rectangular base-plate layer covering [0, w] x [0, h]
 * in pixel space, with an optional circular keychain through-hole near the
 * top-center edge.
 */
export function buildBasePlateLayer(w, h, opts = {}) {
  const {
    hex = '#111111',
    keychainHole = false,
    holeRadiusRatio = 0.055,
    holeSegments = 16
  } = opts;

  // Outer loop: clockwise in image Y-down space (positive signedArea).
  const outerLoop = {
    pts: [[0, 0], [w, 0], [w, h], [0, h]],
    edgeTypes: ['outer', 'outer', 'outer', 'outer'],
    tight: [false, false, false, false],
    region: 0,
    isHole: false
  };
  const loops = [outerLoop];

  if (keychainHole) {
    const minDim = Math.min(w, h);
    const r = Math.max(0.5, Math.min(minDim * 0.2, minDim * holeRadiusRatio));
    const cx = w / 2;
    const cy = Math.min(h / 2, Math.max(r * 1.8, h * 0.12));
    // Hole loop: counter-clockwise in image Y-down space (negative signedArea).
    const holePts = [];
    for (let i = 0; i < holeSegments; i++) {
      const a = -2 * Math.PI * (i / holeSegments);
      holePts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    loops.push({
      pts: holePts,
      edgeTypes: holePts.map(() => 'outer'),
      tight: holePts.map(() => false),
      region: 0,
      isHole: true
    });
  }

  const d = loops.map(l => buildLoopPath(l, 0)).join(' ');
  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path fill-rule="evenodd" fill="${hex}" d="${d}"/></svg>`;

  return {
    hex,
    name: 'Base Plate',
    loops,
    smooth: 0,
    w,
    h,
    svgString,
    isBasePlate: true
  };
}
