// Offline tool: traces the alpha outline of the planet images into simplified closed polygons that
// the game turns into Box2D chain loops, so that what you see is what you collide with.
//
//   node tools/trace-outline.mjs            (or: npm run trace)
//
// For each image it
// 1. decodes the PNG (8 bit RGBA, non-interlaced; a tiny decoder on top of node:zlib, no dependencies),
// 2. runs marching squares over the alpha channel (threshold 50%, edges linearly interpolated, saddles
//    resolved by the cell average) and links the segments into loops, keeping the longest loop,
// 3. simplifies it with Douglas-Peucker and drops very short edges,
// 4. fits a circle to the outline (least squares, iteratively ignoring outliers such as the tomato's
//    stalk). The circle is the "idealised" shape used for the smooth gravity field and to place and
//    scale the sprite; the bumpy polygon is only used for collision.
//
// Output: src/level/outlines.json, coordinates in image pixels (x right, y down).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const images = [
  // the tomato's sepals form hooks and narrow pockets next to the stalk that a walking character
  // cannot get through: a morphological closing (fill pockets) and a small opening (drop hair-thin
  // leaf tips) smooths those for the collision outline only; everything else follows the alpha edge
  { name: 'tomato', file: 'public/assets/tomato.png', tolerance: 1.2, close: 14, open: 4, fitBelow: 215 },
  { name: 'orange', file: 'public/assets/orange.png', tolerance: 1.6 },
];

function decodePng(buffer) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buffer[i] !== signature[i]) throw new Error('not a PNG');
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`unsupported PNG: bit depth ${bitDepth}, colour type ${colorType}, interlace ${interlace}`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const row = y * stride;
    const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src++];
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp] : 0;
      let predictor = 0;
      switch (filter) {
        case 0: predictor = 0; break;
        case 1: predictor = a; break;
        case 2: predictor = b; break;
        case 3: predictor = (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: throw new Error(`bad filter ${filter}`);
      }
      out[row + x] = (value + predictor) & 255;
    }
  }
  return { width, height, rgba: out };
}

// Marching squares over the alpha channel, padded by one transparent pixel so every loop closes.
function traceLoops({ width, height, rgba }, threshold = 127.5) {
  const W = width + 2, H = height + 2;
  const alpha = new Float32Array(W * H);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) alpha[(y + 1) * W + x + 1] = rgba[(y * width + x) * 4 + 3];
  }
  const at = (x, y) => alpha[y * W + x];
  // edge ids: horizontal edge from (x,y) to (x+1,y) is 2*(y*W+x), vertical edge from (x,y) to (x,y+1) is 2*(y*W+x)+1
  const hEdge = (x, y) => 2 * (y * W + x);
  const vEdge = (x, y) => 2 * (y * W + x) + 1;
  const edgePoint = (id) => {
    const cell = id >> 1;
    const x = cell % W, y = (cell - x) / W;
    if ((id & 1) === 0) {
      const a = at(x, y), b = at(x + 1, y);
      const t = (threshold - a) / (b - a);
      return [x + t - 1, y - 1];
    }
    const a = at(x, y), b = at(x, y + 1);
    const t = (threshold - a) / (b - a);
    return [x - 1, y + t - 1];
  };
  // segments oriented with the inside (opaque) on the left in image space (y down)
  const next = new Map();
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const tl = at(x, y) > threshold, tr = at(x + 1, y) > threshold;
      const br = at(x + 1, y + 1) > threshold, bl = at(x, y + 1) > threshold;
      const code = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const top = hEdge(x, y), bottom = hEdge(x, y + 1), left = vEdge(x, y), right = vEdge(x + 1, y);
      const add = (from, to) => next.set(from, to);
      switch (code) {
        case 1: add(bottom, left); break;
        case 2: add(right, bottom); break;
        case 3: add(right, left); break;
        case 4: add(top, right); break;
        case 5: {
          const centre = (at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1)) / 4 > threshold;
          if (centre) { add(top, left); add(bottom, right); } else { add(top, right); add(bottom, left); }
          break;
        }
        case 6: add(top, bottom); break;
        case 7: add(top, left); break;
        case 8: add(left, top); break;
        case 9: add(bottom, top); break;
        case 10: {
          const centre = (at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1)) / 4 > threshold;
          if (centre) { add(left, bottom); add(right, top); } else { add(left, top); add(right, bottom); }
          break;
        }
        case 11: add(right, top); break;
        case 12: add(left, right); break;
        case 13: add(bottom, right); break;
        case 14: add(left, bottom); break;
      }
    }
  }
  const loops = [];
  const visited = new Set();
  for (const start of next.keys()) {
    if (visited.has(start)) continue;
    const loop = [];
    let edge = start;
    while (!visited.has(edge)) {
      visited.add(edge);
      loop.push(edgePoint(edge));
      const to = next.get(edge);
      if (to === undefined) break;
      edge = to;
    }
    loops.push(loop);
  }
  return loops;
}

// binary morphology on the alpha channel (disc structuring element), returns a new RGBA image
function morphology(png, close, open) {
  const { width: w, height: h } = png;
  // The padding must hold the whole dilation (close) plus a margin: the operators below only write
  // pixels at least r from the border, so a smaller pad clipped the dilated shape there and the
  // erosion turned that clip into flat sides wherever the art comes within `close` px of the image
  // edge (that was the flat W/S/N sides of the tomato in an earlier version).
  const pad = close + open + 4;
  const W = w + 2 * pad, H = h + 2 * pad;
  let mask = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[(y + pad) * W + x + pad] = png.rgba[(y * w + x) * 4 + 3] > 127 ? 1 : 0;
  const disc = (r) => { const o = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) o.push([dx, dy]); return o; };
  const op = (m, r, dilate) => {
    const out = new Uint8Array(W * H);
    const d = disc(r);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = dilate ? 0 : 1;
      for (const [dx, dy] of d) {
        const xx = x + dx, yy = y + dy;
        const s = xx >= 0 && yy >= 0 && xx < W && yy < H ? m[yy * W + xx] : 0;
        if (dilate && s) { v = 1; break; }
        if (!dilate && !s) { v = 0; break; }
      }
      out[y * W + x] = v;
    }
    return out;
  };
  if (close) mask = op(op(mask, close, true), close, false);
  if (open) mask = op(op(mask, open, false), open, true);
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba[(y * w + x) * 4 + 3] = mask[(y + pad) * W + x + pad] ? 255 : 0;
  return { width: w, height: h, rgba };
}

function signedArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    area += x0 * y1 - x1 * y0;
  }
  return area / 2;
}

function douglasPeucker(points, tolerance) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let maxDistance = -1, index = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const distance = Math.abs((px - ax) * dy - (py - ay) * dx) / len;
      if (distance > maxDistance) { maxDistance = distance; index = i; }
    }
    if (maxDistance > tolerance) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// closed polygon: split at the point farthest from the first one, simplify both halves
function simplifyClosed(points, tolerance) {
  const [x0, y0] = points[0];
  let far = 0, farDistance = -1;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - x0, points[i][1] - y0);
    if (d > farDistance) { farDistance = d; far = i; }
  }
  const first = douglasPeucker(points.slice(0, far + 1), tolerance);
  const second = douglasPeucker(points.slice(far).concat([points[0]]), tolerance);
  return first.slice(0, -1).concat(second.slice(0, -1));
}

function dropShortEdges(points, minLength) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minLength) out.push(p);
  }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minLength) out.pop();
  return out;
}

// algebraic (Kasa) circle fit with iterative rejection of points far outside the circle
function fitCircle(points) {
  let subset = points;
  let circle = { cx: 0, cy: 0, r: 0 };
  for (let iteration = 0; iteration < 8; iteration++) {
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
    const n = subset.length;
    for (const [x, y] of subset) {
      const z = x * x + y * y;
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
    }
    // solve [sxx sxy sx; sxy syy sy; sx sy n] [a b c]^T = [sxz syz sz]^T, circle: x^2+y^2 = a x + b y + c
    const m = [[sxx, sxy, sx, sxz], [sxy, syy, sy, syz], [sx, sy, n, sz]];
    for (let col = 0; col < 3; col++) {
      let pivot = col;
      for (let row = col + 1; row < 3; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
      [m[col], m[pivot]] = [m[pivot], m[col]];
      for (let row = 0; row < 3; row++) {
        if (row === col) continue;
        const f = m[row][col] / m[col][col];
        for (let k = col; k < 4; k++) m[row][k] -= f * m[col][k];
      }
    }
    const a = m[0][3] / m[0][0], b = m[1][3] / m[1][1], c = m[2][3] / m[2][2];
    const cx = a / 2, cy = b / 2;
    const r = Math.sqrt(c + cx * cx + cy * cy);
    circle = { cx, cy, r };
    // keep points that are not far outside (stalks, leaves) of the fitted circle
    const next = points.filter(([x, y]) => Math.hypot(x - cx, y - cy) < r * 1.06);
    if (next.length === subset.length) break;
    subset = next;
  }
  return circle;
}

const result = {};
for (const { name, file, tolerance, close, open, fitBelow } of images) {
  const png = decodePng(readFileSync(join(root, file)));
  const loops = traceLoops(close || open ? morphology(png, close ?? 0, open ?? 0) : png);
  loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  let outline = loops[0];
  // counter-clockwise once y points up, i.e. clockwise in image space (y down): negative area here
  if (signedArea(outline) > 0) outline = outline.slice().reverse();
  const raw = outline.length;
  outline = dropShortEdges(simplifyClosed(outline, tolerance), 2.0);
  // (fitBelow: only fit the round body, below the stalk and sepals)
  const circle = fitCircle(fitBelow ? outline.filter(([, y]) => y > fitBelow) : outline);
  if (close || open) {
    // check: outside the stalk/sepal region the processed outline must follow the raw alpha edge
    const rawLoop = traceLoops(png).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0];
    // distance of every raw edge point on the body to the processed (simplified) polygon
    const segDist = (px, py) => {
      let best = Infinity;
      for (let i = 0; i < outline.length; i++) {
        const [ax, ay] = outline[i], [bx, by] = outline[(i + 1) % outline.length];
        const ex = bx - ax, ey = by - ay;
        const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey || 1)));
        best = Math.min(best, Math.hypot(px - ax - ex * t, py - ay - ey * t));
      }
      return best;
    };
    let worst = 0;
    for (const [x, y] of rawLoop) {
      // the round body only (below the sepals)
      if (fitBelow && y < fitBelow + 45) continue;
      worst = Math.max(worst, segDist(x, y));
    }
    console.log(`${name}: processed outline vs raw alpha edge on the round body: max ${worst.toFixed(2)} px`);
  }
  const round = (v) => Math.round(v * 100) / 100;
  result[name] = {
    image: file.replace(/^public\//, ''),
    width: png.width,
    height: png.height,
    circle: { cx: round(circle.cx), cy: round(circle.cy), r: round(circle.r) },
    points: outline.flatMap(([x, y]) => [round(x), round(y)]),
  };
  console.log(`${name}: ${png.width}x${png.height}, ${loops.length} loops, outline ${raw} -> ${outline.length} points, ` +
    `circle (${circle.cx.toFixed(1)}, ${circle.cy.toFixed(1)}) r ${circle.r.toFixed(1)}`);
}

const outFile = join(root, 'src', 'level', 'outlines.json');
writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n');
console.log(`wrote ${outFile}`);
