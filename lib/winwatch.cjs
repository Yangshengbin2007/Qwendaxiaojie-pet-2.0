// 窗口守护：给设置 / 账本 / 记一笔这类普通窗口做两件事
// 1) 把渲染进程崩溃、加载失败、页内 JS 报错落盘到 data/logs/windows.log
//    —— 之前只有宠物窗口挂了日志钩子，所以「打开是白的」时主日志里干干净净，查不到原因。
// 2) 崩溃后自动重载；被复用（已经开着又点一次）时强制重绘一次
//    —— 双显卡 / 睡眠唤醒后 Electron 窗口拿不到有效合成帧，会显示成整片空白。
'use strict';
const path = require('path');
const logfile = require('./logfile.cjs');

let logDir = '';
let lastErrorAt = 0;

function flog(tag, msg) {
  if (!logDir) return;
  logfile.append(path.join(logDir, 'windows.log'),
    new Date().toISOString() + ' [' + tag + '] ' + msg);
}

/** 强制重绘：先 invalidate，再把窗口高度抖 1px 还原，逼合成器重出一帧 */
function repaint(win, why) {
  if (!win || win.isDestroyed()) return false;
  try {
    win.webContents.invalidate();
    const b = win.getBounds();
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height + 1 }, false);
    setTimeout(() => {
      try { if (win && !win.isDestroyed()) win.setBounds(b, false); } catch {}
    }, 40);
    if (why) flog('repaint', why);
    return true;
  } catch (e) {
    flog('repaint-err', String((e && e.message) || e));
    return false;
  }
}

/** 给窗口挂上崩溃/报错日志与自愈 */
function attach(win, label, logPath) {
  if (logPath) logDir = logPath;
  const wc = win.webContents;

  wc.on('render-process-gone', (e, d) => {
    const reason = (d && d.reason) || 'unknown';
    flog('gone', label + ' 渲染进程退出 reason=' + reason + ' code=' + ((d && d.exitCode) != null ? d.exitCode : '?'));
    if (reason === 'clean-exit') return;
    setTimeout(() => {
      try {
        if (!win.isDestroyed()) { wc.reload(); flog('gone', label + ' 已自动重载'); }
      } catch (err) { flog('gone-err', String((err && err.message) || err)); }
    }, 300);
  });

  // 页面无响应自愈：卡住超过 15 秒还没恢复就重载一次（60 秒内最多一次，防重载风暴）。
  // 重载后 did-finish-load 会重发几何，画面自行恢复，不需要用户手动救。
  let hangTimer = null, lastHangReloadAt = 0;
  wc.on('unresponsive', () => {
    flog('hang', label + ' 页面无响应（可能卡住显示空白）');
    if (hangTimer) return;
    hangTimer = setTimeout(() => {
      hangTimer = null;
      try {
        if (win.isDestroyed()) return;
        const now = Date.now();
        if (now - lastHangReloadAt < 60000) { flog('hang', label + ' 距上次自愈重载不足60秒，本次只记录'); return; }
        lastHangReloadAt = now;
        wc.reload();
        flog('hang', label + ' 持续无响应，已自动重载自救');
      } catch (err) { flog('hang-err', String((err && err.message) || err)); }
    }, 15000);
  });
  wc.on('responsive', () => {
    if (hangTimer) { clearTimeout(hangTimer); hangTimer = null; }
    flog('hang', label + ' 恢复响应');
  });

  wc.on('did-fail-load', (e, code, desc, url) => {
    if (code === -3) return; // 主动取消，噪音
    flog('fail', label + ' 加载失败 code=' + code + ' ' + desc + ' ' + String(url || '').slice(0, 160));
  });

  wc.on('preload-error', (e, p, err) => {
    flog('preload', label + ' 预加载脚本出错 ' + String((err && err.message) || err));
  });

  // 页内未捕获异常 / console.error：这是「界面结构在但内容空」最常见的原因
  wc.on('console-message', (e, level, message, line, sourceId) => {
    if (level < 3) return;
    const now = Date.now();
    if (now - lastErrorAt < 200) return; // 同类刷屏限流
    lastErrorAt = now;
    flog('js', label + ' 页面报错 ' + String(message).slice(0, 240) +
      ' @' + String(sourceId || '').split(/[\\/]/).pop() + ':' + (line || '?'));
  });

  wc.once('dom-ready', () => {
    setTimeout(() => repaint(win, label + ' 首帧重绘'), 120);
  });

  return win;
}

module.exports = { attach, repaint, flog };
