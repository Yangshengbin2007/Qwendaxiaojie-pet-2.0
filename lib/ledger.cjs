// 千问大小姐 · 账本存储
// 账本文件保存在「用户数据目录」（app.getPath('userData')），不在程序目录内，
// 卸载/更新程序不丢账，开源仓库里也不会带上任何个人记账数据。
// 纯逻辑 + 文件读写，不依赖 Electron（路径由调用方传入），便于单元测试。
'use strict';
const fs = require('fs');
const path = require('path');

/** 本地日期字符串 YYYY-MM-DD（用于今日/本月统计，按本机时区） */
function dateStr(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 本地月份字符串 YYYY-MM */
function monthStr(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${d.getFullYear()}-${m}`;
}

/** 生成唯一 id（时间戳36进制 + 随机后缀） */
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/**
 * 账本读写。file 为绝对路径（一般是 userData/ledger.json）。
 */
class Ledger {
  constructor(file) {
    this.file = file;
    this.entries = [];
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const obj = JSON.parse(raw);
      this.entries = Array.isArray(obj.entries) ? obj.entries.filter(e => e && Number.isFinite(e.amount)) : [];
    } catch {
      this.entries = [];
    }
    return this.entries;
  }

  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: this.entries }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /**
   * 新增一笔。
   * @param {{item:string,category:string,amount:number,ts?:number}} rec
   * @returns {object} 落库后的完整记录（含 id/date/month）
   */
  add(rec) {
    const ts = Number.isFinite(rec.ts) ? rec.ts : Date.now();
    const entry = {
      id: genId(),
      item: String(rec.item || '未命名开销').slice(0, 40),
      category: String(rec.category || '其他'),
      amount: Math.round(Number(rec.amount) * 100) / 100,
      ts,
      date: dateStr(ts),
      month: monthStr(ts)
    };
    this.entries.push(entry);
    this._save();
    return entry;
  }

  /** 按 id 删除一笔。返回是否删到。 */
  remove(id) {
    const before = this.entries.length;
    this.entries = this.entries.filter(e => e.id !== id);
    const removed = this.entries.length < before;
    if (removed) this._save();
    return removed;
  }

  /** 全部记录，按时间倒序（最新在前） */
  list() {
    return this.entries.slice().sort((a, b) => b.ts - a.ts);
  }

  /** 今日合计 */
  todayTotal(now = Date.now()) {
    const d = dateStr(now);
    return this._sum(e => e.date === d);
  }

  /** 本月合计 */
  monthTotal(now = Date.now()) {
    const m = monthStr(now);
    return this._sum(e => e.month === m);
  }

  _sum(pred) {
    let s = 0;
    for (const e of this.entries) if (pred(e)) s += e.amount;
    return Math.round(s * 100) / 100;
  }

  /** 今日笔数 */
  todayCount(now = Date.now()) {
    const d = dateStr(now);
    return this.entries.filter(e => e.date === d).length;
  }
}

module.exports = { Ledger, dateStr, monthStr, genId };
