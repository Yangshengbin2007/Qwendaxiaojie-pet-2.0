// 千千好感度：只增不减是常态——只有暴力/伤害行为才扣，隐藏/退出/敏感拒答一律不扣。
// 好感度影响「互动权重」：主动散步、冒泡陪伴、点击回应丰富度随好感升降。
'use strict';
const fs = require('fs');

const DEFAULT_VALUE = 60;

function createAffection(file, log) {
  let data = { value: DEFAULT_VALUE, history: [] };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && Number.isFinite(j.value)) data = { value: j.value, history: Array.isArray(j.history) ? j.history.slice(-40) : [] };
  } catch {}

  function save() {
    // 原子写：先写临时文件再改名，断电/崩溃不会留下半截 JSON
    try {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, file);
    } catch (e) { log && log('好感度保存失败：' + (e && e.message)); }
  }
  function level() {
    const v = data.value;
    if (v < 30) return '委屈';
    if (v < 60) return '熟悉';
    if (v < 85) return '亲近';
    return '亲密';
  }
  // 每日扣分上限：她心软，一天最多委屈这么多，再多也不往心里去；加分不限
  const DAILY_LOSS_CAP = 12;
  function todayKey() { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function adjust(delta, reason) {
    let d = Math.round(Number(delta) || 0);
    if (!d) return { value: data.value, level: level(), delta: 0 };
    if (d < 0) {
      const k = todayKey();
      if (data.lossDay !== k) { data.lossDay = k; data.lossToday = 0; }
      const used = Number(data.lossToday) || 0;
      const room = Math.max(0, DAILY_LOSS_CAP - used);
      if (room <= 0) { log && log(`今日扣分已到上限（${DAILY_LOSS_CAP}），「${reason}」不再扣`); return { value: data.value, level: level(), delta: 0, capped: true }; }
      d = -Math.min(-d, room);
      data.lossToday = used + (-d);
    }
    data.value = Math.max(0, Math.min(100, data.value + d));
    data.history.push({ ts: Date.now(), delta: d, reason: String(reason || ''), value: data.value });
    if (data.history.length > 40) data.history.shift();
    save();
    log && log(`好感度 ${d > 0 ? '+' : ''}${d}（${reason}）→ ${data.value} ${level()}`);
    return { value: data.value, level: level(), delta: d };
  }
  // 互动权重 0.35~1.15：好感低时她更安静、更少主动凑过来，但绝不冷暴力
  function weight() { return 0.35 + (data.value / 100) * 0.8; }
  function get() { return { value: data.value, level: level(), weight: Math.round(weight() * 100) / 100, history: data.history.slice(-10) }; }
  return { adjust, get, weight, level };
}

module.exports = { createAffection, DEFAULT_VALUE };