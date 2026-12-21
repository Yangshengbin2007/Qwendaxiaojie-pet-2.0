// 千问大小姐桌宠 · 素材测量脚本
// 读取 qwen_pet_assets（manifest.json + frames/*.png + images/*.png），
// 解码 PNG（仅支持 8bit RGBA，即 colorType=6 / bitDepth=8，本素材包全部如此），
// 扫描每段动作所有帧的「联合不透明包围盒」，输出 layout.json。
//
// 为什么需要联合包围盒：切换动作时按脚底中心点对齐，人物才不会跳位置。
// manifest.json 提供的 anchor_bottom_center 是权威脚底锚点，本脚本一并写入 layout.json，
// 并额外给出各素材缩放后的显示尺寸，供渲染层严格等比缩放（不拉伸、不改色）。
//
// 用法：node tools/measure-assets.cjs <素材目录> <输出layout.json>
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ALPHA_THRESHOLD = 8;   // alpha 大于此值视为「有内容」，过滤边缘抗锯齿的极淡像素

/** 解析 PNG 并返回 {width,height,pixels:Buffer(RGBA)}。仅支持 8bit RGBA 非隔行。 */
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG: ' + file);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const data = buf.subarray(dataStart, dataStart + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataStart + len + 4;   // +4 = CRC
  }
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error(`unsupported PNG format (bitDepth=${bitDepth} colorType=${colorType}): ${file}`);
  }
  if (interlace !== 0) throw new Error('interlaced PNG not supported: ' + file);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);   // 上一行（filter 需要）
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? cur[x - 4] : 0;       // 左
      const b = prev[x];                        // 上
      const c = x >= 4 ? prev[x - 4] : 0;       // 左上
      let v = line[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 255; break;
        case 2: v = (v + b) & 255; break;
        case 3: v = (v + ((a + b) >> 1)) & 255; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          v = (v + pr) & 255;
          break;
        }
        default: throw new Error('unknown PNG filter ' + filter + ' in ' + file);
      }
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, pixels: out };
}

/** 扫描不透明像素包围盒。返回 {minX,minY,maxX,maxY,area} 或 null（全透明）。 */
function opaqueBounds(img) {
  const { width, height, pixels } = img;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (pixels[row + x * 4 + 3] > ALPHA_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY, area: (maxX - minX + 1) * (maxY - minY + 1) };
}

function main() {
  const assetsDir = path.resolve(process.argv[2]);
  const outFile = path.resolve(process.argv[3]);
  if (!fs.existsSync(path.join(assetsDir, 'manifest.json'))) {
    console.error('素材目录缺少 manifest.json: ' + assetsDir);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(assetsDir, 'manifest.json'), 'utf8'));

  const layout = {
    generatedBy: 'tools/measure-assets.cjs',
    characterHeightPx: manifest.character_height_px,
    clips: {},
    images: {}
  };

  // 动作帧：合并所有帧的包围盒（联合盒），保证整段动画共用一套对齐参数
  for (const [name, clip] of Object.entries(manifest.clips || {})) {
    const dir = path.join(assetsDir, 'frames', clip.folder);
    const files = fs.readdirSync(dir).filter(f => /\.png$/i.test(f)).sort();
    if (files.length !== clip.frames) {
      console.error(`警告：${name} 期望 ${clip.frames} 帧，实际 ${files.length} 帧`);
    }
    let union = null;
    let framesMissing = 0;
    for (const f of files) {
      const img = decodePng(path.join(dir, f));
      if (img.width !== clip.width || img.height !== clip.height) {
        console.error(`警告：${name}/${f} 尺寸 ${img.width}x${img.height} 与 manifest ${clip.width}x${clip.height} 不符`);
      }
      const b = opaqueBounds(img);
      if (!b) { framesMissing++; continue; }
      if (!union) union = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
      else {
        union.minX = Math.min(union.minX, b.minX);
        union.minY = Math.min(union.minY, b.minY);
        union.maxX = Math.max(union.maxX, b.maxX);
        union.maxY = Math.max(union.maxY, b.maxY);
      }
    }
    if (!union) throw new Error('动作 ' + name + ' 所有帧全透明');
    layout.clips[name] = {
      folder: clip.folder,
      frames: files.length,
      files,                                       // 按播放顺序的文件名，渲染层直接用，不猜补零位数
      fps: clip.fps,
      width: clip.width,
      height: clip.height,
      anchor: clip.anchor_bottom_center,          // manifest 权威脚底锚点
      unionBounds: union,                          // 实测联合包围盒
      unionHeight: union.maxY - union.minY + 1,
      fullyTransparentFrames: framesMissing
    };
    console.log(`clip ${name}: ${files.length}帧 ${clip.fps}fps 画布${clip.width}x${clip.height} ` +
      `联合盒[${union.minX},${union.minY}]-[${union.maxX},${union.maxY}] 内容高${union.maxY - union.minY + 1}` +
      (framesMissing ? ` 全透明帧${framesMissing}` : ''));
  }

  // 静态图
  for (const [name, spec] of Object.entries(manifest.images || {})) {
    const file = path.join(assetsDir, spec.file);
    const img = decodePng(file);
    const b = opaqueBounds(img);
    if (!b) throw new Error('静态图 ' + name + ' 全透明');
    layout.images[name] = {
      file: spec.file,
      width: img.width,
      height: img.height,
      bounds: b,
      contentHeight: b.maxY - b.minY + 1,
      contentWidth: b.maxX - b.minX + 1,
      // 脚底中心点（实测）：内容底边中点
      anchor: [Math.round((b.minX + b.maxX) / 2), b.maxY]
    };
    console.log(`image ${name}: 画布${img.width}x${img.height} 内容盒[${b.minX},${b.minY}]-[${b.maxX},${b.maxY}] ` +
      `内容高${b.maxY - b.minY + 1} 脚底锚点[${Math.round((b.minX + b.maxX) / 2)},${b.maxY}]`);
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(layout, null, 2), 'utf8');
  console.log('\nlayout.json 已写入: ' + outFile);
}

main();
