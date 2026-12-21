// 模块化大小姐拼装器：全部素材同一画风（立绘 body.png + 第一图集 parts/，作者同套）。
// 1) 立绘切三层：torso（裙摆以上全部）、legL/legR（左右腿，从立绘本体抠出）
// 2) 第一图集弯腿部件按立绘直腿等比缩放 → 迈步帧的抬腿（画风一致）
// 3) 第一图集闭眼/笑眼部件去肤底、归一到立绘眼宽 → 眨眼/开心眼（画风一致）
// 4) 用部件拼 8 帧走路 + 6 帧跌倒（踉跄→坐地→爬起），统一画布同锚点
// 输出 puppet/*.png、puppet/_manifest.json、puppet/_preview.png，更新 layout.json clips
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..', 'assets', 'qianqian');
const CW = 560, CH = 540;
const ANCHOR = [280, 526];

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
function crop(img, x0, y0, x1, y1) {
  const w = x1 - x0, h = y1 - y0;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) img.pixels.copy(out, y * w * 4, ((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4);
  return { width: w, height: h, pixels: out };
}
function blank(w, h) { return { width: w, height: h, pixels: Buffer.alloc(w * h * 4) }; }
/** 把 src 贴到 dst 的 (ox,oy)，src 里 alpha<8 跳过 */
function blit(dst, src, ox, oy) {
  for (let y = 0; y < src.height; y++) {
    const ty = oy + y; if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = ox + x; if (tx < 0 || tx >= dst.width) continue;
      const si = (y * src.width + x) * 4;
      if (src.pixels[si + 3] < 8) continue;
      const di = (ty * dst.width + tx) * 4;
      dst.pixels[di] = src.pixels[si]; dst.pixels[di + 1] = src.pixels[si + 1];
      dst.pixels[di + 2] = src.pixels[si + 2]; dst.pixels[di + 3] = src.pixels[si + 3];
    }
  }
}
/** 绕 (px,py) 旋转 src 后贴到 dst 的 (ox,oy)（ox,oy 是未旋转时的左上角；旋转轴心=src 内 (px,py)） */
function blitRot(dst, src, ox, oy, px, py, ang) {
  const cos = Math.cos(ang), sin = Math.sin(ang);
  const ax = ox + px, ay = oy + py;
  // 目标包围盒
  const corners = [[0, 0], [src.width, 0], [0, src.height], [src.width, src.height]].map(([x, y]) => {
    const dx = x - px, dy = y - py;
    return [ax + dx * cos - dy * sin, ay + dx * sin + dy * cos];
  });
  const minX = Math.max(0, Math.floor(Math.min(...corners.map(c => c[0]))));
  const maxX = Math.min(dst.width - 1, Math.ceil(Math.max(...corners.map(c => c[0]))));
  const minY = Math.max(0, Math.floor(Math.min(...corners.map(c => c[1]))));
  const maxY = Math.min(dst.height - 1, Math.ceil(Math.max(...corners.map(c => c[1]))));
  for (let ty = minY; ty <= maxY; ty++) for (let tx = minX; tx <= maxX; tx++) {
    const dx = tx - ax, dy = ty - ay;
    const sx = Math.round(px + dx * cos + dy * sin), sy = Math.round(py - dx * sin + dy * cos);
    if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
    const si = (sy * src.width + sx) * 4;
    if (src.pixels[si + 3] < 8) continue;
    const di = (ty * dst.width + tx) * 4;
    dst.pixels[di] = src.pixels[si]; dst.pixels[di + 1] = src.pixels[si + 1];
    dst.pixels[di + 2] = src.pixels[si + 2]; dst.pixels[di + 3] = src.pixels[si + 3];
  }
}
/** 去连通肤色底（flood from edges） */
function dropSkinBg(img) {
  const { width: w, height: h, pixels: p } = img;
  const isSkin = i => { const r = p[i], g = p[i + 1], b = p[i + 2]; return p[i + 3] > 200 && r > 235 && g > 195 && g < 240 && b > 185 && b < 235 && r > g && g > b; };
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x); stack.push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w); stack.push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (seen[i]) continue; seen[i] = 1;
    if (!isSkin(i * 4)) continue;
    p[i * 4 + 3] = 0;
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
  if (maxX < 0) return blank(1, 1);
  return crop(img, minX, minY, maxX + 1, maxY + 1);
}

