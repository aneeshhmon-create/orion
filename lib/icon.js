// The iPhone home screen icon in the chosen accent: the same picture as public/apple-touch-icon.png, drawn here because
// iOS wants a real PNG at a real address. public/theme.js picks the colours and puts them in the address:
// /app-icon/<tile from>-<tile to>-<star from>-<star to>.png, each rrggbb.
const PATH_RE = /^\/app-icon\/([0-9a-f]{6})-([0-9a-f]{6})-([0-9a-f]{6})-([0-9a-f]{6})\.png$/;
const SIZE = 180;
const STAR = [241, 240, 255];

export function iconColors(pathname) {
  const m = PATH_RE.exec(pathname);
  return m && m.slice(1).map((x) => [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)));
}

const unit = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// Written out plainly, with no calls or arrays per pixel: a Worker on the free plan gets about 10 ms.
function pixels([tileA, tileB, starA, starB]) {
  const rows = new Uint8Array(SIZE * (1 + SIZE * 3));        // each row starts with a 0: "no filter"
  let o = 0;
  for (let y = 0; y < SIZE; y++) {
    o++;
    const cy = y + .5, m2 = (cy - 90) ** 2, r2 = (cy - 282) ** 2, a2 = (cy - 134) ** 2, b2 = (cy - 45.5) ** 2;
    for (let x = 0; x < SIZE; x++) {
      const cx = x + .5, t = (cx + cy) / (2 * SIZE);
      const mid = Math.sqrt((cx - 90) ** 2 + m2);
      const rim = Math.sqrt((cx - 217) ** 2 + r2) - 153;                   // distance from the planet's edge, bottom right
      const far = unit(1 - mid / 68), near = rim > 0 ? unit(1 - rim / 75) : 0;
      const glow = .42 * far * Math.sqrt(far), haze = .32 * near * near;   // round the middle star, and above the planet
      const planet = .7 * unit(.5 - rim), line = .9 * unit(1.6 - Math.abs(rim));
      const side = unit(15.5 - Math.sqrt(Math.min((cx - 45.5) ** 2 + a2, (cx - 134) ** 2 + b2)));
      const star = unit(21 - mid), st = unit((cx + cy - 139) / 82);
      for (let i = 0; i < 3; i++) {
        let v = tileA[i] + (tileB[i] - tileA[i]) * t;
        v += (starB[i] - v) * glow;
        v += (tileB[i] - v) * planet;
        v += (starB[i] - v) * haze;
        v += (starB[i] - v) * line;
        v += (STAR[i] - v) * side;
        v += (starA[i] + (starB[i] - starA[i]) * st - v) * star;
        rows[o++] = v + .5;
      }
    }
  }
  return rows;
}

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

export async function iconResponse(colors) {
  const packed = new Response(new Blob([pixels(colors)]).stream().pipeThrough(new CompressionStream('deflate')));
  const head = new Uint8Array(13), view = new DataView(head.buffer);
  view.setUint32(0, SIZE); view.setUint32(4, SIZE);
  head.set([8, 2, 0, 0, 0], 8);                              // 8 bits, RGB
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', new Uint8Array(await packed.arrayBuffer())), chunk('IEND', new Uint8Array(0))]);
  return new Response(await png.arrayBuffer(), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } });
}
