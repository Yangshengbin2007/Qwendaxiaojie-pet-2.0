// lib/companion.cjs —— 陪伴行为编排器（阶段4）
// 职责：
//   1) 主动行为节奏：早安问候（每天一次）、久坐提醒喝水、随机撒娇——全走状态机
//      say/emote 出口，频率有上限，她忙/被挡/隐藏时绝不打扰。
//   2) 情绪连续性：mood ∈ [-1,1] 缓变（温柔互动+、暴力行为-、随时间向 0 回归），
//      影响表情默认态与闲聊选句倾向。好感度规则完全不动（那是 affection.cjs 的事）。
//   3) 台词升级：用已配置的对话模型偶尔生成一句新闲聊，过底线黑名单后入本机缓存
//      （data/companion-cache.json），生成失败/没配 API 时回退 persona 静态台词。
// 红线：不伤害用户、不自称工具机器、不冷暴力；敏感拒答仍走 boundaries，不在此处放行。
'use strict';
const fs = require('fs');
const path = require('path');

const MORNING_LINES = [
  '早上好呀。今天也慢慢来，本小姐陪着你。',
  '早~新的一天，先喝口水再开工好不好？',
  '你来啦，本小姐等你好久了。今天也要顺顺利利的。'
];
const WATER_LINES = [
  '坐了好久啦，起来倒杯水，顺便伸个懒腰嘛。',
  '盯屏幕这么久，眼睛会累的……喝口水，歇两分钟，本小姐替你看着。',
  '一直忙都不喝水可不行哦，去倒一杯，本小姐等你回来。'
];
const COQUET_LINES = [
  '嘿嘿，突然想让你摸摸头，就一下下。',
  '你在忙呀……本小姐不吵你，就在旁边待着，偶尔看我一眼就好。',
  '今天有没有想本小姐？我可是有一点点想你了。',
  '忙完了记得夸夸我，我今天也很乖哦。'
];

