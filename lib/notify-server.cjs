// 千问大小姐桌宠 · 本机联动服务（127.0.0.1:18620）
//
// 让千问工作助理、Codex、Claude Code 或任意本机脚本与桌宠实时联动：
//   状态自检：GET  /status
//   任务完成：GET  /done?from=千问&text=视频脚本写好了
//   卡住求助：GET  /help?from=千问&text=需要确认登录
//   联动记账：POST /bookkeeping  {"text":"奶茶 22"} 或 {"item":"奶茶","amount":22,"category":"餐饮"}
//   查询账本：GET  /ledger/summary
//   万物可记：POST /note  {"text":"明天9点交周报"}（自动解析提醒时间）；GET /note?text=...
//   记事列表：GET  /note/list        完成一条：GET /note/done?id=xxx
//   送奶茶  ：GET  /milktea
//   下雨递伞：GET  /umbrella  (可带 ?force=1&desc=小雨)
//   下班拦截：GET  /overtime
//   解除拦截：GET  /release
//   让她说句：GET  /say?text=你好呀
//   看屏解说：GET  /look   (截屏交给视觉模型讲解，需先在设置里配置 API)
//   哼歌陪听：GET  /hum    (同好皮肤下播「悠闲哼歌」并音画同步)
//
// 安全：只监听 127.0.0.1（本机），别的电脑访问不到；不执行任何系统命令，只驱动桌宠互动。
//      另外拒绝浏览器网页发来的请求（带 Origin / Sec-Fetch-Site 跨站标记，或 Host 不是本机），
//      防止随便打开的网页偷偷让大小姐拦屏、往账本里乱记账。命令行、脚本、千问工具调用不受影响。
'use strict';
const http = require('http');

/** 是否为本机程序（非浏览器网页）发来的请求。纯函数，便于单测。 */
function isTrustedLocalRequest(headers, port) {
  const h = headers || {};
  if (h.origin) return false;                                   // 浏览器跨站 fetch/表单都会带 Origin
  const site = String(h['sec-fetch-site'] || '').toLowerCase();
  if (site && site !== 'none') return false;                    // <img>/<script> 等网页子请求
  const host = String(h.host || '').toLowerCase();
  if (host) {
    const ok = ['127.0.0.1', 'localhost', '[::1]'].some(n => host === n || host === n + ':' + port);
    if (!ok) return false;                                      // 防 DNS 重绑定
  }
  return true;
}

const TYPES = {
  done: 'done', finish: 'done', finished: 'done', complete: 'done', ok: 'done',
  help: 'help', stuck: 'help', error: 'help', need: 'help', ask: 'help',
  bookkeeping: 'bookkeeping', ledger: 'bookkeeping', expense: 'bookkeeping', record: 'bookkeeping',
  note: 'note', notes: 'note', todo: 'note', remind: 'note', memo: 'note', remember: 'note',
  milktea: 'milktea', tea: 'milktea',
  umbrella: 'umbrella', rain: 'umbrella',
  overtime: 'overtime', block: 'overtime', offwork: 'overtime',
  release: 'release', unblock: 'release',
  say: 'say', speak: 'say', greet: 'say',
  look: 'look', peek: 'look', screen: 'look', watch: 'look', describe: 'look',
  'open-ledger': 'open_ledger', 'show-ledger': 'open_ledger',
  pat: 'pat', headpat: 'pat',
  feed: 'feed', 'feed-tea': 'feed',
  hum: 'hum', humalong: 'hum', sing: 'hum',
  affection: 'affection', favor: 'affection',
  trash: 'trash', recycle: 'trash',
  status: 'status', ping: 'status', health: 'status'
};

