// 千问大小姐 · 万物可记
// 账本管钱，这里管"其它一切"：待办、备忘、灵感、要提醒的事。
// 存储与账本同级（app.getPath('userData')/notes.json），不进程序目录、不进开源仓库。
// 纯逻辑 + 文件读写，不依赖 Electron，便于单元测试。
'use strict';
const fs = require('fs');
const path = require('path');

const KINDS = { todo: '待办', memo: '备忘', idea: '灵感' };

function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/** 本地 HH:MM */
function hhmm(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function dayStr(ts) {
  const d = new Date(ts);
  return String(d.getMonth() + 1) + '月' + String(d.getDate()) + '日';
}
/** 提醒时间的友好说法：今天 15:00 / 明天 09:00 / 12月21日 08:00 */
function dueLabel(ts, now = Date.now()) {
  if (!Number.isFinite(ts)) return '';
  const a = new Date(now), b = new Date(ts);
  const same = (x, y) => x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  if (same(a, b)) return '今天 ' + hhmm(ts);
  const tmr = new Date(a.getTime() + 86400000);
  if (same(tmr, b)) return '明天 ' + hhmm(ts);
  return dayStr(ts) + ' ' + hhmm(ts);
}

// ---------- 中文时间解析 ----------
const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function cn2num(s) {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '半') return 30; // 半小时语境固定为分钟
  if (!s) return null;
  if (CN_NUM[s] !== undefined) return CN_NUM[s];
  if (s === '十') return 10;
  if (s.startsWith('十')) return 10 + (CN_NUM[s.slice(1)] || 0);
  const m = s.match(/^([一二三四五六七八九])十([一二三四五六七八九])?$/);
  if (m) return CN_NUM[m[1]] * 10 + (m[2] ? CN_NUM[m[2]] : 0);
  return null;
}
const DAY_WORDS = { 今天: 0, 今晚: 0, 明天: 1, 明早: 1, 明晚: 1, 后天: 2, 大后天: 3 };

/**
 * 从一句话里尽力提取"提醒时间"，返回 {due, rest, hadTime}。
 * 支持：N分钟/小时后、半小时后、今天/明天/后天(早上/中午/下午/晚上)X点[Y分]、X点Y分、X:Y。
 * 认不出的时间不硬猜（due=null），避免误记。
 */
function parseWhen(text, now = Date.now()) {
  let t = String(text || '').trim();
  let due = null, hadTime = false;
  let m;
  const base = new Date(now);

  // 0) 复合：X个半小时
  m = t.match(/(?:(\d+|[一二三四五六七八九十]+)个)?半小时\s*(?:之)?后[,，。\s]*/);
  if (m) {
    const h = m[1] ? cn2num(m[1]) : 0;
    if (h != null && h >= 0) { due = now + (h * 60 + 30) * 60000; hadTime = true; t = t.replace(m[0], ' '); }
  }
  // 1) X分钟/小时 后
  if (due == null) {
  m = t.match(/(\d+|[一二三四五六七八九十两]+)\s*(分钟|分|个小时|小时|钟头|min|minutes?)\s*(?:之)?后[,，。\s]*/i);
  if (m) {
    const unit = m[2];
    const n = cn2num(m[1]);
    if (n != null && n > 0) {
      const mins = /小时|钟头|hour/i.test(unit) ? n * 60 : n;
      due = now + mins * 60000; hadTime = true;
      t = t.replace(m[0], ' ');
    }
  }
  }
  // 2) 日 + 时段 + 钟点
  if (due == null) {
    m = t.match(/(今天|今晚|明天|明早|明晚|后天|大后天)?\s*(早上|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2}|[一二三四五六七八九十两]+)\s*[点时:：]\s*(半|\d{1,2}分?)?/);
    if (m) {
      let h = cn2num(m[3]);
      const mi = m[4];
      let min = 0;
      if (mi === '半') min = 30;
      else if (mi) { const v = cn2num(String(mi).replace(/分/, '')); if (v != null) min = v; }
      if (h != null && h >= 0 && h <= 24 && min >= 0 && min <= 59) {
        const dayWord = m[1] || '';
        const slot = m[2] || '';
        let addDays = dayWord in DAY_WORDS ? DAY_WORDS[dayWord] : 0;
        const pm = /下午|傍晚|晚上|夜里/.test(slot) || dayWord === '今晚' || dayWord === '明晚';
        const am = /早上|上午/.test(slot) || dayWord === '明早';
        if (h === 24) h = 0;
        if (pm && h < 12) h += 12;
        if (am && h === 12) h = 0;
        if (!dayWord) {
          // 裸「X点」：现在是 12 点后说的 1~7 点，多半指今天下午/晚上；时刻已过 → 明天
          const cur = base.getHours();
          if (h >= 1 && h < 8 && cur >= 12) h += 12;
          const guess = new Date(base); guess.setHours(h, min, 0, 0);
          if (guess.getTime() <= now) addDays = 1;
        }
        const d = new Date(base);
        d.setDate(d.getDate() + addDays);
        d.setHours(h, min, 0, 0);
        due = d.getTime(); hadTime = true;
        t = t.replace(m[0], ' ');
      }
    }
  }
  // 3) 纯数字时刻 15:00 / 9:05
  if (due == null) {
    m = t.match(/(?:^|[,\s，。])(\d{1,2}):(\d{2})(?![\d:])/);
    if (m) {
      const h = Number(m[1]), min = Number(m[2]);
      if (h <= 23 && min <= 59) {
        const d = new Date(base); d.setHours(h, min, 0, 0);
        if (d.getTime() <= now) d.setDate(d.getDate() + 1);
        due = d.getTime(); hadTime = true;
        t = t.replace(m[0], ' ');
      }
    }
  }
  return { due, hadTime, rest: t.replace(/\s{2,}/g, ' ').trim() };
}