// ---------- 素材 ----------
const body = decodePng(path.join(ROOT, 'body.png'));      // 324x487
const p1 = n => decodePng(path.join(ROOT, 'parts', n + '.png'));
const LEG_TOP = 378;          // 裙摆下缘（腿根）
const LEG_SPLIT = 168;        // 左右腿分界
// 上身层：整幅尺寸，腿区清掉
const torso = { width: body.width, height: body.height, pixels: Buffer.from(body.pixels) };
for (let y = LEG_TOP; y < body.height; y++) torso.pixels.fill(0, (y * body.width) * 4, (y * body.width + body.width) * 4);
// 左右腿层：整幅尺寸，只保留本侧腿区
function legLayer(x0, x1) {
  const L = blank(body.width, body.height);
  for (let y = LEG_TOP; y < body.height; y++)
    body.pixels.copy(L.pixels, (y * body.width + x0) * 4, (y * body.width + x0) * 4, (y * body.width + x1) * 4);
  return L;
}
const legL = legLayer(0, LEG_SPLIT), legR = legLayer(LEG_SPLIT, body.width);
// 图集弯腿（同画风）：按立绘直腿高等比缩放
const straightRef = trim(crop(body, 110, LEG_TOP, 166, 484));   // 左直腿参考
const legH = straightRef.height;
const bentLraw = trim(p1('legBentL')), bentRraw = trim(p1('legBentR'));
const bentL = scaleImg(bentLraw, legH / bentLraw.height);
const bentR = scaleImg(bentRraw, legH / bentRraw.height);
// 同画风闭眼/笑眼：去肤底→trim→归一到立绘双眼宽 159（x80..239）
const EYE_DST = { x: 80, y: 126, w: 159 };   // 立绘双眼覆盖区
function fitEyes(name) {
  const e = trim(dropSkinBg(p1(name)));
  const s = scaleImg(e, EYE_DST.w / e.width);
  return s;
}
const eyesClosed = fitEyes('eyeClosed');
const eyesHappy = fitEyes('eyeHappy');
// 立绘眼区擦除层（用眼下脸颊肤色按列填充）
const EYE_BOX = [98, 129, 236, 163];
function eraseEyes(img) {
  const [x0, y0, x1, y1] = EYE_BOX;
  for (let x = x0; x < x1; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y1 + 2; y < y1 + 8; y++) { const i = (y * img.width + x) * 4; r += img.pixels[i]; g += img.pixels[i + 1]; b += img.pixels[i + 2]; n++; }
    r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
    for (let y = y0; y < y1; y++) { const i = (y * img.width + x) * 4; img.pixels[i] = r; img.pixels[i + 1] = g; img.pixels[i + 2] = b; img.pixels[i + 3] = 255; }
  }
  return img;
}
// torso 变体：闭眼版 / 笑眼版（供眨眼与开心表情）
function torsoWithEyes(eyes) {
  const t = { width: torso.width, height: torso.height, pixels: Buffer.from(torso.pixels) };
  eraseEyes(t);
  blit(t, eyes, EYE_DST.x, EYE_DST.y + Math.round((37 - eyes.height) / 2));
  return t;
}
const torsoBlink = torsoWithEyes(eyesClosed);
const torsoHappy = torsoWithEyes(eyesHappy);

