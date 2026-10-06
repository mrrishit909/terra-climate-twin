// Minimal RGBA PNG encoder (zlib from the standard library) for map tiles.
import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

export function encodePng(w: number, h: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Linear colour ramp from hex stops [[t, "#rrggbb"], ...]; NaN -> transparent. */
export function colorize(values: Float32Array, lo: number, hi: number, stops: [number, string][]): Uint8Array {
  const rgb = stops.map(([t, c]) => [t, parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
  const out = new Uint8Array(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    let k = 0; while (k < rgb.length - 2 && t > rgb[k + 1][0]) k++;
    const f = (t - rgb[k][0]) / (rgb[k + 1][0] - rgb[k][0]);
    for (let ch = 1; ch <= 3; ch++) out[i * 4 + ch - 1] = Math.round(rgb[k][ch] + (rgb[k + 1][ch] - rgb[k][ch]) * f);
    out[i * 4 + 3] = 255;
  }
  return out;
}
