import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, pixels) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    pixels.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedBox(px, py, bx, by, r) {
  const dx = Math.abs(px) - bx + r;
  const dy = Math.abs(py) - by + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function renderIconPng(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const aa = 1.5 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;
      const ny = (y + 0.5) / size - 0.5;

      // Nền bo tròn màu đỏ YouTube (#FF0033)
      const bgDist = sdRoundedBox(nx, ny, 0.45, 0.45, 0.14);
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist / aa));

      // Chữ "V" và "I" sắc nét màu trắng ở giữa + thanh phụ đề nhỏ bên dưới
      const dV1 = sdSegment(nx, ny, -0.25, -0.18, -0.09, 0.14);
      const dV2 = sdSegment(nx, ny, -0.09, 0.14, 0.07, -0.18);
      const dI = sdSegment(nx, ny, 0.21, -0.18, 0.21, 0.14);
      const dSubBar = sdRoundedBox(nx, ny - 0.27, 0.24, 0.035, 0.02);

      const glyphDist = Math.min(dV1 - 0.045, dV2 - 0.045, dI - 0.045, dSubBar);
      const fgBlend = Math.max(0, Math.min(1, 0.5 - glyphDist / aa));

      const r = Math.round(255 * (1 - fgBlend) + 255 * fgBlend);
      const g = Math.round(12 * (1 - fgBlend) + 255 * fgBlend);
      const b = Math.round(48 * (1 - fgBlend) + 255 * fgBlend);
      const a = Math.round(bgAlpha * 255);

      const idx = (y * size + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = a;
    }
  }

  return encodePngRgba(size, size, pixels);
}

export function generateAllIcons(iconsDir) {
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    const outPath = path.join(iconsDir, `icon${size}.png`);
    fs.writeFileSync(outPath, renderIconPng(size));
  }
}