// ---------- 拼帧 ----------
// 画布坐标：立绘左上角放 (OX,OY)，脚底中心=ANCHOR
const OX = ANCHOR[0] - Math.round(body.width / 2);   // 280-162=118
const OY = ANCHOR[1] - body.height;                  // 526-487=39
// 腿根关节（画布坐标）：左(138,417) 右(196,417) 附近
const HIP_L = { x: OX + 138, y: OY + LEG_TOP };
const HIP_R = { x: OX + 198, y: OY + LEG_TOP };
function canvas() { return blank(CW, CH); }
function putTorso(c, t, dy) { blit(c, t, OX, OY + (dy || 0)); }
function putLegStraight(c, layer, hip, ang, dy) {
  blitRot(c, layer, OX, OY + (dy || 0), hip.x - OX, hip.y - OY - (dy || 0), ang);
}
// 弯腿贴图：部件"脚底中心"落到目标点（正常脚位或抬起位），保证脚不悬空、腿根藏进裙摆
function putBentAt(c, bent, footX, footY) {
  blit(c, bent, Math.round(footX - bent.width / 2), Math.round(footY - bent.height));
}
// 走路 8 帧：直腿绕髋摆动 + 弯腿抬脚交替，身体轻微起伏
// 相位: 0 左前右后 / 2 左抬腿 / 4 右前左后 / 6 右抬腿
const walkFrames = [];
const WALK_POSES = [
  { la: -0.22, ra: 0.20, lb: false, rb: false, dy: 0 },
  { la: -0.10, ra: 0.10, lb: false, rb: false, dy: -3 },
  { la: 0.05, ra: -0.05, lb: true, rb: false, dy: -5 },
  { la: 0.16, ra: -0.14, lb: false, rb: false, dy: -3 },
  { la: 0.22, ra: -0.20, lb: false, rb: false, dy: 0 },
  { la: 0.10, ra: -0.10, lb: false, rb: false, dy: -3 },
  { la: -0.05, ra: 0.05, lb: false, rb: true, dy: -5 },
  { la: -0.16, ra: 0.14, lb: false, rb: false, dy: -3 },
];
for (const p of WALK_POSES) {
  const c = canvas();
  // 后腿先画，再上身，再前腿（弯腿=抬起来的腿画最上层）
  putLegStraight(c, legR, HIP_R, p.ra, p.dy);
  putLegStraight(c, legL, HIP_L, p.la, p.dy);
  putTorso(c, torso, p.dy);
  // 抬腿：脚离地 26px、向前 12px（部件本身膝弯朝前）
  if (p.lb) putBentAt(c, bentL, OX + 138 + 12, ANCHOR[1] - 26 + p.dy);
  if (p.rb) putBentAt(c, bentR, OX + 198 - 12, ANCHOR[1] - 26 + p.dy);
  walkFrames.push(c);
}
// 跌倒 6 帧：踉跄(倾斜)→前扑(大倾角)→坐地(弯腿收拢+身体下沉)→坐地→撑地→站起
const fallFrames = [];
{
  // f0 踉跄：整体绕脚底转 0.18
  const c = canvas();
  const whole = blank(body.width, body.height);
  blit(whole, legL, 0, 0); blit(whole, legR, 0, 0); blit(whole, torso, 0, 0);
  blitRot(c, whole, OX, OY, 162, body.height, 0.18);
  fallFrames.push(c);
}
{
  // f1 前扑：转 0.55，眼睛换惊讶（用原眼即可，倾角表达）
  const c = canvas();
  const whole = blank(body.width, body.height);
  blit(whole, legL, 0, 0); blit(whole, legR, 0, 0); blit(whole, torso, 0, 0);
  blitRot(c, whole, OX, OY, 162, body.height, 0.55);
  fallFrames.push(c);
}
for (let k = 0; k < 2; k++) {
  // f2/f3 坐地：身体下沉到裙摆贴地，双腿弯腿收在身前地面
  const c = canvas();
  const DY = 132;                       // 裙摆下缘(378)+132≈脚底 526 → 裙摆坐地
  putTorso(c, torso, DY);
  // 腿在裙前：坐姿双腿伸在身前
  putBentAt(c, bentL, OX + 122, ANCHOR[1]);
  putBentAt(c, bentR, OX + 214, ANCHOR[1]);
  fallFrames.push(c);
}
{
  // f4 撑地：下沉 48，微倾
  const c = canvas();
  const DY = 48;
  const whole = blank(body.width, body.height);
  blit(whole, legL, 0, 0); blit(whole, legR, 0, 0); blit(whole, torso, 0, DY);
  blitRot(c, whole, OX, OY, 162, body.height + DY, 0.12);
  fallFrames.push(c);
}
{
  // f5 站起（回正）
  const c = canvas();
  putLegStraight(c, legL, HIP_L, 0, 0);
  putLegStraight(c, legR, HIP_R, 0, 0);
  putTorso(c, torso, 0);
  fallFrames.push(c);
}

