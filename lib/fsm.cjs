// lib/fsm.cjs —— 桌宠动作状态机（纯逻辑，可离线单测）
// 把「做动作 → 计时 → 帧真开播重计时 → 回待机」的令牌机制收敛到一个模块。
// 语义与旧 main.cjs 内联实现逐条对齐：
//   · act(p,m)：ms>0 时发令牌、记 busyUntil、挂回待机定时器；
//     只有「仍是本次动作持有者」的定时器才回待机（防连续动作互相清零）。
//   · onClipStart：渲染层报「帧加载完真开播」后从此刻重新计时（防加载耗时提前切回）。
//   · cancelActTimer：令牌作废（-1），拖动/拦截/跌倒接管时旧定时器全部失效。
//   · markInteract：任何互动把闲聊轮换推迟 IDLE_QUIET_MS，待机模式复位。
// 所有副作用（发消息/定时器/日志）通过 env 注入，本模块不依赖 Electron。
'use strict';

// 千千皮肤：旧 daisj 帧动作 → 程序化动作翻译表
const QQ_CLIP_MAP = {
  run_loop: 'walk', idle_fan: 'idle', idle_holdtea: 'idle', idle_sip: 'idle',
  bookkeeping: 'happy', idle_to_milktea: 'happy', umbrella: 'happy',
  task_done: 'happy', task_help: 'stumble', overtime_block: 'em_angry',   // 拦截=傲娇生气演出，演完循环保持到放行
  // 阶段2：真帧补齐后的直映射动作（同名帧序列存在时渲染层播真帧）
  pat: 'pat', happy: 'happy', stumble: 'stumble', sip: 'tea_long',   // 旧喝一口动作弃用：一律演新奶茶序列
  fall: 'fall',
  pat_wind: 'pat_wind', tea_long: 'tea_long',
  nap: 'nap', stretch: 'stretch', wave: 'wave', trash: 'trash',
  perch_sit: 'perch_sit', perch_lie: 'perch_lie',
  em_wise: 'em_wise', em_tired: 'em_tired', em_smile: 'em_smile', em_love: 'em_love',
  em_nod: 'em_nod', em_hug: 'em_hug', em_ask: 'em_ask', em_angry: 'em_angry',
  em_excited: 'em_excited', em_hehe: 'em_hehe', em_confident: 'em_confident',
  em_confused: 'em_confused', em_sad: 'em_sad', em_help: 'em_help', em_dizzy: 'em_dizzy', em_chin: 'em_chin'
};
// 一次性真帧演出时长兜底表：注册素材自带 ms（帧数/帧率自动对齐）优先，
// 这里只作未注册动作的回退值。nap 含站→打盹→坐起全程。
const QQ_CLIP_MS = { pat: 3100, happy: 1000, stumble: 1000, sip: 1000, nap: 3000, stretch: 1000, wave: 1000, trash: 2200,
  tea_long: 8000, pat_wind: 5000,   // 奶茶新序列192帧@24fps=8000ms
  em_wise: 2000, em_tired: 2000, em_smile: 2000, em_love: 2000, em_nod: 2000, em_hug: 2000, em_ask: 2000, em_angry: 2000,
  em_excited: 2000, em_hehe: 2000, em_confident: 2000, em_confused: 2000, em_sad: 2000, em_help: 2000, em_dizzy: 2000, em_chin: 2000 };
// 旧动作 → 情绪卡候选（从头顶弹出）
const QQ_EMOTE_MAP = {
  bookkeeping: ['一脸智慧', '千千懂啦'], idle_to_milktea: ['请喝奶茶'],
  umbrella: ['千千认可'], task_done: ['志在必得', '开心起飞'], task_help: ['没事我帮', '怎么回事'],
  overtime_block: ['千千生气'], idle_sip: ['咕噜咕噜'], idle_holdtea: ['请喝奶茶'],
  idle_fan: ['蓝发少女执扇轻笑']
};

/** 同好包动作消息翻译：旧动作名→中文动作名，一次性演出给足时长（拼贴120帧@12fps=10s） */
function qwenActMsg(m, map, clips) {
  if (!m) return { action: 'idle' };
  const out = Object.assign({}, m);
  if (m.pose) { out.action = 'idle'; delete out.pose; }
  const a = out.action || 'idle';
  const mapped = (map && map[a]) || a;
  const c = clips && clips[mapped];
  if (!c) return { action: 'idle', breath: true };
  out.action = mapped;
  if (!m.loop && !m.ms) out.ms = Math.round(c.count / c.fps * 1000);
  if (!m.loop) out.loop = false;
  return out;
}