/** 把一次请求解析成联动指令；不认识的返回 null。纯函数，便于单测。 */
function parseNotify(method, url, body) {
  let u;
  try { u = new URL(url, 'http://127.0.0.1'); } catch { return null; }
  const rawPath = u.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (rawPath === 'ledger/summary' || rawPath === 'bookkeeping/summary') {
    return { type: 'ledger_summary', from: '', text: '' };
  }
  if (rawPath === 'note/list' || rawPath === 'notes/list' || rawPath === 'note' && (u.searchParams.get('op') || '') === 'list') {
    return { type: 'note_list', from: '', text: '' };
  }
  if (rawPath === 'note/done') {
    return { type: 'note_done', from: '', text: u.searchParams.get('id') || '', all: u.searchParams.get('all') === '1' };
  }
  const seg = rawPath.split('/')[0];
  let type = TYPES[seg] || null;
  let from = u.searchParams.get('from') || '';
  let text = u.searchParams.get('text') || u.searchParams.get('msg') || '';
  let item = u.searchParams.get('item') || '';
  let amount = u.searchParams.get('amount') || '';
  let category = u.searchParams.get('category') || '';
  let desc = u.searchParams.get('desc') || '';
  let force = u.searchParams.get('force') === '1' || u.searchParams.get('force') === 'true';

  if (method === 'POST' && body) {
    try {
      const j = JSON.parse(body);
      if (j && typeof j === 'object') {
        if (j.type && TYPES[String(j.type).toLowerCase()]) type = TYPES[String(j.type).toLowerCase()];
        if (j.from) from = String(j.from);
        if (j.text || j.message) text = String(j.text || j.message);
        if (j.item) item = String(j.item);
        if (j.amount !== undefined && j.amount !== null && j.amount !== '') amount = String(j.amount);
        if (j.category) category = String(j.category);
        if (j.desc) desc = String(j.desc);
        if (j.force !== undefined) force = !!j.force;
      }
    } catch { /* 不是 JSON 就当纯文本说明 */ if (!text) text = String(body); }
  }
  if (seg === 'notify' && !type) type = TYPES[String(u.searchParams.get('type') || '').toLowerCase()] || null;
  if (!type) return null;

  const clean = (s, maxLen = 80) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
  const res = { type, from: clean(from, 30), text: clean(text, 100) };
  if (type === 'bookkeeping') {
    res.item = clean(item, 40);
    res.amount = clean(amount, 20);
    res.category = clean(category, 20);
  }
  if (type === 'note') res.kind = clean(u.searchParams.get('kind') || (method === 'POST' && body && (() => { try { return JSON.parse(body).kind || ''; } catch { return ''; } })()) || '', 10);
  if (type === 'umbrella') {
    res.desc = clean(desc, 40);
    res.force = force;
  }
  if (type === 'trash') {
    let paths = [];
    const q = u.searchParams.get('paths') || u.searchParams.get('path') || '';
    if (q) paths = q.split('|').map(s => s.trim()).filter(Boolean);
    if (method === 'POST' && body) {
      try {
        const j = JSON.parse(body);
        if (j && Array.isArray(j.paths)) paths = j.paths.map(String);
        else if (j && j.path) paths = [String(j.path)];
      } catch {}
    }
    res.paths = paths.slice(0, 20);
  }
  return res;
}

/**
 * 启动本机联动服务。
 * @param {{port:number, onNotify:(n)=>any|Promise<any>, log:(msg)=>void}} opts
 * @returns {{close:()=>void}}
 */
function startNotifyServer(opts) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { if (body.length < 8192) body += c; });
    req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (!isTrustedLocalRequest(req.headers, opts.port)) {
        res.statusCode = 403;
        res.end(JSON.stringify({ ok: false, error: 'forbidden: browser requests are not accepted' }));
        return;
      }
      const n = parseNotify(req.method, req.url, body);
      if (!n) {
        res.statusCode = 404;
        res.end(JSON.stringify({
          ok: false,
          usage: '/status | /done | /help | /bookkeeping | /ledger/summary | /note | /note/list | /note/done?id= | /milktea | /umbrella | /overtime | /release | /say | /look | /hum'
        }));
        return;
      }
      try {
        const extra = opts.onNotify ? await opts.onNotify(n) : null;
        const payload = (extra && typeof extra === 'object')
          ? Object.assign({ ok: true, type: n.type }, extra)
          : { ok: true, type: n.type };
        res.end(JSON.stringify(payload));
      } catch (e) {
        opts.log && opts.log('处理联动请求出错：' + (e && e.message || e));
        res.statusCode = 500;
        res.end(JSON.stringify({ ok: false, type: n.type, error: e && e.message || String(e) }));
      }
    });
  });
  server.on('error', e => opts.log && opts.log('联动服务启动失败（端口 ' + opts.port + '）：' + e.message));
  server.listen(opts.port, '127.0.0.1', () => {
    opts.log && opts.log('联动服务已就绪：http://127.0.0.1:' + opts.port + '（/status /done /help /bookkeeping /milktea /umbrella /overtime /say）');
  });
  return { close: () => { try { server.close(); } catch {} } };
}

module.exports = { parseNotify, startNotifyServer, isTrustedLocalRequest };
