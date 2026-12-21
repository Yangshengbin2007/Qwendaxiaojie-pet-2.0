// 千千走路/跌倒帧生成器 v4：直接用作者图集里画好的姿势。
// 走路 = 4 张走路姿势按 0,1,2,3,2,1 乒乓排成 6 帧循环（腿本来就在迈步）；
// 跌倒 = 惊讶 → 绊倒 → 坐地 → 坐地 → 绊倒 → 站起 六帧。
// 所有帧补边到统一画布（560×540），脚底中心对齐同一锚点，播放时人物不跳位。
// 输出 frames/walk/f00..f05.png、frames/fall/f00..f05.png，更新 layout.json clips。
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..', 'assets', 'qianqian');
const CW = 560, CH = 540;
const ANCHOR = [280, 526];   // 脚底中心（画布坐标）

function decodePng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const d = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    pos += 8 + len + 4;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? cur[x - 4] : 0, b = prev[x], c = x >= 4 ? prev[x - 4] : 0;
      let v = line[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = (v + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c))) & 255; }
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, pixels: out };
}
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(b) { let c = -1; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const stride = w * 4;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** 双线性等比缩放 */
function scaleImg(src, f) {
  const w = Math.max(1, Math.round(src.width * f)), h = Math.max(1, Math.round(src.height * f));
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(src.width - 1, x / f), sy = Math.min(src.height - 1, y / f);
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const x1 = Math.min(src.width - 1, x0 + 1), y1 = Math.min(src.height - 1, y0 + 1);
    const di = (y * w + x) * 4;
    for (let k = 0; k < 4; k++) {
      const a = src.pixels[(y0 * src.width + x0) * 4 + k], b = src.pixels[(y0 * src.width + x1) * 4 + k];
      const c = src.pixels[(y1 * src.width + x0) * 4 + k], d = src.pixels[(y1 * src.width + x1) * 4 + k];
      out[di + k] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
    }
  }
  return { width: w, height: h, pixels: out };
}
/** 补边到统一画布：内容底边中心对齐 ANCHOR */
function padToCanvas(src) {
  const out = Buffer.alloc(CW * CH * 4);
  const ox = Math.round(ANCHOR[0] - src.width / 2);
  const oy = ANCHOR[1] - src.height;
  for (let y = 0; y < src.height; y++) {
    const ty = oy + y; if (ty < 0 || ty >= CH) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = ox + x; if (tx < 0 || tx >= CW) continue;
      const si = (y * src.width + x) * 4;
      if (src.pixels[si + 3] < 8) continue;
      const di = (ty * CW + tx) * 4;
      out[di] = src.pixels[si]; out[di + 1] = src.pixels[si + 1]; out[di + 2] = src.pixels[si + 2]; out[di + 3] = src.pixels[si + 3];
    }
  }
  return out;
}
const part = n => decodePng(path.join(ROOT, 'parts2', n + '.png'));
// 走路姿势归一到内容高 480（与立绘同身高）
const walkSrc = ['walk0', 'walk1', 'walk2', 'walk3'].map(n => { const p = part(n); return scaleImg(p, 480 / p.height); });
// 所有姿势用同一比例（走路姿势的缩放系数），坐地/绊倒自然比站姿矮，不拉伸
const FALL_F = 480 / part('walk0').height;
const sitScaled = scaleImg(part('poseSit'), FALL_F);
const body = decodePng(path.join(ROOT, 'body.png'));
const fallSrc = [part('poseSurprised'), part('poseStumble'), sitScaled, sitScaled, part('poseStumble'), scaleImg(body, FALL_F)];

const walkDir = path.join(ROOT, 'frames', 'walk');
const fallDir = path.join(ROOT, 'frames', 'fall');
fs.mkdirSync(walkDir, { recursive: true });
fs.mkdirSync(fallDir, { recursive: true });
const walkOrder = [0, 1, 2, 3, 2, 1];
const walkFiles = walkOrder.map((idx, i) => {
  const f = 'f' + String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(walkDir, f), encodePng(CW, CH, padToCanvas(walkSrc[idx])));
  return f;
});
const fallFiles = fallSrc.map((p, i) => {
  const f = 'f' + String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(fallDir, f), encodePng(CW, CH, padToCanvas(p)));
  return f;
});
const layoutFile = path.join(ROOT, 'layout.json');
const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
layout.clips = {
  walk: { folder: 'walk', files: walkFiles, fps: 8, width: CW, height: CH, anchor: ANCHOR, loop: true },
  fall: { folder: 'fall', files: fallFiles, fps: 2, width: CW, height: CH, anchor: ANCHOR, loop: false, holdLast: false }
};
layout.faces = ['happy', 'surprised', 'sad', 'angry', 'shy', 'blink'];
fs.writeFileSync(layoutFile, JSON.stringify(layout, null, 2), 'utf8');
console.log('走路帧', walkFiles.length, '跌倒帧', fallFiles.length, '画布', CW + 'x' + CH, '已写入；layout.json 已更新');