/** 动作消息翻译：pose→idle；fall/pat 补演出时长；映射动作一次性演出标 loop 由主进程收尾 */
function qqActMsg(m, clips) {
  if (!m) return { action: 'idle' };
  const out = Object.assign({}, m);
  if (m.pose) { out.action = 'idle'; delete out.pose; }
  // 跌倒/摸头直接给帧演出时长：注册素材时长优先，回退兜底表
  else if (m.action === 'fall' && !m.ms) { const fc = clips && clips('fall'); out.ms = (fc && fc.ms) || QQ_CLIP_MS.fall || 750; out.loop = false; out.holdLast = true; }
  else if (m.action === 'pat' && !m.ms) {
    // 点击摸头单次演出：真帧播一遍定格末帧，等定时器回待机（用户要求触发一次就行）。
    // 悬停摸头才按间隔循环，走主进程 hover 会话，不在此加长。
    const pc = clips && clips('pat');
    out.ms = (pc && pc.ms) || QQ_CLIP_MS.pat || 3000;
    out.loop = false; out.holdLast = true;
  }
  else if (m.action && QQ_CLIP_MAP[m.action]) {
    const mapped = QQ_CLIP_MAP[m.action];
    const c = (clips && clips(mapped)) || null;
    // 时长优先用素材注册值（帧数/帧率自动对齐），回退常量表
    if (!m.loop && !m.ms) out.ms = (c && c.ms) || QQ_CLIP_MS[mapped] || 2200;
    // 循环属性尊重素材注册：注册为一次性的一律单次播+定格末帧等定时器收尾，
    // 不再强制 loop 导致演完跳回第一帧重播（循环PPT感的根因）。
    if (!m.loop) {
      const isLoop = c ? !!c.loop : false;   // 无素材表兜底也按一次性单次播，不再强制循环重播
      out.loop = isLoop;
      if (!isLoop) out.holdLast = true;
    }
    out.action = mapped;
  }
  return out;
}

/** 待机消息（与旧 idleMsg 等价）：千千一律呼吸站姿；daisj 扇扇/捧茶循环，其余站姿 */
function idleMsg(mode, qq, qwenIdle) {
  if (qwenIdle) return { action: qwenIdle, loop: true };
  if (qq) return { action: 'idle', breath: true };
  if (mode === 'idle_fan' || mode === 'idle_holdtea') return { action: mode, loop: true };
  return { action: 'idle', breath: true };
}

/**
 * @param {object} env
 *   isQq()            当前是否千千皮肤
 *   clips(name)       千千素材表（layout clips，含 ms/loop），供时长与循环属性对齐
 *   send(p,msg)       发 pet:action 消息
 *   backToIdle(p)     回待机（皮肤相关，由调用方给）
 *   isBlocked()       加班拦截是否进行中（拦截中不回待机）
 *   quietMs           互动后闲聊静默期（IDLE_QUIET_MS）
 *   now/setTimer/clearTimer  可注入时钟（默认真实时钟）
 */
function createFsm(env) {
  const now = env.now || (() => Date.now());
  const setTimer = env.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = env.clearTimer || ((h) => clearTimeout(h));
  let seq = 0;

  /** 让某只宠物做一个动作；ms>0 表示 ms 后自动回待机 */
  function act(p, m) {
    if (!p) return;
    if (env.isQwenpet && env.isQwenpet()) m = qwenActMsg(m, env.qwenMap && env.qwenMap(), env.qwenClips && env.qwenClips());
    else if (env.isQq()) m = qqActMsg(m, env.clips);
    env.send(p, m);
    if (m.ms && m.ms > 0) {
      // 令牌机制：只有「仍是本次动作的持有者」才回待机。
      // 否则连续动作时，前一个定时器会把后一个的 busyUntil 清零，导致人物永久停在某个姿势。
      const token = ++seq;
      p.busyToken = token;
      p.busyUntil = now() + m.ms;
      p.actName = m.action;   // 当前演出动作名（供防重复下发判断）
      const done = () => {
        if (p.busyToken !== token) return;      // 已被新动作/拦截/拖动覆盖
        p.busyToken = 0; p.busyUntil = 0; p.actPending = null;
        if (!env.isBlocked()) env.backToIdle(p);
      };
      if (p.actTimer) clearTimer(p.actTimer);
      p.actTimer = setTimer(done, m.ms);
      p.actPending = (m.action && m.action !== 'idle') ? { token, ms: m.ms, action: m.action, done } : null;
    }
  }

  /** 渲染层报「动作帧已加载、真正开始播放」：从这一刻重新计时 */
  function onClipStart(p, action) {
    const a = p && p.actPending;
    if (!a || a.action !== action || p.busyToken !== a.token) return;
    if (p.actTimer) clearTimer(p.actTimer);
    p.busyUntil = now() + a.ms;
    p.actTimer = setTimer(a.done, a.ms);
    p.actPending = null;
  }

  /** 作废某只宠物身上所有待触发的「回待机」定时器（进入拦截、开始拖动时用） */
  function cancelActTimer(p) {
    if (!p) return;
    p.busyToken = -1;
    p.busyUntil = 0;
  }

  /** 任何互动都推迟闲聊轮换：她先顾眼前的人，再自己玩 */
  function markInteract(p) {
    if (!p) return;
    const quiet = typeof env.quietMs === 'function' ? env.quietMs() : env.quietMs;
    p.lastInteract = now();
    p.idleMode = 'idle';
    p.idleNext = now() + quiet;
  }

  return { act, onClipStart, cancelActTimer, markInteract };
}

module.exports = { createFsm, qqActMsg, qwenActMsg, idleMsg, QQ_CLIP_MAP, QQ_EMOTE_MAP, QQ_CLIP_MS };