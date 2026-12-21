// Draws media/icon.svg into media/icon.png (the stores accept only PNG).
// It understands just the three shapes that drawing uses: rect, polygon and a round-ended polyline.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const SIZE = 128;
const SAMPLES = 4; // per pixel and direction, to smooth the edges

const attributes = (tag) =>
  Object.fromEntries([...tag.matchAll(/([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

const pointList = (text) =>
  text
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number));

function inRoundedRect({ x = 0, y = 0, width, height, rx = 0 }, px, py) {
  const [left, top, w, h, r] = [x, y, width, height, rx].map(Number);
  if (px < left || py < top || px > left + w || py > top + h) return false;
  const dx = px - Math.min(Math.max(px, left + r), left + w - r);
  const dy = py - Math.min(Math.max(py, top + r), top + h - r);
  return dx * dx + dy * dy <= r * r;
}

function inPolygon(points, px, py) {
  let inside = false;
  points.forEach(([ax, ay], i) => {
    const [bx, by] = points[(i + points.length - 1) % points.length];
    if (ay > py !== by > py && px < ax + ((py - ay) / (by - ay)) * (bx - ax))
      inside = !inside;
  });
  return inside;
}

function nearLine(points, reach, px, py) {
  return points.slice(1).some(([bx, by], i) => {
    const [ax, ay] = points[i];
    const [dx, dy] = [bx - ax, by - ay];
    const along = Math.min(
      1,
      Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)),
    );
    return Math.hypot(px - ax - along * dx, py - ay - along * dy) <= reach;
  });
}

const colour = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function shapes(svg) {
  return [
    ...svg.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(rect|polygon|polyline)\s[^>]*>/g),
  ].map(([tag, kind]) => {
    const a = attributes(tag);
    if (kind === 'rect')
      return { rgb: colour(a.fill), has: (x, y) => inRoundedRect(a, x, y) };
    const points = pointList(a.points);
    if (kind === 'polygon')
      return { rgb: colour(a.fill), has: (x, y) => inPolygon(points, x, y) };
    const reach = Number(a['stroke-width']) / 2;
    return { rgb: colour(a.stroke), has: (x, y) => nearLine(points, reach, x, y) };
  });
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function renderIcon(svg) {
  const layers = shapes(svg).reverse(); // the last shape drawn is on top
  const rows = Buffer.alloc(SIZE * (SIZE * 4 + 1)); // each row starts with a 0: "no filter"
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let s = 0; s < SAMPLES * SAMPLES; s += 1) {
        const px = x + ((s % SAMPLES) + 0.5) / SAMPLES;
        const py = y + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES;
        const top = layers.find((layer) => layer.has(px, py));
        if (!top) continue;
        hits += 1;
        top.rgb.forEach((value, i) => (sum[i] += value));
      }
      const at = y * (SIZE * 4 + 1) + 1 + x * 4;
      sum.forEach((value, i) => (rows[at + i] = hits ? Math.round(value / hits) : 0));
      rows[at + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, red green blue alpha
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync('media/icon.png', renderIcon(readFileSync('media/icon.svg', 'utf8')));
  console.log('media/icon.png written');
}