/**
 * 把一句自然语言解析成一条记录的字段。
 * @returns {{kind:string, text:string, due:number|null, hadTime:boolean, remind:boolean}}
 */
function parseNote(text, now = Date.now()) {
  const raw = String(text || '').trim();
  const w = parseWhen(raw, now);
  let body = w.rest
    .replace(/^(提醒我|记得|不要忘了|别忘|到时候|帮我记(一下|住)?|记(一下|住)|备忘[:：]?|灵感[:：]?|想法[:：]?|点子[:：]?|待办[:：]?|todo[:：]?)/i, '')
    .replace(/(记得|要)$/,'')
    .replace(/[，,]?\s*(提醒我|叫我|喊我)(一下)?[，,]?$/g, '')
    .replace(/^[,，。:：、\s]+|[，,。\s]+$/g, '').trim();
  const isIdea = /^(灵感|想法|点子|idea)[:：]?/i.test(raw);
  const isTodo = isIdea ? false
    : (w.hadTime || /提醒|记得|别忘|不要忘了|要做|要办|待办|截止|交|缴|开会|拿|带|买|接|送|取/.test(raw));
  if (!body) body = raw.slice(0, 80);
  return {
    kind: isIdea ? 'idea' : (isTodo ? 'todo' : 'memo'),
    text: body.slice(0, 200),
    due: w.due,
    hadTime: w.hadTime,
    remind: w.due != null
  };
}

// ---------- 存储 ----------
class Notes {
  constructor(file) {
    this.file = file;
    this.items = [];
    this.load();
  }
  load() {
    try {
      const obj = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.items = Array.isArray(obj.items)
        ? obj.items.filter(x => x && typeof x.text === 'string' && ['todo', 'memo', 'idea'].includes(x.kind))
        : [];
    } catch { this.items = []; }
    return this.items;
  }
  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }
  /** 新增一条。input 二选一：{parseFrom:'原句', now?} 或 {kind,text,due?} */
  add(input) {
    let f;
    if (input && input.parseFrom) f = parseNote(input.parseFrom, input.now || Date.now());
    else f = { kind: (input && input.kind) || 'memo', text: String((input && input.text) || '').trim(), due: Number.isFinite(input && input.due) ? input.due : null };
    if (!f.text) return null;
    const it = {
      id: genId(), kind: f.kind, text: f.text.slice(0, 200),
      due: f.due != null ? f.due : null, remind: f.due != null,
      fired: false, done: false, ts: Date.now()
    };
    this.items.push(it);
    this._save();
    return it;
  }
  list(filter) {
    const f = filter || 'all';
    let arr = this.items.slice();
    if (f === 'open') arr = arr.filter(x => x.kind === 'todo' && !x.done);
    else if (f === 'done') arr = arr.filter(x => x.done);
    else if (f === 'memo') arr = arr.filter(x => x.kind !== 'todo');
    return arr.sort((a, b) => {
      if (!a.done && !b.done && a.due && b.due) return a.due - b.due;
      if (!a.done && a.due) return -1;
      if (!b.done && b.due) return 1;
      return b.ts - a.ts;
    });
  }
  /** 到点、未完成、还没提醒过的条目 */
  dueNow(now = Date.now()) {
    return this.items.filter(x => x.kind === 'todo' && !x.done && !x.fired && x.due != null && x.due <= now);
  }
  markFired(id) {
    const it = this.items.find(x => x.id === id);
    if (it) { it.fired = true; this._save(); return true; }
    return false;
  }
  setDone(id, done) {
    const it = this.items.find(x => x.id === id);
    if (it) { it.done = !!done; if (!done) it.fired = false; this._save(); return it; }
    return null;
  }
  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter(x => x.id !== id);
    if (this.items.length < before) { this._save(); return true; }
    return false;
  }
  /** 下一件有时间安排的待办 */
  nextDue(now = Date.now()) {
    return this.items
      .filter(x => x.kind === 'todo' && !x.done && x.due != null && x.due > now)
      .sort((a, b) => a.due - b.due)[0] || null;
  }
}

module.exports = { Notes, parseWhen, parseNote, dueLabel, hhmm, KINDS };
