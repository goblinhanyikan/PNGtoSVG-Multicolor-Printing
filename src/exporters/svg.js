import { cutCorner } from '../geometry/polygon.js';

function hexToRgb(hex){
  const h = hex.replace('#','');
  return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
}

function rgbToHex(r,g,b){
  return '#' + [r,g,b].map(v => v.toString(16).padStart(2,'0')).join('');
}

// builds one closed SVG subpath
function buildLoopPath(loop, amount){
  if (loop.curve){
    return 'M' + loop.curve[0][0] + ',' + loop.curve[0][1] + loop.curve.map(s => s.length === 4
      ? 'L' + s[2] + ',' + s[3]
      : 'C' + s[2] + ',' + s[3] + ' ' + s[4] + ',' + s[5] + ' ' + s[6] + ',' + s[7]).join('') + 'Z';
  }
  let d = '';
  loop.pts.forEach((pt, i) => {
    const cut = cutCorner(loop, i, amount);
    const first = cut ? cut.from.map(v => v.toFixed(2)) : pt;
    d += (i === 0 ? 'M' : 'L') + first.join(',');
    if (cut) d += 'Q' + pt.join(',') + ' ' + cut.to.map(v => v.toFixed(2)).join(',');
  });
  return d + 'Z';
}

export { hexToRgb, rgbToHex, buildLoopPath };