function createCompanion(opts) {
  const dataDir = opts.dataDir;
  const getSettings = opts.getSettings;
  const log = opts.log || (() => {});
  const persona = opts.persona;
  const boundaries = opts.boundaries;
  const chatMod = opts.chatMod;
  // 运行时环境由主进程注入：() => ({ free, hidden, blockActive, commentBusy, taskBusy,
  //   affection: {value,level}|null, nick, hour, say(text,ms), emote(name), T(text) })
  const env = opts.env;
  const cacheFile = path.join(dataDir, 'companion-cache.json');

  // ---- 情绪值：缓变、向 0 回归；与好感度完全独立 ----
  let mood = 0;
  let lastDecay = Date.now();
  function decayMood(now) {
    const mins = (now - lastDecay) / 60000;
    if (mins <= 0) return;
    lastDecay = now;
    const step = 0.02 * mins;
    mood = mood > 0 ? Math.max(0, mood - step) : Math.min(0, mood + step);
  }
  function bump(delta, reason) {
    decayMood(Date.now());
    mood = Math.max(-1, Math.min(1, mood + Number(delta || 0)));
    if (reason) log('mood ' + (delta >= 0 ? '+' : '') + delta + '（' + reason + '）→ ' + mood.toFixed(2));
  }
  function getMood() { decayMood(Date.now()); return Math.round(mood * 100) / 100; }

  // 情绪 → 表情默认态候选（只影响"空闲时她像什么心情"，不强制打断任何动作）
  function emotePool() {
    if (mood >= 0.35) return ['千千一笑', '嘿嘿一笑', '哇库哇库', '千千喜欢'];
    if (mood <= -0.35) return ['怎么这样', '怎么回事', '算力不足'];
    return ['千千一笑', '千千托腮萌笑', '嘿嘿一笑'];
  }

  // ---- 新台词缓存（模型生成、黑名单过滤后入库） ----
  let cache = [];
  try {
    const arr = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (Array.isArray(arr)) cache = arr.filter(x => typeof x === 'string' && x).slice(-40);
  } catch (_) {}
  function saveCache() {
    try {
      const tmp = cacheFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(cache, null, 1), 'utf8');
      fs.renameSync(tmp, cacheFile);
    } catch (e) { log('companion 缓存保存失败: ' + e.message); }
  }
  // 底线黑名单：伤害/冷暴力/自称工具机器 一律不入库不使用
  const BLACKLIST = /你爱怎[样么]怎[样么]|爱咋咋|随便你|懒得理|烦死了|滚|闭嘴|工具|机器|程序而已|真笨|蠢|活该/;
  function lineAllowed(s) {
    const t = String(s || '').trim();
    if (!t || t.length < 6 || t.length > 60) return false;
    if (BLACKLIST.test(t)) return false;
    if (boundaries && boundaries.checkText(t).blocked) return false;
    return true;
  }

  let genBusy = false, lastGenAt = 0;
  /** 偶尔让对话模型写一句新闲聊（≥30分钟一次、缓存<12句才生成）；失败静默回退静态池 */
  async function maybeGenerateLine() {
    const s = getSettings() || {};
    if (genBusy || !s.chat || !s.chat.configured) return;
    const now = Date.now();
    if (now - lastGenAt < 30 * 60000 || cache.length >= 12) return;
    genBusy = true; lastGenAt = now;
    try {
      const r = await chatMod.send({
        chat: s.chat,
        text: '请以千问大小姐的口吻写一句全新的桌面陪伴闲聊台词：温柔体贴、20~40字、自称本小姐、' +
          '不称呼用户为主人、不嘲讽不冷暴力、不自称工具或机器。只输出这一句台词本身，不要引号不要解释。' +
          (cache.length ? '不要和这些重复：' + cache.slice(-4).join(' / ') : ''),
        history: [],
        persona: chatMod.makePersona ? chatMod.makePersona('', null) : undefined
      });
      const line = r && r.ok ? String(r.reply || '').replace(/^["'「『]|["'」』]$/g, '').trim() : '';
      if (lineAllowed(line) && !cache.includes(line) && !persona.GENTLE_CHAT_LINES.includes(line)) {
        cache.push(line);
        if (cache.length > 40) cache.shift();
        saveCache();
        log('companion 新台词入缓存：' + line);
      }
    } catch (e) { log('companion 台词生成失败（回退静态池）: ' + String(e.message).slice(0, 60)); }
    finally { genBusy = false; }
  }

  /** 闲聊选句：静态池为底，情绪偏暖时 35% 概率用模型生成的新句（有缓存才用） */
  function pickChatLine(recent, hour) {
    if (cache.length && mood > -0.2 && Math.random() < 0.35) {
      const used = Array.isArray(recent) ? recent : [];
      const pool = cache.filter(x => !used.includes(x));
      if (pool.length) return pool[Math.floor(Math.random() * pool.length)];
    }
    return persona.gentleChat(recent, hour);
  }

  // ---- 主动行为节奏 ----
  let timer = null;
  let morningDate = '';           // 早安每天一次
  let lastWaterAt = 0;            // 久坐提醒冷却
  let lastCoquetAt = 0;           // 撒娇冷却
  let activeSince = Date.now();   // 连续活跃起点（长时间没互动则重置）
  let lastSeenInteract = 0;

  function cfg() {
    const c = (getSettings() || {}).companion || {};
    return {
      enabled: c.enabled !== false,
      morning: c.morning !== false,
      waterMin: Math.max(30, Math.min(240, Number(c.waterMin) || 90)),
      coquetMin: Math.max(15, Math.min(240, Number(c.coquetMin) || 25))
    };
  }

  function tick() {
    const now = Date.now();
    decayMood(now);
    const e = env();
    if (!e) return;
    const c = cfg();
    if (!c.enabled) return;
    // 活跃追踪：有新互动就刷新连续活跃计时；超过 10 分钟没互动视为离开，重新起算
    if (e.lastInteract && e.lastInteract !== lastSeenInteract) {
      if (now - lastSeenInteract > 10 * 60000) activeSince = e.lastInteract;
      lastSeenInteract = e.lastInteract;
    }
    if (e.hidden || e.blockActive || e.commentBusy || e.taskBusy) return;
    const day = new Date().toISOString().slice(0, 10);
    const h = e.hour;
    // 1) 早安：7~10 点、每天一次、她空闲才说
    if (c.morning && h >= 7 && h < 10 && morningDate !== day && e.free) {
      morningDate = day;
      const mp = persona.pool('MORNING');
      const line = mp[Math.floor(Math.random() * mp.length)];
      e.say(e.T(line), 6000);
      if (e.emote) e.emote('千千一笑');
      log('companion 早安：' + line);
      return;
    }
    if (!e.free) return;
    // 2) 久坐提醒：连续活跃超过 waterMin 分钟（有互动痕迹）才提醒，冷却同长
    const aff = e.affection ? e.affection.value : 50;
    if (now - activeSince >= c.waterMin * 60000 && now - lastWaterAt >= c.waterMin * 60000 &&
        lastSeenInteract && now - lastSeenInteract < 5 * 60000) {
      lastWaterAt = now;
      activeSince = now;
      const wp = persona.pool('WATER');
      const line = wp[Math.floor(Math.random() * wp.length)];
      e.say(e.T(line), 6500);
      log('companion 久坐提醒：' + line);
      return;
    }
    // 3) 随机撒娇：好感>60、间隔≥coquetMin、每分钟 3% 概率——绝不刷屏
    if (aff > 60 && now - lastCoquetAt >= c.coquetMin * 60000 && Math.random() < 0.03) {
      lastCoquetAt = now;
      const cq = persona.pool('COQUET');
      const line = cq[Math.floor(Math.random() * cq.length)];
      e.say(e.T(line), 6000);
      if (e.emote) e.emote(mood >= 0 ? '千千托腮萌笑' : '千千一笑');
      log('companion 撒娇：' + line);
      return;
    }
    // 4) 台词升级后台补货（不阻塞、失败静默）
    maybeGenerateLine();
  }

  function start() {
    stop();
    timer = setInterval(tick, 60000);
    log('companion 编排器已启动（早安/久坐喝水/随机撒娇，情绪缓变）');
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  return { start, stop, tick, bump, getMood, emotePool, pickChatLine, lineAllowed, MORNING_LINES, WATER_LINES, COQUET_LINES };
}

module.exports = { createCompanion };