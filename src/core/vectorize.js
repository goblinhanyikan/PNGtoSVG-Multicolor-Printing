import { extractPalette, nearestColor } from './palette.js';
import { traceLoops } from '../geometry/tracer.js';
import { readPixelBlocks, cleanLabels } from '../geometry/clean-labels.js';
import { fitCurves } from '../geometry/fit-curves.js';
import { hexToRgb, rgbToHex, buildLoopPath } from '../exporters/svg.js';

function vectorize(img, opts){
  const { mode, k, maxDim, alphaCutoff, threshold, invert, ink, smooth, depixel } = opts;

  // 1. draw to canvas, downscaled to maxDim on the long edge
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const outW = Math.max(1, Math.round(img.width * scale));
  const outH = Math.max(1, Math.round(img.height * scale));
  let w = outW, h = outH, data;
  const blocks = depixel > 0 ? readPixelBlocks(img, maxDim) : null;
  if (blocks){
    ({ w, h, data } = blocks); // enlarged pixel art: work on its real pixels
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  }

  const n = w * h;
  const isOpaque = new Uint8Array(n);
  for (let i = 0; i < n; i++){
    // alpha 0 has no color of its own, so it is background at any cutoff
    if (data[i*4+3] > 0 && data[i*4+3] >= alphaCutoff) isOpaque[i] = 1;
  }

  let palette = [];
  let labels = new Int32Array(n).fill(-1);

  if (mode === 'mono'){
    palette = [hexToRgb(ink)];
    for (let i = 0; i < n; i++){
      if (!isOpaque[i]) continue;
      const r = data[i*4], g = data[i*4+1], b = data[i*4+2];
      const lum = 0.299*r + 0.587*g + 0.114*b;
      let isFg = lum < threshold;
      if (invert) isFg = !isFg;
      labels[i] = isFg ? 0 : -1;
    }
  } else {
    palette = extractPalette(data, isOpaque, k);
    for (let i = 0; i < n; i++){
      if (!isOpaque[i]) continue;
      labels[i] = nearestColor(palette, data[i*4], data[i*4+1], data[i*4+2]);
    }
  }

  // 3. trace each color's mask into closed rectilinear loops
  const pathsByColor = [];
  let totalNodes = 0;
  let totalPaths = 0;

  // trace with the full label map (not just a yes/no mask) so each
  // boundary edge can be classified as facing the background ('outer')
  // or facing another opaque color ('inner'). Only 'outer' corners get
  // rounded later — seams between two colors must stay exact, or a
  // gap opens between them (fatal for multi-color/multi-material prints).
  if (depixel > 0) labels = cleanLabels(labels, palette, data, w, h, depixel, !!blocks);
  const loopsByColor = traceLoops(labels, w, h, palette.length);
  if (depixel > 0) fitCurves(loopsByColor, labels, w, h, depixel, smooth, !!blocks);
  for (let c = 0; c < palette.length; c++){
    const loops = loopsByColor[c];
    if (loops.length === 0) continue;
    const d = loops.map(l => buildLoopPath(l, smooth)).join(' ');
    loops.forEach(l => totalNodes += (l.curve || l.pts).length);
    totalPaths++;
    pathsByColor.push({ color: palette[c], d, loops });
  }

  // 4. compose the merged SVG (all colors together, for the preview)
  const svgParts = [];
  const crisp = smooth > 0 || depixel > 0 ? '' : ' shape-rendering="crispEdges"';
  const openTag = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${outW}" height="${outH}"${crisp}>`;
  svgParts.push(openTag);
  for (const p of pathsByColor){
    const [r,g,b] = p.color;
    const hex = rgbToHex(r,g,b);
    svgParts.push(`<path fill-rule="evenodd" fill="${hex}" d="${p.d}"/>`);
  }
  svgParts.push('</svg>');
  const svgString = svgParts.join('');

  // 5. also compose one standalone SVG per color, sharing the exact same
  // viewBox/width/height as the merged one — so if you drop all of them
  // into the same slicer project at the same scale, they land in
  // register and reassemble into the original image.
  const layers = pathsByColor.map(p => {
    const [r,g,b] = p.color;
    const hex = rgbToHex(r,g,b);
    const layerSvg = openTag + `<path fill-rule="evenodd" fill="${hex}" d="${p.d}"/>` + '</svg>';
    return { hex, svgString: layerSvg, loops: p.loops, smooth, w, h };
  });

  return {
    svgString,
    layers,
    stats: { colors: pathsByColor.length, paths: totalPaths, nodes: totalNodes, w: outW, h: outH }
  };
}

export { vectorize };
