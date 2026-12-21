// 跨平台获取屏幕上可见普通窗口的边框坐标（用于「拎到窗口上边沿就坐/趴/挂在框边上」）
'use strict';
const { execFileSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let winHelper = null;
let winCache = [];
let winBuf = '';

function hasWinNativeExe() {
  return process.platform === 'win32' && fs.existsSync(path.join(__dirname, '..', 'tools', 'win-windows.exe'));
}

function ensureWinHelper() {
  if (process.platform !== 'win32' || winHelper || hasWinNativeExe()) return;
  const script = path.join(__dirname, '..', 'tools', 'win-windows.ps1');
  if (!fs.existsSync(script)) return;
  try {
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
      '-ExecutionPolicy', 'Bypass', '-File', script,
      '-ExcludePid', String(process.pid)
    ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    winHelper = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      winBuf += chunk;
      let idx;
      while ((idx = winBuf.indexOf('\n')) >= 0) {
        const line = winBuf.slice(0, idx).trim();
        winBuf = winBuf.slice(idx + 1);
        if (line.startsWith('[')) {
          try {
            const arr = JSON.parse(line);
            if (Array.isArray(arr)) winCache = arr;
          } catch {}
        }
      }
      if (winBuf.length > 65536) winBuf = '';
    });
    child.on('exit', () => { if (winHelper === child) winHelper = null; });
    child.on('error', () => { if (winHelper === child) winHelper = null; });
  } catch {}
}

function stop() {
  if (winHelper) {
    try { winHelper.kill(); } catch {}
    winHelper = null;
  }
}

function scaleList(arr, scaleFactor) {
  const sf = (typeof scaleFactor === 'number' && scaleFactor > 0) ? scaleFactor : 1;
  if (sf === 1) return arr;
  return arr.map(w => ({
    wid: w.wid,
    x: Math.round(w.x / sf),
    y: Math.round(w.y / sf),
    w: Math.round(w.w / sf),
    h: Math.round(w.h / sf)
  }));
}

function getVisibleWindows(scaleFactor = 1) {
  try {
    if (process.platform === 'darwin') {
      const bin = path.join(__dirname, '..', 'tools', 'mac-windows');
      if (fs.existsSync(bin)) {
        const out = execFileSync(bin, [], { timeout: 600, encoding: 'utf8' });
        const arr = JSON.parse(out.trim() || '[]');
        return Array.isArray(arr) ? arr : [];
      }
      return [];
    }
    if (process.platform === 'win32') {
      const exe = path.join(__dirname, '..', 'tools', 'win-windows.exe');
      if (fs.existsSync(exe)) {
        const out = execFileSync(exe, [String(process.pid)], {
          timeout: 600,
          encoding: 'utf8',
          windowsHide: true
        });
        const arr = JSON.parse(out.trim() || '[]');
        return Array.isArray(arr) ? scaleList(arr, scaleFactor) : [];
      }
      ensureWinHelper();
      return scaleList(winCache, scaleFactor);
    }
  } catch {}
  return [];
}

/**
 * 判断松手位置是否落在某个「真实可见、未被前面窗口遮挡」的窗口上边框附近。
 * 返回命中的窗口对象，或 null（没拎到可见边框上就正常掉下来）。
 */
function findSnapEdge(petRect, area, scaleFactor = 1) {
  const wins = getVisibleWindows(scaleFactor); // macOS/Windows 均按从前到后（Z-order）排列
  const cx = petRect.x + petRect.w / 2;
  const topY = petRect.y;
  const botY = petRect.y + petRect.h;
  const groundY = area.y + area.height - 16;

  function isPointOccluded(px, py, beforeIndex) {
    for (let i = 0; i < beforeIndex; i++) {
      const f = wins[i];
      if (px >= f.x && px <= f.x + f.w && py >= f.y && py <= f.y + f.h) return true;
    }
    return false;
  }

  let best = null;
  let bestDist = Infinity;

  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    if (w.y < area.y + 8 || w.y > groundY - 40) continue;
    if (cx < w.x + 20 || cx > w.x + w.w - 20) continue;
    // 该段上边框被更靠前的窗口挡住了，用户根本看不到这条边，禁止吸附！
    if (isPointOccluded(cx, w.y, i)) continue;
    // 大小姐必须真正拎到这条可见上边框附近（不能离太远）
    if (topY <= w.y + 45 && botY >= w.y - 45) {
      const refY = topY + petRect.h * 0.65;
      const dist = Math.abs(refY - w.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = w;
      }
    }
  }
  return best;
}

function findWindowById(wid, scaleFactor = 1) {
  if (wid == null) return null;
  const wins = getVisibleWindows(scaleFactor);
  for (const w of wins) {
    if (w.wid === wid) return w;
  }
  return null;
}

if (process.platform === 'win32' && !hasWinNativeExe()) ensureWinHelper();

module.exports = { getVisibleWindows, findSnapEdge, findWindowById, stop };
