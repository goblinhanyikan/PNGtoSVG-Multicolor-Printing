import { buildLoopPath } from '../exporters/svg.js';

export function activeLayers(layers) {
  return layers.filter(l => l.enabled !== false);
}

/**
 * Merges layers[fromIdx] into layers[toIdx] without mutating the input array.
 * Offsets region IDs on moved loops so buildSolidMesh keeps every island/hole
 * attached to its own region.
 */
export function mergeColorLayers(layers, fromIdx, toIdx) {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 || fromIdx >= layers.length ||
    toIdx < 0 || toIdx >= layers.length
  ) {
    return layers;
  }

  const src = layers[fromIdx];
  const dst = layers[toIdx];
  const maxRegion = dst.loops.reduce((m, l) => Math.max(m, l.region), -1);
  const offset = maxRegion + 1;
  const shiftedLoops = src.loops.map(l => ({ ...l, region: l.region + offset }));
  const mergedLoops = [...dst.loops, ...shiftedLoops];

  const d = mergedLoops.map(l => buildLoopPath(l, dst.smooth)).join(' ');
  const openTagMatch = dst.svgString.match(/^<svg[^>]*>/);
  const openTag = openTagMatch
    ? openTagMatch[0]
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dst.w} ${dst.h}" width="${dst.w}" height="${dst.h}">`;
  const svgString = `${openTag}<path fill-rule="evenodd" fill="${dst.hex}" d="${d}"/></svg>`;

  const merged = { ...dst, loops: mergedLoops, svgString };
  return layers
    .map((l, i) => (i === toIdx ? merged : l))
    .filter((_, i) => i !== fromIdx);
}
