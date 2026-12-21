// 千问大小姐 · 素材几何
// 把 assets/daisj/layout.json 换算成渲染层可直接使用的显示参数。
//
// 三条硬约束（来自素材说明.md）：
//   1. 只等比缩放：每个素材的显示宽高都乘同一个系数 s，绝不拉伸、不改色。
//   2. 角色高度统一：静态图内容高 720px、动作帧内容高 483~491px，
//      一律按「内容高 → CHAR_HEIGHT」归一，保证切动作时人物大小一致。
//   3. 脚底中心点对齐：每个素材带 anchor（脚底中心），显示时让 anchor 落在
//      窗口内同一个「立足点」上，切换动作人物不会跳位置。
'use strict';

/** 角色标准高度（px，scale=1 时）。素材包 character_height_px = 480。 */
const CHAR_HEIGHT = 480;

/**
 * 窗口留白（px，scale=1 时）。
 * PAD_TOP 要能容纳呼吸放大的头顶余量（约 1.8% × 485 ≈ 9px）；
 * PAD_BOTTOM 要能容纳锚点到画布底边的最大距离（实测 idle_to_milktea 为 9px）；
 * 留白不足会裁掉帽尖或裙摆，故取整数上限再加余量。
 */
const PAD_X = 16;
const PAD_TOP = 18;
const PAD_BOTTOM = 14;

/**
 * 由 layout.json 生成几何参数。
 * @param {object} layout measure-assets.cjs 产出的 layout.json
 * @param {number} [charHeight] 角色标准高度，默认 480
 * @returns {{
 *   charHeight:number,
 *   base:{w:number,h:number},
 *   foot:{x:number,y:number},
 *   images:Object<string,{file:string,w:number,h:number,ax:number,ay:number}>,
 *   clips:Object<string,{folder:string,files:string[],fps:number,w:number,h:number,ax:number,ay:number,holdLast:boolean,loop:boolean}>
 * }}
 */
function buildGeometry(layout, charHeight) {
  const CH = Number(charHeight) || CHAR_HEIGHT;
  if (!layout || typeof layout !== 'object') throw new Error('assets-geometry: layout 为空');
  if (!layout.images || !layout.clips) throw new Error('assets-geometry: layout 缺少 images/clips');

  const images = {};
  const clips = {};
  let maxW = 0, maxH = 0;

  /** 单个素材的等比系数：内容高归一到 CH。内容高缺失时退回画布高，避免除零。 */
  const scaleOf = (canvasH, contentH) => {
    const c = Number(contentH) > 0 ? Number(contentH) : Number(canvasH);
    if (!(c > 0)) throw new Error('assets-geometry: 素材内容高非法');
    return CH / c;
  };

  for (const [name, im] of Object.entries(layout.images)) {
    const s = scaleOf(im.height, im.contentHeight);
    const w = Math.max(1, Math.round(im.width * s));
    const h = Math.max(1, Math.round(im.height * s));
    const ax = im.anchor[0] * s;
    const ay = im.anchor[1] * s;
    images[name] = { file: im.file, w, h, ax, ay, srcW: im.width, srcH: im.height };
    maxW = Math.max(maxW, w);
    maxH = Math.max(maxH, h);
  }

  // 动作播放方式（来自素材说明.md）
  const CLIP_RULES = {
    idle_to_milktea: { loop: false, holdLast: true },   // 播一次，停在递奶茶帧
    run_loop: { loop: true, holdLast: false },           // 循环小跑
    overtime_block: { loop: false, holdLast: true },     // 播一次，停在「大」字帧
    bookkeeping: { loop: false, holdLast: true },        // 播一次（首尾相同）
    umbrella: { loop: false, holdLast: true },           // 播一次，停在拿伞帧
    // 自己待着的待机状态（用户没跟她玩的时候轮换）
    idle_fan: { loop: true, holdLast: false },           // 拎挎包、慢悠悠扇扇子（首尾同帧，无缝循环）
    idle_holdtea: { loop: true, holdLast: false },       // 捧着奶茶发呆（首尾同帧，无缝循环）
    idle_sip: { loop: false, holdLast: true },           // 吸一口奶茶，回到捧杯姿势
    // 千千真帧动作
    pat_wind: { loop: true, holdLast: false },          // 最初版被风吹摸头：首尾同帧无缝循环
    tea_long: { loop: false, holdLast: true },          // 长奶茶序列只播一次，停在递给你帧
    // 任务提醒
    task_done: { loop: false, holdLast: false },         // 开心挥手：我做完了，快来看看！
    task_help: { loop: false, holdLast: false }          // 着急合手：救救我，需要你来看一下！
  };

  for (const [name, cl] of Object.entries(layout.clips)) {
    const s = scaleOf(cl.height, cl.unionHeight);
    const w = Math.max(1, Math.round(cl.width * s));
    const h = Math.max(1, Math.round(cl.height * s));
    const ax = cl.anchor[0] * s;
    const ay = cl.anchor[1] * s;
    const rule = CLIP_RULES[name] || { loop: false, holdLast: true };
    clips[name] = {
      folder: cl.folder, files: cl.files, fps: cl.fps,
      // frames = 实测帧文件数（files.length），主进程用 frames/fps 计算动画时长；
      // 缺失会让时长变 NaN，导致动作刚播就被「立即回待机」打断。
      frames: Array.isArray(cl.files) ? cl.files.length : (cl.frames || 0),
      w, h, ax, ay, srcW: cl.width, srcH: cl.height,
      loop: rule.loop, holdLast: rule.holdLast,
      // 离线拼贴（tools/build-sheets.py 产出）：整张解码一次、drawImage 裁帧，
      // 根除逐帧独立位图的纹理颠簸。无拼贴的旧素材自动走逐帧回退路径。
      sheet: cl.sheet || null
    };
    maxW = Math.max(maxW, w);
    maxH = Math.max(maxH, h);
  }

  const base = { w: maxW + PAD_X * 2, h: maxH + PAD_TOP + PAD_BOTTOM };
  // 立足点：窗口水平中心、距底部 PAD_BOTTOM。所有素材的 anchor 都对齐到这里。
  const foot = { x: base.w / 2, y: base.h - PAD_BOTTOM };

  return { charHeight: CH, base, foot, images, clips };
}

/**
 * 按用户缩放系数换算窗口尺寸（仍是等比：宽高同乘 scale）。
 * @returns {{w:number,h:number}}
 */
function windowSize(geo, scale) {
  const s = Number(scale) || 1;
  return { w: Math.max(1, Math.round(geo.base.w * s)), h: Math.max(1, Math.round(geo.base.h * s)) };
}

module.exports = { buildGeometry, windowSize, CHAR_HEIGHT, PAD_X, PAD_TOP, PAD_BOTTOM };