// ---------- 输出 ----------
const puppetDir = path.join(ROOT, 'puppet');
fs.mkdirSync(puppetDir, { recursive: true });
const manifest = {
  canvas: { w: CW, h: CH, anchor: ANCHOR },
  bodyOrigin: [OX, OY],
  hips: { L: [HIP_L.x - OX, HIP_L.y - OY], R: [HIP_R.x - OX, HIP_R.y - OY] },
  eyeBox: EYE_BOX, eyeDst: EYE_DST,
  parts: {}
};
for (const [name, img] of Object.entries({ torso, torsoBlink, torsoHappy, legL, legR, bentL, bentR, eyesClosed, eyesHappy })) {
  fs.writeFileSync(path.join(puppetDir, name + '.png'), encodePng(img.width, img.height, img.pixels));
  manifest.parts[name] = { w: img.width, h: img.height };
}
const walkDir = path.join(ROOT, 'frames', 'walk');
const fallDir = path.join(ROOT, 'frames', 'fall');
fs.mkdirSync(walkDir, { recursive: true });
fs.mkdirSync(fallDir, { recursive: true });
const walkFiles = walkFrames.map((c, i) => {
  const f = 'f' + String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(walkDir, f), encodePng(CW, CH, c.pixels));
  return f;
});
const fallFiles = fallFrames.map((c, i) => {
  const f = 'f' + String(i).padStart(2, '0') + '.png';
  fs.writeFileSync(path.join(fallDir, f), encodePng(CW, CH, c.pixels));
  return f;
});
// 预览：走路 8 帧 + 跌倒 6 帧 缩 0.42 两排灰底
{
  const S = 0.42, fw = Math.round(CW * S), fh = Math.round(CH * S), gap = 8;
  const cols = 8, rows = 2;
  const PW = gap + cols * (fw + gap), PH = gap + rows * (fh + gap);
  const pv = blank(PW, PH);
  for (let i = 0; i < pv.width * pv.height; i++) { pv.pixels[i * 4] = 128; pv.pixels[i * 4 + 1] = 128; pv.pixels[i * 4 + 2] = 128; pv.pixels[i * 4 + 3] = 255; }
  const all = [...walkFrames, ...fallFrames];
  all.forEach((c, i) => {
    const small = scaleImg(c, S);
    const col = i % cols, row = (i / cols) | 0;
    blit(pv, small, gap + col * (fw + gap), gap + row * (fh + gap));
  });
  fs.writeFileSync(path.join(puppetDir, '_preview.png'), encodePng(PW, PH, pv.pixels));
}
// layout.json：clips 指向新帧；puppet 元数据入 layout
const layoutFile = path.join(ROOT, 'layout.json');
const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
layout.clips = {
  walk: { folder: 'frames/walk', files: walkFiles, fps: 10, loop: true, width: CW, height: CH, anchor: ANCHOR },
  fall: { folder: 'frames/fall', files: fallFiles, fps: 2.5, loop: false, width: CW, height: CH, anchor: ANCHOR }
};
layout.puppet = manifest;
fs.writeFileSync(layoutFile, JSON.stringify(layout, null, 2));
console.log('拼装完成：走路', walkFiles.length, '帧 跌倒', fallFiles.length, '帧；部件', Object.keys(manifest.parts).length, '件；预览 puppet/_preview.png');