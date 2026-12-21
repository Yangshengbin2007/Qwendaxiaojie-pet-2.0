'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const meta = new URLSearchParams(location.search);
const petId = Number(meta.get('id') || 0);
// 窗口类型：pet=桌宠本体，bubble=气泡，ledger=账本，entry=记一笔，settings=设置
const winKind = meta.get('w') || (meta.get('id') ? 'pet' : 'page');

const api = {
  id: petId,
  kind: winKind,

  // ---- 宠物窗口：输入上报（点击/拖拽判定全在主进程） ----
  notifyPress: (cx, cy, sx, sy) => ipcRenderer.send('pet:press', { id: petId, ox: cx, oy: cy, sx, sy }),
  notifyMove: (sx, sy) => ipcRenderer.send('pet:move', { id: petId, sx, sy }),
  notifyUp: (sx, sy) => ipcRenderer.send('pet:up', { id: petId, sx, sy }),
  notifyMenu: (sx, sy) => ipcRenderer.send('pet:menu', { id: petId, sx, sy }),
  notifyThrow: () => ipcRenderer.send('pet:throw', { id: petId }),
  notifyWheel: (dy) => ipcRenderer.send('pet:wheel', { id: petId, dy }),
  notifyClipStart: (action) => ipcRenderer.send('pet:clipstart', { id: petId, action }),
  notifyHoverHead: () => ipcRenderer.send('pet:hoverhead', { id: petId }),
  notifyFps: (fps) => ipcRenderer.send('pet:fps', { id: petId, fps }),
  // 文件拖放丢垃圾：Electron 32+ 用 webUtils 取拖入文件的真实路径
  dropFiles: (fileList) => ipcRenderer.invoke('pet:drop', {
    id: petId,
    paths: Array.from(fileList || []).map(f => { try { return webUtils.getPathForFile(f); } catch (_) { return ''; } }).filter(Boolean)
  }),

  // ---- 宠物窗口：主进程下发 ----
  onAction: (fn) => ipcRenderer.on('pet:action', (e, m) => fn(m)),
  onGeometry: (fn) => ipcRenderer.on('pet:geometry', (e, m) => fn(m)),
  onScale: (fn) => ipcRenderer.on('pet:scale', (e, m) => fn(m)),
  onVolume: (fn) => ipcRenderer.on('pet:volume', (e, m) => fn(m)),
  onEmote: (fn) => ipcRenderer.on('pet:emote', (e, m) => fn(m)),
  onFace: (fn) => ipcRenderer.on('pet:face', (e, m) => fn(m)),

  // ---- 气泡窗口 ----
  bubbleReady: () => ipcRenderer.send('bubble:ready'),
  bubbleSize: (w, h) => ipcRenderer.send('bubble:size', { w, h }),
  bubbleAnswer: (yes) => ipcRenderer.send('bubble:answer', { yes: !!yes }),
  onBubbleShow: (fn) => ipcRenderer.on('bubble:show', (e, m) => fn(m)),

  // ---- 自绘右键菜单窗口 ----
  menuReady: () => ipcRenderer.send('petmenu:ready'),
  menuAct: (id) => ipcRenderer.send('petmenu:act', { id }),
  menuResize: (h) => ipcRenderer.send('petmenu:resize', { h }),
  onMenuShow: (fn) => ipcRenderer.on('menu:show', (e, m) => fn(m)),

  // ---- 记一笔窗口 ----
  entryReady: () => ipcRenderer.send('entry:ready'),
  entrySubmit: (text) => ipcRenderer.invoke('entry:submit', { text }),
  entryCancel: () => ipcRenderer.send('entry:cancel'),
  onEntryResult: (fn) => ipcRenderer.on('entry:result', (e, m) => fn(m)),

  // ---- 账本窗口 ----
  ledgerList: () => ipcRenderer.invoke('ledger:list'),
  ledgerRemove: (id) => ipcRenderer.invoke('ledger:remove', { id }),
  ledgerSummary: () => ipcRenderer.invoke('ledger:summary'),
  onLedgerChanged: (fn) => ipcRenderer.on('ledger:changed', (e, m) => fn(m)),

  // ---- 拦截层窗口：Esc 解除 & 不听话点击抱怨 ----
  overlayReady: () => ipcRenderer.send('overlay:ready'),
  overlayEsc: () => ipcRenderer.send('overlay:esc'),
  overlayNudge: () => ipcRenderer.send('overlay:nudge'),

  // ---- 设置窗口：主进程指定要打开的标签页 ----
  onPanelTab: (fn) => ipcRenderer.on('panel:tab', (e, m) => fn(m)),

  // ---- 设置 / 应用状态 ----
  getApp: () => ipcRenderer.invoke('app:get'),
  setApp: (patch) => ipcRenderer.invoke('app:set', patch),
  resetPositions: () => ipcRenderer.invoke('app:reset-positions'),

  // ---- 一键智能整理文件（先出方案，确认后才移动；绝不删除） ----
  organizePlan: (arg) => ipcRenderer.invoke('organize:plan', arg),
  organizeApply: (plan) => ipcRenderer.invoke('organize:apply', plan),

  // ---- 天气 ----
  weather: (city) => ipcRenderer.invoke('weather:get', { city }),
  weatherTomorrow: (city) => ipcRenderer.invoke('weather:tomorrow', { city }),

  // ---- 功能测试触发（与右键菜单同一套逻辑） ----
  triggerMilktea: () => ipcRenderer.invoke('feat:milktea'),
  triggerTask: (type) => ipcRenderer.invoke('feat:task', { type }),
  triggerUmbrella: () => ipcRenderer.invoke('feat:umbrella'),
  triggerBlock: () => ipcRenderer.invoke('feat:block'),
  triggerRelease: () => ipcRenderer.invoke('feat:release'),
  openSettings: () => ipcRenderer.invoke('ui:settings'),
  openLedger: () => ipcRenderer.invoke('ui:ledger'),
  openEntry: () => ipcRenderer.invoke('ui:entry'),

  // ---- 聊天 ----
  chatSend: (text) => ipcRenderer.invoke('chat:send', { text }),
  chatHistory: () => ipcRenderer.invoke('chat:history'),
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  chatConfigure: (patch) => ipcRenderer.invoke('chat:configure', patch),

  // ---- 看屏解说 ----
  screenDescribe: () => ipcRenderer.invoke('screen:describe'),

  // ---- 迷你任务（写代码 / 改写 / 文案 / 总结 / 分析）----
  taskRun: (patch) => ipcRenderer.invoke('task:run', patch || {}),
  taskList: () => ipcRenderer.invoke('task:list'),
  taskOpen: (id) => ipcRenderer.invoke('task:open', { id }),
  taskKinds: () => ipcRenderer.invoke('task:kinds'),

  // ---- 随机温柔闲聊 ----
  gentleSay: () => ipcRenderer.invoke('gentle:say'),

  // ---- 万物可记 ----
  noteAdd: (text, kind) => ipcRenderer.invoke('note:add', { text, kind }),
  noteList: () => ipcRenderer.invoke('note:list'),
  noteDone: (id, done) => ipcRenderer.invoke('note:done', { id, done }),
  noteRemove: (id) => ipcRenderer.invoke('note:remove', { id }),
  onNoteChanged: (fn) => ipcRenderer.on('note:changed', (e, m) => fn(m)),

  // ---- 实时语音 ----
  onSpeak: (fn) => ipcRenderer.on('pet:speak', (e, m) => fn(m)),
  voiceStatus: () => ipcRenderer.invoke('voice:status'),
  voiceEnroll: () => ipcRenderer.invoke('voice:enroll'),
  voicePreview: (text) => ipcRenderer.invoke('voice:preview', { text }),

  // ---- 任务结果推送 ----
  onTaskResult: (fn) => ipcRenderer.on('task:result', (e, m) => fn(m)),

  // ---- 画面发白自救：强制重绘 / 重载当前窗口 ----
  rescueView: () => ipcRenderer.invoke('win:rescue', { kind: winKind }),
  refreshPetView: () => ipcRenderer.invoke('win:rescue', { kind: 'pet' })
};

contextBridge.exposeInMainWorld('petAPI', api);

// 拖放丢垃圾：File 对象跨 isolated world 克隆会丢内部路径（主进程收到 0 个的根因），
// 必须在预载层（原始 File 所在世界）直接用 webUtils 取路径再上报。
if (winKind === 'pet') {
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    e.preventDefault();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    const paths = Array.from(files).map(f => { try { return webUtils.getPathForFile(f); } catch (_) { return ''; } }).filter(Boolean);
    if (paths.length) ipcRenderer.invoke('pet:drop', { id: petId, paths });
  });
}
