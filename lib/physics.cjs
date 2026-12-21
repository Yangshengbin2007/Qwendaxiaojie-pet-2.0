// 纯物理模块：多桌宠同屏运动、拖拽、抛掷、边缘反弹、互相碰撞弹开。
// 坐标统一为 Electron DIP 像素，(x,y) 为窗口左上角，w/h 为窗口尺寸。
// 不依赖 Electron，便于单元测试。
'use strict';

const GRAVITY = 1800;          // px/s^2
const GROUND_FRICTION = 0.86;
const AIR_DRAG = 0.995;
const WALL_RESTITUTION = 0.62;
const PET_RESTITUTION = 0.85;
const MAX_SPEED = 2600;

function sizeOf(p) { return { w: p.w || 2 * (p.r || 50), h: p.h || 2 * (p.r || 50) }; }
function centerOf(p) { const s = sizeOf(p); return { x: p.x + s.w / 2, y: p.y + s.h * 0.55 }; }
function radiusOf(p) { const s = sizeOf(p); return p.r || Math.min(s.w, s.h) * 0.42; }

function clampSpeed(v) {
  const s = Math.hypot(v.vx, v.vy);
  if (s > MAX_SPEED) { v.vx = v.vx / s * MAX_SPEED; v.vy = v.vy / s * MAX_SPEED; }
  return v;
}

/**
 * 推进一步世界状态。
 * pets: [{id,x,y,w,h,vx,vy,dragging,grounded}]（原地修改）
 * area: {x,y,width,height} 屏幕工作区（DIP）
 * dt: 秒
 * 返回事件：wall-bounce / pet-collision / grounded
 */
function stepWorld(pets, area, dt) {
  const events = [];
  const right = area.x + area.width;
  const bottom = area.y + area.height;

  for (const p of pets) {
    const s = sizeOf(p);
    if (p.dragging) { p.vx = 0; p.vy = 0; continue; }
    if (p.perched) { p.vx = 0; p.vy = 0; p.grounded = true; continue; }
    if (p.gentleFall) {
      // 软着陆（调位置）：不积累重力，匀速慢落，落地冲击天然低于跌倒阈值
      p.vy = Math.min(p.vy + GRAVITY * dt, 420);
      p.vx *= AIR_DRAG;
    } else {
      p.vy += GRAVITY * dt;
      p.vx *= AIR_DRAG; p.vy *= AIR_DRAG;
      clampSpeed(p);
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (p.x < area.x) { p.x = area.x; if (p.vx < 0) { p.vx = -p.vx * WALL_RESTITUTION; events.push({ type: 'wall-bounce', id: p.id, side: 'left' }); } }
    if (p.x + s.w > right) { p.x = right - s.w; if (p.vx > 0) { p.vx = -p.vx * WALL_RESTITUTION; events.push({ type: 'wall-bounce', id: p.id, side: 'right' }); } }
    if (p.y < area.y) { p.y = area.y; if (p.vy < 0) { p.vy = -p.vy * WALL_RESTITUTION; events.push({ type: 'wall-bounce', id: p.id, side: 'top' }); } }
    const wasAir = !p.grounded;
    if (p.y + s.h > bottom) {
      p.y = bottom - s.h;               // 完整留在工作区内，不裁切
      if (p.vy > 0) {
        // 只有「从空中落到地面」才算落地。已经站在地面上时，主进程掉帧（dt 触到上限）
        // 会让重力在单帧内积累出假速度（1800*0.05=90 > 60），若不过滤就会被误判成落地，
        // 上层据此反复回到待机，把正在播的待机动画打断成静态姿势，视觉上表现为画面闪烁。
        // 软着陆即使贴地松手（wasAir=false、速度不足60）也要发温和落地事件：
        // 否则轻轻放下永远等不到落地回待机，人物定格在拖动惊讶姿势（用户实测反馈）。
        if ((p.vy > 60 && wasAir) || p.gentleFall) events.push({ type: 'wall-bounce', id: p.id, side: 'bottom', impact: Math.round(p.vy), gentle: !!p.gentleFall });
        if (p.gentleFall) { p.vy = 0; p.gentleFall = false; }
        else {
          // 微弹跳自激根治：反弹速度低于阈值时直接贴地归零。
          // 旧阈值40太小：impact≈90 → 反弹55.8 > 40 → 窗口上移2px+ → grounded翻转 →
          // 下一拍又算「空中落地」→ 假落地事件风暴 + 窗口每拍上下抖 = 用户看到的「又跳又闪」。
          // 阈值150（≈落地速度242以下全部不反弹）彻底掐断自激；真摔（impact>560）仍正常弹跳。
          p.vy = -p.vy * WALL_RESTITUTION;
          if (Math.abs(p.vy) < 150) p.vy = 0;
        }
      }
      p.vx *= GROUND_FRICTION;
      if (Math.abs(p.vx) < 8) p.vx = 0;
      // 站地吸附：已在地面且垂直速度不大时直接钉住地面，不让重力积累出假速度
      if (!wasAir && Math.abs(p.vy) < 150) p.vy = 0;
      p.grounded = true;
      if (wasAir && p.vy === 0) events.push({ type: 'grounded', id: p.id });
    } else if (p.y + s.h < bottom - 2) {
      p.grounded = false;
    }
  }

  for (let i = 0; i < pets.length; i++) {
    for (let j = i + 1; j < pets.length; j++) {
      const a = pets[i], b = pets[j];
      const ca = centerOf(a), cb = centerOf(b);
      let dx = cb.x - ca.x, dy = cb.y - ca.y;
      let dist = Math.hypot(dx, dy);
      const minDist = radiusOf(a) + radiusOf(b);
      if (dist >= minDist || minDist === 0) continue;
      if (dist < 0.0001) { dx = 1; dy = 0; dist = 1; }
      const nx = dx / dist, ny = dy / dist;
      const overlap = minDist - dist;
      if (a.dragging && !b.dragging) { b.x += nx * overlap; b.y += ny * overlap; }
      else if (b.dragging && !a.dragging) { a.x -= nx * overlap; a.y -= ny * overlap; }
      else if (!a.dragging && !b.dragging) {
        a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
        b.x += nx * overlap / 2; b.y += ny * overlap / 2;
      }
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const velAlongNormal = rvx * nx + rvy * ny;
      if (velAlongNormal > 0) continue;
      const imp = -(1 + PET_RESTITUTION) * velAlongNormal / 2;
      if (!a.dragging) { a.vx -= imp * nx; a.vy -= imp * ny; }
      if (!b.dragging) { b.vx += imp * nx; b.vy += imp * ny; }
      events.push({ type: 'pet-collision', a: a.id, b: b.id, strength: Math.abs(velAlongNormal) });
    }
  }
  return events;
}

function throwVelocity(samples) {
  if (!samples || samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t >= 100) { first = samples[i]; break; }
    first = samples[i];
  }
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0.001) return { vx: 0, vy: 0 };
  return clampSpeed({ vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt });
}

module.exports = { stepWorld, throwVelocity, GRAVITY, WALL_RESTITUTION, PET_RESTITUTION };
