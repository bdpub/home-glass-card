// Just enough PNG for the mock tool: read the size, and crop a sheet into cells (8-bit, non-interlaced, as Chrome
// writes them). No dependencies: zlib from the runtime.
import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 }; // grey, RGB, grey+alpha, RGBA

export interface Png { width: number; height: number; colorType: number; bpp: number; pixels: Buffer } // unfiltered rows

export function pngSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  if (b.length < 24 || !b.subarray(0, 8).equals(SIG)) throw new Error(`${file}: not a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

export function decode(file: string): Png {
  const b = readFileSync(file);
  if (!b.subarray(0, 8).equals(SIG)) throw new Error(`${file}: not a PNG`);
  let off = 8, width = 0, height = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (off < b.length) {
    const len = b.readUInt32BE(off);
    const type = b.toString("latin1", off + 4, off + 8);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
      if (data[8] !== 8 || data[12] !== 0 || !CHANNELS[colorType]) throw new Error(`${file}: only 8-bit, non-interlaced, non-palette PNGs`);
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const bpp = CHANNELS[colorType];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const up = y ? pixels.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const c = x >= bpp ? up[x - bpp] : 0;
      const u = up[x];
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = u;
      else if (f === 3) p = (a + u) >> 1;
      else if (f === 4) {
        const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
      } else if (f !== 0) throw new Error(`bad PNG filter ${f}`);
      row[x] = (src[x] + p) & 255;
    }
  }
  return { width, height, colorType, bpp, pixels };
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function chunk(type: string, data: Buffer) {
  const t = Buffer.from(type, "latin1");
  let c = -1;
  for (const part of [t, data]) for (let i = 0; i < part.length; i++) c = CRC[(c ^ part[i]) & 255] ^ (c >>> 8);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  t.copy(out, 4);
  data.copy(out, 8);
  out.writeInt32BE(~c, 8 + data.length);
  return out;
}

/** Write the w × h region at (x, y) of `img` to `file` (clipped to the image). */
export function crop(img: Png, x: number, y: number, w: number, h: number, file: string) {
  w = Math.max(0, Math.min(w, img.width - x));
  h = Math.max(0, Math.min(h, img.height - y));
  const stride = w * img.bpp;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let r = 0; r < h; r++) {
    const s = ((y + r) * img.width + x) * img.bpp;
    img.pixels.copy(raw, r * (stride + 1) + 1, s, s + stride); // filter 0
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = img.colorType;
  writeFileSync(file, Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]));
}
