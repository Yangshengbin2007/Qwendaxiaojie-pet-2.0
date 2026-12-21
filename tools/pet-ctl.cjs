#!/usr/bin/env node
// 千问大小姐桌宠 · 跨平台联动命令行（Windows / macOS / Linux 通用，避免中文编码乱码）
// 用法示例：
//   node tools/pet-ctl.cjs status
//   node tools/pet-ctl.cjs bookkeeping "奶茶 22"
//   node tools/pet-ctl.cjs summary
//   node tools/pet-ctl.cjs milktea
//   node tools/pet-ctl.cjs umbrella --force --desc "小雨"
//   node tools/pet-ctl.cjs overtime
//   node tools/pet-ctl.cjs release
//   node tools/pet-ctl.cjs say "我和千问连上啦！"
//   node tools/pet-ctl.cjs look
//   node tools/pet-ctl.cjs done --from 千问 --text "任务完成了"
//   node tools/pet-ctl.cjs help --from 千问 --text "需要你确认一下"
'use strict';
const http = require('http');

const PORT = Number(process.env.QWEN_PET_PORT || 18620);
const args = process.argv.slice(2);
const cmd = (args[0] || '').toLowerCase();

function parseFlags(rest) {
  const out = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[k] = next; i++; }
      else out[k] = true;
    } else {
      out._.push(a);
    }
  }
  return out;
}

function request(method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const data = payload ? Buffer.from(JSON.stringify(payload), 'utf8') : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: reqPath,
      method,
      headers: data ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length } : {},
      timeout: Number(process.env.QWEN_PET_TIMEOUT || 30000)
    }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('连接桌宠超时（请确认千问大小姐桌宠已启动）')); });
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  if (!cmd) {
    console.error('用法：node tools/pet-ctl.cjs <status|bookkeeping|summary|milktea|umbrella|overtime|release|say|done|help|look|note|notes|notedone|pat|feed|hum|affection|trash> [参数]');
    process.exit(1);
  }
  const f = parseFlags(args.slice(1));
  const text = f.text || f._.join(' ');
  const from = f.from || '千问';

  let res;
  if (cmd === 'status' || cmd === 'ping') {
    res = await request('GET', '/status');
  } else if (cmd === 'summary' || cmd === 'ledger') {
    res = await request('GET', '/ledger/summary');
  } else if (cmd === 'bookkeeping' || cmd === 'record' || cmd === 'expense') {
    res = await request('POST', '/bookkeeping', { from, text, item: f.item, amount: f.amount, category: f.category });
  } else if (cmd === 'milktea' || cmd === 'tea') {
    res = await request('POST', '/milktea', { from });
  } else if (cmd === 'umbrella' || cmd === 'rain') {
    res = await request('POST', '/umbrella', { from, force: !!f.force, desc: f.desc || text });
  } else if (cmd === 'overtime' || cmd === 'block') {
    res = await request('POST', '/overtime', { from });
  } else if (cmd === 'release' || cmd === 'unblock') {
    res = await request('POST', '/release', { from });
  } else if (cmd === 'say' || cmd === 'speak') {
    res = await request('POST', '/say', { from, text });
  } else if (cmd === 'look' || cmd === 'screen' || cmd === 'peek') {
    res = await request('GET', '/look');
  } else if (cmd === 'note' || cmd === 'remember' || cmd === 'remind') {
    res = await request('POST', '/note', { from, text, kind: f.kind });
  } else if (cmd === 'notes' || cmd === 'notelist') {
    res = await request('GET', '/note/list');
  } else if (cmd === 'notedone') {
    res = await request('GET', '/note/done?id=' + encodeURIComponent(f.id || f._[0] || ''));
  } else if (cmd === 'done' || cmd === 'help') {
    res = await request('POST', '/' + cmd, { from, text });
  } else if (cmd === 'pat' || cmd === 'headpat') {
    res = await request('POST', '/pat', { from });
  } else if (cmd === 'feed' || cmd === 'feedtea') {
    res = await request('POST', '/feed', { from });
  } else if (cmd === 'hum' || cmd === 'humalong') {
    res = await request('POST', '/hum', { from });
  } else if (cmd === 'affection' || cmd === 'favor') {
    res = await request('GET', '/affection');
  } else if (cmd === 'trash' || cmd === 'recycle') {
    // 只进回收站（可找回），绝不永久删除；不带路径时桌宠会弹文件选择器让用户自己挑
    const paths = f.paths ? String(f.paths).split('|').map(s => s.trim()).filter(Boolean) : f._;
    res = await request('POST', '/trash', { from, paths });
  } else {
    console.error('不支持的指令：' + cmd);
    process.exit(2);
  }

  console.log(res.body);
  process.exit(res.status >= 200 && res.status < 300 ? 0 : 1);
})().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err && err.message || String(err) }));
  process.exit(1);
});
