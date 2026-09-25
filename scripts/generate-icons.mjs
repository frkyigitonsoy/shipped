// Generates the app icons (four in public/icons/, plus the app/icon.png favicon) with nothing but Node's standard library.
//
// Why a script instead of an image editor or a dependency: the icon is simple
// geometry (a tick on a dark square), the PNGs are reproducible from code, and
// we avoid adding an image library just for five small files. Run: npm run icons
//
// How it works: for every pixel we ask "is this point inside the tick shape?"
// several times at sub-pixel offsets (supersampling), which gives smooth edges.
// Then we wrap the raw pixels in the PNG file format (zlib-compressed rows + CRC checksums).
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const INK = [27, 26, 23]; // background, matches --ink in app/globals.css
const PAPER = [244, 241, 234]; // the tick
const ACCENT = [217, 119, 54]; // small dot: "one thing moved forward"

// Shape coordinates are in a 0..1 square so every size uses the same drawing.
// `scale` shrinks the artwork toward the centre (maskable icons need a safe zone).
function shade(x, y, scale) {
  const cx = 0.5 + (x - 0.5) / scale;
  const cy = 0.5 + (y - 0.5) / scale;
  const thick = 0.085;
  // The tick: two thick line segments meeting at the bottom.
  if (distToSegment(cx, cy, 0.27, 0.53, 0.43, 0.69) < thick) return PAPER;
  if (distToSegment(cx, cy, 0.43, 0.69, 0.75, 0.33) < thick) return PAPER;
  // The accent dot, top-left.
  if (Math.hypot(cx - 0.3, cy - 0.3) < 0.055) return ACCENT;
  return INK;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function render(size, scale) {
  const SS = 4; // 4x4 samples per pixel
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3); // first byte of each row: PNG filter type 0 (none)
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb] = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, scale);
          r += cr; g += cg; b += cb;
        }
      }
      const n = SS * SS;
      row[1 + x * 3] = Math.round(r / n);
      row[2 + x * 3] = Math.round(g / n);
      row[3 + x * 3] = Math.round(b / n);
    }
    rows.push(row);
  }
  return encodePng(size, size, Buffer.concat(rows));
}

// --- minimal PNG encoder (RGB, 8 bits per channel) --------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([len, typeAndData, crc]);
}

function encodePng(width, height, raw) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  // bytes 10-12: compression, filter, interlace = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG signature
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- outputs ------------------------------------------------------------------
mkdirSync("public/icons", { recursive: true });
const outputs = [
  ["public/icons/icon-192.png", 192, 1], // manifest, purpose "any"
  ["public/icons/icon-512.png", 512, 1], // manifest, purpose "any"
  ["public/icons/icon-maskable-512.png", 512, 0.8], // manifest, purpose "maskable": art inside the 80% safe zone
  ["public/icons/apple-touch-icon.png", 180, 1], // iOS Home Screen uses this, not the manifest
  ["app/icon.png", 64, 1], // browser tab favicon (Next.js picks up app/icon.png automatically)
];
for (const [file, size, scale] of outputs) {
  writeFileSync(file, render(size, scale));
  console.log(`wrote ${file} (${size}x${size})`);
}
