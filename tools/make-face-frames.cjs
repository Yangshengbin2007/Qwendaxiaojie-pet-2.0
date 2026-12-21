// 千千表情切换帧 v4：全部用第一图集 parts/（与立绘同画风的作者部件）。
// 擦除区按「列」从眼框下方脸颊采样肤色（左右两侧是头发，不能横采）；
// 部件先 flood 去肤色底，眼睛统一归一到宽 128、嘴巴按类型归一，再对中心贴回。
// 每张情绪脸额外输出 faces/trans/<name>.png：原脸→情绪脸 55% 交叉淡化过渡帧，
// 渲染层先播过渡帧再切全量，消除"贴纸感"。
// 情绪脸：happy/surprised/sad/angry/shy + blink；输出 faces/*.png + _preview.png。
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..', 'assets', 'qianqian');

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
function over(dst, src, ox, oy) {
  const dp = dst.pixels, sp = src.pixels;
  for (let y = 0; y < src.height; y++) {
    const ty = oy + y; if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = ox + x; if (tx < 0 || tx >= dst.width) continue;
      const si = (y * src.width + x) * 4, a = sp[si + 3];
      if (a < 8) continue;
      const di = (ty * dst.width + tx) * 4, da = dp[di + 3];
      const oa = a + da * (255 - a) / 255;
      for (let k = 0; k < 3; k++) dp[di + k] = Math.round((sp[si + k] * a + dp[di + k] * da * (255 - a) / 255) / oa);
      dp[di + 3] = Math.round(oa);
    }
  }
}
function clone(img) { return { width: img.width, height: img.height, pixels: Buffer.from(img.pixels) }; }
/** flood 去掉部件四周连通的肤色底 */
function dropSkinBg(img) {
  const { width: w, height: h, pixels: p } = img;
  // 宽松亮肤底判定：部件自带底可能是灰白肤（g/b 可高于 240），只要亮且暖就剥掉；
  // 深色五官线条 r<200 不受影响，眼白/口腔被线条包围不会被边缘 flood 触及
  // 暖亮即肤底：立绘肤是冷粉（蓝可高于绿），不能要求 g>=b；发色 r-g≥30、线条 r<200 都不命中
  const isSkin = i => { const r = p[i], g = p[i + 1], b = p[i + 2]; return r > 205 && g > 170 && b > 150 && (r - g) >= 0 && (r - g) < 28 && (r - b) < 70; };
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (seen[i]) continue;
    seen[i] = 1;
    const o = i * 4;
    if (p[o + 3] > 8 && !isSkin(o)) continue;
    p[o + 3] = 0;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  return img;
}
function trim(img) {
  const { width: w, height: h, pixels: p } = img;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (p[(y * w + x) * 4 + 3] >= 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return { width: 1, height: 1, pixels: Buffer.alloc(4) };
  const cw = maxX - minX + 1, ch = maxY - minY + 1;
  const out = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) p.copy(out, y * cw * 4, ((minY + y) * w + minX) * 4, ((minY + y) * w + minX + cw) * 4);
  return { width: cw, height: ch, pixels: out };
}
const part1 = n => trim(dropSkinBg(decodePng(path.join(ROOT, 'parts', n + '.png'))));
const body = decodePng(path.join(ROOT, 'body.png'));
const EYE = { x: 160, y: 145 }, MOUTH = { x: 170, y: 206 };
const EYE_BOX = [80, 126, 240, 166];
const MOUTH_BOX = [154, 195, 190, 216];
/** 擦除区按列采样肤色填充：默认从框下方脸颊采；dir='up' 从框上方采（嘴下方是衣领） */
function eraseWithSkin(img, box, dir) {
  const [x0, y0, x1, y1] = box;
  for (let x = x0; x < x1; x++) {
    let c = null;
    if (dir === 'up') {
      for (let y = y0 - 3; y > y0 - 10 && y >= 0; y--) {
        const i = (y * img.width + x) * 4;
        if (img.pixels[i + 3] > 200) { c = [img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]]; break; }
      }
    } else {
      for (let y = y1 + 2; y < y1 + 8 && y < img.height; y++) {
        const i = (y * img.width + x) * 4;
        if (img.pixels[i + 3] > 200) { c = [img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]]; break; }
      }
    }
    if (!c) c = [235, 215, 215];
    // 上方肤色采样：跳过刘海发丝（发丝蓝>红），最多向上找 14 行
    let cu = null;
    for (let y = y0 - 1; y > y0 - 15 && y >= 0; y--) {
      const i = (y * img.width + x) * 4, p = img.pixels;
      if (p[i + 3] > 200 && p[i] >= p[i + 2] && p[i] > 190) { cu = [p[i], p[i + 1], p[i + 2]]; break; }
    }
    if (!cu) cu = c;
    const isHair = y => { const i = (y * img.width + x) * 4; return img.pixels[i + 3] > 200 && (img.pixels[i + 2] - img.pixels[i]) >= 10; };
    for (let y = y0; y < y1; y++) {
      if (isHair(y)) continue; // 刘海发丝保留，不擦
      const t = (y - y0) / Math.max(1, y1 - y0 - 1);
      const i = (y * img.width + x) * 4;
      // 边界羽化：框边 3px + 紧邻发丝的行半混，消除接缝
      const edge = Math.min(y - y0, y1 - 1 - y);
      let w = edge < 3 ? (edge + 1) / 4 : 1;
      if ((y > y0 && isHair(y - 1)) || (y < y1 - 1 && isHair(y + 1))) w = Math.min(w, 0.5);
      for (let k = 0; k < 3; k++) {
        const g = Math.round(cu[k] * (1 - t) + c[k] * t);
        img.pixels[i + k] = Math.round(g * w + img.pixels[i + k] * (1 - w));
      }
      img.pixels[i + 3] = 255;
    }
  }
}
/** 部件肤色统一到立绘肤色：只动部件里的肤色像素，睫毛/口腔线条不碰 */
function harmonizeSkin(part, target) {
  const p = part.pixels;
  let sr = 0, sg = 0, sb = 0, n = 0;
  const isS = i => p[i + 3] > 200 && p[i] > 200 && p[i + 1] > 170 && p[i + 2] > 150 && (p[i] - p[i + 1]) >= 0 && (p[i] - p[i + 1]) < 28 && (p[i] - p[i + 2]) < 70;
  for (let i = 0; i < p.length; i += 4) if (isS(i)) { sr += p[i]; sg += p[i + 1]; sb += p[i + 2]; n++; }
  if (!n) return part;
  const dr = target[0] - sr / n, dg = target[1] - sg / n, db = target[2] - sb / n;
  for (let i = 0; i < p.length; i += 4) if (isS(i)) {
    p[i] = Math.max(0, Math.min(255, Math.round(p[i] + dr)));
    p[i + 1] = Math.max(0, Math.min(255, Math.round(p[i + 1] + dg)));
    p[i + 2] = Math.max(0, Math.min(255, Math.round(p[i + 2] + db)));
  }
  return part;
}
/** 目标肤色＝原立绘眼区内的阴影肤色均值（眼区在刘海阴影下，比脸颊暗；
 *  排除眼白(min>235)、虹膜/头发(r<b)、睫毛线条(r<=200)） */
