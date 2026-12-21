// 拖拽跟踪器（纯逻辑，可单测）：双源坐标（渲染层屏幕坐标为主、OS 光标兜底）。
// 实证背景（2026-10-29 input.log）：远控把 press/move/up 压缩在 2ms 内成批注入，
// press 时 OS 光标已在终点（dOs=0）、渲染层一个 move 即达终点（dR=1744），
// 16ms 物理 tick 来不及执行 → 位置从未落实。
// 对策：move/up 事件到达即同步产生 apply 事件（调用方立即写 state+setPosition）；
// 采样起点=按下时的窗口位置与事件坐标（不用此刻已到终点的 OS 光标）；
// 成批拖拽（总时长<minThrowMs）不产生抛掷（计时失真）；速度限幅；仅 press→up 也不丢拖拽。
'use strict';

/** 取最近 windowMs 窗口首末样本估速（px/s），限幅 maxSpeed；dt<=1ms 返回 0 */
function throwVelocity(samples, windowMs, maxSpeed) {
  if (!samples || samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t >= windowMs) { first = samples[i]; break; }
    first = samples[i];
  }
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0.001) return { vx: 0, vy: 0 };
  let vx = (last.x - first.x) / dt, vy = (last.y - first.y) / dt;
  const s = Math.hypot(vx, vy);
  if (s > maxSpeed) { vx = vx / s * maxSpeed; vy = vy / s * maxSpeed; }
  return { vx, vy };
}

class DragTracker {
  constructor(opts) {
    this.o = Object.assign({
      thresholdPx: 6,      // 进入拖拽的位移阈值
      minThrowMs: 50,      // 总时长低于此值视为成批注入，不产生抛掷
      clickMs: 500,        // 未拖拽且时长小于此值 = 点击
      windowMs: 100,       // 抛掷速度采样窗口
      maxSpeed: 2600,      // 抛掷速度上限 px/s
      staleMs: 200,        // 渲染层坐标新鲜度
      timeoutMs: 120000    // 候选卡死保护
    }, opts || {});
    this.c = null;
  }
  get active() { return !!this.c; }
  get id() { return this.c ? this.c.id : null; }

  /** m: {id, ox, oy(窗口内抓取偏移), rsx, rsy(渲染层屏幕坐标), osx, osy(OS光标), t, wx, wy(按下时窗口位置)} */
  press(m) {
    this.c = {
      id: m.id, ox: m.ox, oy: m.oy,
      rsx0: m.rsx, rsy0: m.rsy, rsx: m.rsx, rsy: m.rsy, rendT: m.t,
      osx0: m.osx, osy0: m.osy,
      t0: m.t, began: false, source: null,
      // 首样本 = 事件起点（按下时窗口位置），不是此刻已到终点的 OS 光标
      samples: [{ x: m.wx, y: m.wy, t: m.t }]
    };
    return [];
  }

  _tryBegin(src, dR, dO) {
    const c = this.c;
    if (!c || c.began) return null;
    if (dR > this.o.thresholdPx) { c.began = true; c.source = 'renderer'; return { type: 'begin', id: c.id, source: 'renderer', dR, dO }; }
    if (src === 'tick' && dO > this.o.thresholdPx) { c.began = true; c.source = 'os'; return { type: 'begin', id: c.id, source: 'os', dR, dO }; }
    return null;
  }

  /** m: {id, rsx, rsy, t} —— 立即产生 apply（同步落实位置，不等物理 tick） */
  move(m) {
    const c = this.c;
    if (!c || c.id !== m.id) return [];
    c.rsx = m.rsx; c.rsy = m.rsy; c.rendT = m.t;
    const out = [];
    const b = this._tryBegin('move', Math.hypot(m.rsx - c.rsx0, m.rsy - c.rsy0), 0);
    if (b) out.push(b);
    if (c.began) {
      const x = m.rsx - c.ox, y = m.rsy - c.oy;
      c.samples.push({ x, y, t: m.t });
      if (c.samples.length > 40) c.samples.shift();
      out.push({ type: 'apply', id: c.id, x, y });
    }
    return out;
  }

  /** 物理 tick 兜底：渲染层坐标过期时用 OS 光标（本地无 move 事件场景） */
  tick(m) { // {osx, osy, t}
    const c = this.c;
    if (!c) return [];
    if (m.t - c.t0 > this.o.timeoutMs) { const id = c.id; this.c = null; return [{ type: 'cancel', id }]; }
    const out = [];
    const rendFresh = Number.isFinite(c.rsx) && (m.t - c.rendT) < this.o.staleMs;
    const dR = rendFresh ? Math.hypot(c.rsx - c.rsx0, c.rsy - c.rsy0) : 0;
    const dO = Math.hypot(m.osx - c.osx0, m.osy - c.osy0);
    const b = this._tryBegin('tick', dR, dO);
    if (b) out.push(b);
    if (c.began) {
      if (c.source === 'renderer' && rendFresh) {
        // move 已同步落实位置，tick 不重复写（避免过期 OS 坐标覆盖）
      } else {
        c.source = 'os';
        const x = m.osx - c.ox, y = m.osy - c.oy;
        c.samples.push({ x, y, t: m.t });
        if (c.samples.length > 40) c.samples.shift();
        out.push({ type: 'apply', id: c.id, x, y });
      }
    }
    return out;
  }

  /** m: {id, rsx?, rsy?, t} —— up 前先按最后实际渲染坐标落实最终位置，再结束拖拽 */
  up(m) {
    const c = this.c;
    if (!c || c.id !== m.id) return [];
    const out = [];
    const rx = Number.isFinite(m.rsx) ? m.rsx : c.rsx;   // blur 等无坐标场景回退最后已知渲染坐标
    const ry = Number.isFinite(m.rsy) ? m.rsy : c.rsy;
    const hasR = Number.isFinite(rx) && Number.isFinite(ry);
    const dR = hasR ? Math.hypot(rx - c.rsx0, ry - c.rsy0) : 0;
    const b = this._tryBegin('up', dR, 0);   // 仅 press→up（无 move）也不丢拖拽
    if (b) out.push(b);
    let fx = null, fy = null;
    if (c.began && hasR) {
      fx = rx - c.ox; fy = ry - c.oy;
      c.samples.push({ x: fx, y: fy, t: m.t });
      out.push({ type: 'apply', id: c.id, x: fx, y: fy });
    }
    const dur = m.t - c.t0;
    let vx = 0, vy = 0;
    if (c.began && dur >= this.o.minThrowMs) {
      const v = throwVelocity(c.samples, this.o.windowMs, this.o.maxSpeed);
      vx = v.vx; vy = v.vy;
    }
    out.push({ type: 'end', id: c.id, dragged: c.began, source: c.source, durMs: dur, click: !c.began && dur < this.o.clickMs, x: fx, y: fy, vx, vy });
    this.c = null;
    return out;
  }
}

module.exports = { DragTracker, throwVelocity };
