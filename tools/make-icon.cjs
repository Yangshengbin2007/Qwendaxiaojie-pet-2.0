// 千问大小姐桌宠 · 应用图标生成
// 从角色素材 images/idle.png 生成 build/icon.ico（多尺寸 PNG 内嵌）。
// 严格等比缩放：按内容包围盒 fit 进正方形画布后居中，绝不拉伸变形。
//
// 用法：node tools/make-icon.cjs [源png] [输出ico]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

// ---------- CRC32（PNG 块校验） ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ---------- PNG 解码（8bit RGBA 非隔行） ----------
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG: ' + file);
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 8 + len + 4;
  }
  if (bitDepth !== 8 || colorType !== 6) throw new Error(`unsupported PNG (depth=${bitDepth} color=${colorType})`);
  if (interlace !== 0) throw new Error('interlaced PNG not supported');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? cur[x - 4] : 0;
      const b = prev[x];
      const c = x >= 4 ? prev[x - 4] : 0;
      let v = line[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c))) & 255;
      } else if (filter !== 0) throw new Error('unknown filter ' + filter);
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, pixels: out };
}

/** 不透明像素包围盒 */
function boundsOf(img, threshold = 8) {
  let minX = img.width, minY = img.height, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    const row = y * img.width * 4;
    for (let x = 0; x < img.width; x++) {
      if (img.pixels[row + x * 4 + 3] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error('源图全透明');
  return { minX, minY, maxX, maxY };
}

/**
 * 双线性采样缩放，把源图的 [bounds] 区域等比 fit 进 size×size 透明画布并居中。
 * 等比：sx === sy，不拉伸。
 */
function renderIcon(img, bounds, size, padRatio = 0.06) {
  const srcW = bounds.maxX - bounds.minX + 1;
  const srcH = bounds.maxY - bounds.minY + 1;
  const pad = Math.round(size * padRatio);
  const avail = size - pad * 2;
  const s = Math.min(avail / srcW, avail / srcH);   // 等比缩放系数（宽高同值）
  const dstW = Math.max(1, Math.round(srcW * s));
  const dstH = Math.max(1, Math.round(srcH * s));
  const offX = Math.round((size - dstW) / 2);
  const offY = Math.round((size - dstH) / 2);

  const out = Buffer.alloc(size * size * 4);   // 全透明
  for (let dy = 0; dy < dstH; dy++) {
    const sy = bounds.minY + (dy + 0.5) / s - 0.5;
    const y0 = Math.max(bounds.minY, Math.min(bounds.maxY, Math.floor(sy)));
    const y1 = Math.max(bounds.minY, Math.min(bounds.maxY, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let dx = 0; dx < dstW; dx++) {
      const sx = bounds.minX + (dx + 0.5) / s - 0.5;
      const x0 = Math.max(bounds.minX, Math.min(bounds.maxX, Math.floor(sx)));
      const x1 = Math.max(bounds.minX, Math.min(bounds.maxX, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const o = ((offY + dy) * size + (offX + dx)) * 4;
      for (let c = 0; c < 4; c++) {
        const p00 = img.pixels[(y0 * img.width + x0) * 4 + c];
        const p10 = img.pixels[(y0 * img.width + x1) * 4 + c];
        const p01 = img.pixels[(y1 * img.width + x0) * 4 + c];
        const p11 = img.pixels[(y1 * img.width + x1) * 4 + c];
        const top = p00 + (p10 - p00) * fx;
        const bot = p01 + (p11 - p01) * fx;
        out[o + c] = Math.round(top + (bot - top) * fy);
      }
    }
  }
  return { size, pixels: out };
}

/** 编码 PNG（8bit RGBA，每行 filter=0） */
function encodePng(size, pixels) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const chunks = [];
  const push = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
    chunks.push(len, td, crc);
  };
  push('IHDR', ihdr);
  push('IDAT', zlib.deflateSync(raw, { level: 9 }));
  push('IEND', Buffer.alloc(0));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), ...chunks]);
}

function main() {
  const root = path.resolve(__dirname, '..');
  const src = path.resolve(process.argv[2] || path.join(root, 'assets', 'daisj', 'images', 'idle.png'));
  const out = path.resolve(process.argv[3] || path.join(root, 'build', 'icon.ico'));
  const img = decodePng(src);
  const b = boundsOf(img);
  console.log(`源图 ${path.basename(src)} ${img.width}x${img.height} 内容盒[${b.minX},${b.minY}]-[${b.maxX},${b.maxY}]`);

  const images = SIZES.map(size => {
    const r = renderIcon(img, b, size);
    const png = encodePng(size, r.pixels);
    console.log(`  ${size}x${size} → PNG ${png.length} bytes`);
    return { size, png };
  });

  // ICO 封装：ICONDIR + N×ICONDIRENTRY + PNG 数据
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // type = icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const im of images) {
    const e = Buffer.alloc(16);
    e[0] = im.size >= 256 ? 0 : im.size;  // 0 表示 256
    e[1] = im.size >= 256 ? 0 : im.size;
    e[2] = 0;                             // colorCount
    e[3] = 0;                             // reserved
    e.writeUInt16LE(1, 4);                // planes
    e.writeUInt16LE(32, 6);               // bitCount
    e.writeUInt32LE(im.png.length, 8);    // bytesInRes
    e.writeUInt32LE(offset, 12);          // imageOffset
    entries.push(e);
    offset += im.png.length;
  }
  const ico = Buffer.concat([header, ...entries, ...images.map(i => i.png)]);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, ico);
  console.log(`\nicon.ico 已生成：${out}（${ico.length} bytes，${images.length} 个尺寸）`);

  // 额外输出一张 256x256 方形 PNG，供托盘图标使用（同样等比、居中、不变形）
  const pngOut = path.join(path.dirname(out), 'icon.png');
  const big = renderIcon(img, b, 256);
  fs.writeFileSync(pngOut, encodePng(256, big.pixels));
  console.log(`icon.png 已生成：${pngOut}（256x256，托盘用）`);

  // 托盘图标必须随安装包一起打包，故另存一份到 assets 目录（build/ 是构建资源，不进 asar）
  const trayOut = path.join(root, 'assets', 'daisj', 'tray.png');
  fs.mkdirSync(path.dirname(trayOut), { recursive: true });
  fs.writeFileSync(trayOut, encodePng(64, renderIcon(img, b, 64).pixels));
  console.log(`tray.png 已生成：${trayOut}（64x64）`);
}

main();