function bodySkinTarget(img) {
  const [x0, y0, x1, y1] = EYE_BOX;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * img.width + x) * 4, p = img.pixels;
    if (p[i + 3] > 200 && p[i] > 200 && p[i] >= p[i + 2] && Math.min(p[i], p[i + 1], p[i + 2]) <= 235) {
      r += p[i]; g += p[i + 1]; b += p[i + 2]; n++;
    }
  }
  return n ? [r / n, g / n, b / n] : [235, 215, 215];
}
/** 贴部件时边缘 4px 羽化：消除矩形底与脸的接缝 */
function overFeather(dst, src, ox, oy, fade) {
  const f = fade || 4;
  const s2 = { width: src.width, height: src.height, pixels: Buffer.from(src.pixels) };
  for (let y = 0; y < s2.height; y++) for (let x = 0; x < s2.width; x++) {
    const d = Math.min(x, y, s2.width - 1 - x, s2.height - 1 - y);
    if (d < f) { const i = (y * s2.width + x) * 4; s2.pixels[i + 3] = Math.round(s2.pixels[i + 3] * (d + 1) / (f + 1)); }
  }
  over(dst, s2, ox, oy);
}
// 眼睛统一宽 128；嘴巴按类型给目标宽（第一图集部件，同画风）
const EYE_W = 159; // 与立绘双眼宽 x80..239 对齐，闭眼才能盖住两只原眼
const eyeSrc = {
  open: () => part1('eyeOpen'), happy: () => part1('eyeHappy'),
  closed: () => part1('eyeClosed'), surprised: () => part1('eyeSurprised'),
  sad: () => part1('eyeSad'), angry: () => part1('eyeAngry')
};
const MOUTH_W = { mouthOpen: 26, mouthDot: 14, mouthSmile: 22, mouthLine: 22, mouthWavy: 24 };
const FACES = {
  happy: ['happy', 'mouthOpen'],
  surprised: ['surprised', 'mouthDot'],
  sad: ['sad', 'mouthWavy'],
  angry: ['angry', 'mouthLine'],
  shy: ['happy', 'mouthSmile'],
  blink: ['closed', null]
};
/** 原脸→目标脸 交叉淡化（同尺寸同布局，逐像素线性混合） */
function crossfade(a, b, t) {
  const out = Buffer.alloc(a.pixels.length);
  for (let i = 0; i < a.pixels.length; i += 4) {
    const aa = a.pixels[i + 3], ba = b.pixels[i + 3];
    const oa = aa * (1 - t) + ba * t;
    if (oa < 1) { out[i + 3] = 0; continue; }
    for (let k = 0; k < 3; k++) out[i + k] = Math.round((a.pixels[i + k] * aa * (1 - t) + b.pixels[i + k] * ba * t) / oa);
    out[i + 3] = Math.round(oa);
  }
  return { width: a.width, height: a.height, pixels: out };
}
const facesDir = path.join(ROOT, 'faces');
const transDir = path.join(facesDir, 'trans');
fs.mkdirSync(transDir, { recursive: true });
const names = Object.keys(FACES);
for (const name of names) {
  const [eyeN, mouthN] = FACES[name];
  const img = clone(body);
  eraseWithSkin(img, EYE_BOX);
  const SKIN_T = bodySkinTarget(body);
  let eye = harmonizeSkin(eyeSrc[eyeN](), SKIN_T);
  eye = scaleImg(eye, EYE_W / eye.width);
  overFeather(img, eye, Math.round(EYE.x - eye.width / 2), Math.round(EYE.y - eye.height / 2), 5);
  if (mouthN) {
    eraseWithSkin(img, MOUTH_BOX, 'up');
    let mo = harmonizeSkin(part1(mouthN), SKIN_T);
    mo = scaleImg(mo, MOUTH_W[mouthN] / mo.width);
    overFeather(img, mo, Math.round(MOUTH.x - mo.width / 2), Math.round(MOUTH.y - mo.height / 2), 3);
  }
  fs.writeFileSync(path.join(facesDir, name + '.png'), encodePng(img.width, img.height, img.pixels));
  // 过渡帧：55% 混合，渲染层先播它 90ms 再切全量，眨眼/换脸不再"啪"一下
  const mid = crossfade(body, img, 0.55);
  fs.writeFileSync(path.join(transDir, name + '.png'), encodePng(mid.width, mid.height, mid.pixels));
}
// 核对图：原脸 + 6 张换脸，缩 0.6 排一行
const s = 0.6, cw = Math.round(body.width * s), chh = Math.round(body.height * s), GAP = 8;
const list = [body, ...names.map(n => decodePng(path.join(facesDir, n + '.png')))];
const sheetW = list.length * (cw + GAP) + GAP, sheetH = chh + GAP * 2;
const sheet = Buffer.alloc(sheetW * sheetH * 4);
for (let i = 0; i < sheetW * sheetH; i++) { sheet[i * 4] = 110; sheet[i * 4 + 1] = 110; sheet[i * 4 + 2] = 110; sheet[i * 4 + 3] = 255; }
list.forEach((im, idx) => {
  const ox = GAP + idx * (cw + GAP), oy = GAP;
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const sx = Math.min(im.width - 1, Math.round(x / s)), sy = Math.min(im.height - 1, Math.round(y / s));
    const si = (sy * im.width + sx) * 4, a = im.pixels[si + 3];
    if (!a) continue;
    const di = ((oy + y) * sheetW + ox + x) * 4;
    for (let k = 0; k < 3; k++) sheet[di + k] = Math.round((im.pixels[si + k] * a + sheet[di + k] * (255 - a)) / 255);
  }
});
fs.writeFileSync(path.join(facesDir, '_preview.png'), encodePng(sheetW, sheetH, sheet));
console.log('表情脸', names.join(','), '已写入 faces/（含过渡帧 trans/）；核对图', sheetW + 'x' + sheetH);