// 千问大小姐桌宠 · 主进程
//
// 角色素材为千问大小姐形象（帧动画 + 静态图，见 assets/daisj/），
// 功能：拖拽/抛掷/多只碰撞物理、框边吸附、送奶茶、记账、下班拦截、雨天递伞。
// 台词与聊天人设统一为温柔「千问大小姐」，台词不带称呼，需要时用「你」。
// 底线：不伤害用户、不自称工具机器、不冷暴力；用户是自己人。
'use strict';
const {
  app, BrowserWindow, Tray, Menu, ipcMain, Notification, screen,
  nativeImage, globalShortcut, desktopCapturer, shell, powerMonitor, dialog, safeStorage
} = require('electron');
const path = require('path');
const fs = require('fs');
const logfile = require('./lib/logfile.cjs');

const { resolveRoot } = require('./lib/approot.cjs');
const screenMod = require('./lib/screen.cjs');
const winwatch = require('./lib/winwatch.cjs');
const fsmMod = require('./lib/fsm.cjs');
const APP_ROOT = resolveRoot(__dirname);
// 数据目录：
//   · 开发/便携模式 → 包根 data\（随包迁移）
//   · 安装版（app.isPackaged）→ Electron 默认 %APPDATA%\千问大小姐桌宠
// 账本、设置、聊天历史一律写这里，绝不写进程序安装目录，也不会进开源仓库。
if (!app.isPackaged) app.setPath('userData', path.join(APP_ROOT, 'data'));
// 硬件加速：本机实测有真实显卡且驱动正常，软件渲染（WARP）才是全面掉帧的根因 → 默认启用。
// 仅虚拟机/远程桌面等无真实显卡场景用环境变量 DAISJ_SOFT_GPU=1 回退软渲染（沙箱与安全隔离保持默认）。
if (process.env.DAISJ_SOFT_GPU === '1') app.disableHardwareAcceleration();
// 静止透明窗口会被 Windows 原生遮挡检测判为「被盖住」→ 合成器停更上屏帧（约0.5秒一跳），
// 而渲染层 rAF 仍满帧=日志好看但画面卡；走路因窗口每拍移动逃过一劫=「除走路外全卡」。
// 禁用遮挡判定与后台化，让桌宠窗口永远按真实帧率上屏。
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const LOG_DIR = path.join(app.getPath('userData'), 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
function rlog(tag, msg) {
  logfile.append(path.join(LOG_DIR, 'renderer.log'), new Date().toISOString() + ' [' + tag + '] ' + msg);
}
let inputLogLines = 0;
function ilog(msg) {
  if (inputLogLines >= 5000) return;
  inputLogLines++;
  logfile.append(path.join(LOG_DIR, 'input.log'), new Date().toISOString() + ' ' + msg);
}
// 功能事件日志：测试记录与排查都以这份为准（送奶茶/记账/拦截/递伞 各阶段）
function flog(feature, msg) {
  const line = new Date().toISOString() + ' [' + feature + '] ' + msg;
  logfile.append(path.join(LOG_DIR, 'features.log'), line);
  console.log(line);
}
// 守护：主进程异常写日志；偶发异常继续运行，60 秒内连发 3 次才受控重启一次。
// 重启带防循环闸：10 分钟内已经重启过就只记录不再重启，绝不弹模态对话框。
let crashTimes = [];
let relaunching = false;
process.on('uncaughtException', (err) => {
  logfile.append(path.join(LOG_DIR, 'main-error.log'), new Date().toISOString() + ' uncaughtException: ' + (err && err.stack || err));
  const now = Date.now();
  crashTimes = crashTimes.filter(t => now - t < 60000);
  crashTimes.push(now);
  if (crashTimes.length < 3 || relaunching) return;
  const rf = path.join(app.getPath('userData'), 'last-relaunch.json');
  let last = 0;
  try { last = Number(JSON.parse(fs.readFileSync(rf, 'utf8')).ts) || 0; } catch {}
  if (now - last < 10 * 60 * 1000) {
    logfile.append(path.join(LOG_DIR, 'main-error.log'), new Date(now).toISOString() + ' 异常频繁但 10 分钟内已重启过，只记录不再重启');
    return;
  }
  relaunching = true;
  try { fs.writeFileSync(rf, JSON.stringify({ ts: now }), 'utf8'); } catch {}
  logfile.append(path.join(LOG_DIR, 'main-error.log'), new Date(now).toISOString() + ' 60 秒内 3 次未捕获异常，执行受控重启');
  setTimeout(() => { try { app.relaunch(); } catch {} app.exit(1); }, 200);
});
process.on('unhandledRejection', (reason) => {
  logfile.append(path.join(LOG_DIR, 'main-error.log'), new Date().toISOString() + ' unhandledRejection: ' + (reason && reason.stack || reason));
});

const store = require('./lib/store.cjs');
const { createSecrets } = require('./lib/secrets.cjs');
const physics = require('./lib/physics.cjs');
const weatherLib = require('./lib/weather.cjs');
const chatMod = require('./lib/chat.cjs');
const { createVoice } = require('./lib/voice.cjs');
const { createCompanion } = require('./lib/companion.cjs');
const persona = require('./lib/persona.cjs');
const { Ledger } = require('./lib/ledger.cjs');
const { Notes, dueLabel } = require('./lib/notes.cjs');
const { buildGeometry, windowSize } = require('./lib/assets.cjs');
const { DragTracker } = require('./lib/drag.cjs');
const { startNotifyServer } = require('./lib/notify-server.cjs');
const winEdges = require('./lib/windows.cjs');
const taskLib = require('./lib/task.cjs');
const { createAffection } = require('./lib/affection.cjs');
const boundaries = require('./lib/boundaries.cjs');
const trashMod = require('./lib/trash.cjs');
const organizer = require('./lib/organizer.cjs');

const ASSETS = path.join(__dirname, 'assets', 'daisj');
const QQ_ASSETS = path.join(__dirname, 'assets', 'qianqian');
const QWENPET_ASSETS = path.join(__dirname, 'assets', 'qwenpet');   // 同好动作包（CC BY-NC-SA 4.0 非商用，见 ATTRIBUTION.txt）

// ================= 素材几何 =================
// layout.json 由 tools/measure-assets.cjs 实测生成（包围盒 + manifest 脚底锚点）。
// buildGeometry 把所有素材按「内容高 → 480px」等比归一，并给出统一立足点，
// 保证切动作时人物大小一致、脚底不跳位，帽子和腰上的千问标志不会被拉伸变形。
let GEO = null;
// 千千皮肤几何：立绘按内容高归一到 480；走路/跌倒用作者图集帧（clips），
// 表情脸（faces）同尺寸同锚点直接替换立绘；窗口右上留白给情绪卡。
function buildQqGeometry(layout) {
  const CH = Number(layout.characterHeightPx) || 480;
  const b = layout.body;
  const s = CH / (Number(b.contentHeight) > 0 ? Number(b.contentHeight) : Number(b.height));
  const body = {
    file: b.file,
    w: Math.max(1, Math.round(b.width * s)),
    h: Math.max(1, Math.round(b.height * s)),
    ax: b.anchor[0] * s, ay: b.anchor[1] * s,
    srcW: b.width, srcH: b.height
  };
  const stickers = (layout.stickers || []).map(x => ({ name: x.name, file: x.file, w: x.w, h: x.h }));
  // 帧序列与立绘共用同一缩放 s：走路/跌倒帧脚底锚点对齐统一立足点
  const clips = {};
  for (const [name, c] of Object.entries(layout.clips || {})) {
    clips[name] = {
      folder: c.folder, files: c.files, fps: c.fps || 10, loop: !!c.loop, holdLast: !!c.holdLast, ms: c.ms || 0,
      w: Math.round(c.width * s), h: Math.round(c.height * s), ax: c.anchor[0] * s, ay: c.anchor[1] * s,
      // 源尺寸：坐躺吸附接触线公式需要 srcH（缺失时曾恒走旧兜底 →「坐在空气上」）
      srcW: c.width, srcH: c.height,
      // 离线拼贴（tools/build-sheets.py）：整图解码一次裁帧播放，根除逐帧纹理颠簸
      sheet: c.sheet || null
    };
  }
  const faces = layout.faces || [];
  // 窗口：身体宽 + 情绪卡区 + 跌倒旋转余量；高 = 身高 + 呼吸余量 + 贴纸区 + 落地余量
  const base = { w: Math.round(body.w + 236), h: CH + 60 };
  const foot = { x: Math.round(base.w / 2), y: base.h - 14 };
  return { charHeight: CH, base, foot, images: { idle: body }, clips, faces, stickers, skin: 'qianqian' };
}
// qwenpet（同好动作包）：单张拼贴整图一次加载、drawImage 裁帧（aboutme-pets 渲染做法），
// 动作级统一缩放锚点消除逐帧抖动；几何与千千同窗口基准，切皮肤不跳位。
const QWEN_MAP = {
  idle: '待机呼吸休闲', walk: '原地左转奔跑', run_loop: '原地左转奔跑', drag: '被鼠标拖拽悬空反馈',
  fall: '被吓一跳', stumble: '被吓一跳', pat: '挠痒咯咯笑', pat_wind: '害羞惊讶', happy: '开心跃动',
  sip: '大口吃零食', tea_long: '大口吃零食', nap: '原地小憩沉眠', stretch: '超大伸懒腰', wave: '元气挥手',
  trash: '轻快记录', perch_sit: '工作状态-思考冒泡', perch_lie: '原地小憩沉眠',
  bookkeeping: '轻快记录', idle_to_milktea: '大口吃零食', umbrella: '元气挥手', task_done: '工作状态-雀跃庆祝',
  task_help: '工作状态-思考冒泡', overtime_block: '傲娇生气', idle_fan: '摇扇纳凉', idle_holdtea: '大口吃零食', idle_sip: '大口吃零食',
  em_wise: '工作状态-思考冒泡', em_tired: '工作状态-垂头叹气冒汗', em_smile: '悠闲哼歌', em_love: '可爱宅舞',
  em_nod: '轻快记录', em_hug: '淑女屈膝礼', em_ask: '深度思考碎碎念', em_angry: '傲娇生气',
  em_excited: '工作状态-雀跃庆祝', em_hehe: '挠痒咯咯笑', em_confident: '工作状态-雀跃庆祝', em_confused: '碎碎念-发呆碎碎念',
  em_sad: '工作状态-垂头叹气冒汗', em_help: '工作状态-思考冒泡', em_dizzy: '哈欠连天', em_chin: '碎碎念-发呆碎碎念'
};
// 空闲小动作池（同好包精华：106 动作里挑陪伴感强的自然轮换）
const QWEN_POOL = ['悠闲哼歌', '东张西望', '超大伸懒腰', '哈欠连天', '撸猫', '可爱宅舞', '轻快摇摆舞', '三球抛接',
  '原地专心玩魔方', '吹笛子', '小提琴演奏', '折扇吹泡泡特效', '蝴蝶蜜蜂环绕头顶开花', '照镜子', '碎碎念-发呆碎碎念', '小幅度原地360度旋转展示'];
function buildQwenpetGeometry() {
  const acts = JSON.parse(fs.readFileSync(path.join(QWENPET_ASSETS, 'actions.json'), 'utf8')).animations || [];
  const mani = JSON.parse(fs.readFileSync(path.join(QWENPET_ASSETS, 'manifest.json'), 'utf8'));
  const CH = 480;
  const s = 0.75;   // 640x360 帧 → 480x270，人物与千千同量级
  const clips = {};
  for (const a of acts) {
    const sh = a.spritesheet || {};
    clips[a.id] = {
      sheet: a.sources && a.sources.webp, fw: sh.frameWidth || 640, fh: sh.frameHeight || 360,
      cols: sh.columns || 8, count: sh.frameCount || 120, fps: sh.fps || 12,
      w: Math.round((sh.frameWidth || 640) * s), h: Math.round((sh.frameHeight || 360) * s),
      ax: Math.round((sh.frameWidth || 640) * s / 2), ay: Math.round((sh.frameHeight || 360) * s) - 6,
      loop: true, audio: fs.existsSync(path.join(QWENPET_ASSETS, 'audio', a.id + '.m4a')) ? a.id : null
    };
  }
  const base = { w: 560, h: CH + 60 };
  const foot = { x: Math.round(base.w / 2), y: base.h - 14 };
  return {
    charHeight: CH, base, foot, images: {}, clips, faces: [], stickers: [], skin: 'qwenpet',
    map: QWEN_MAP, pool: QWEN_POOL, idleName: mani.idleAnimationId || '待机呼吸休闲'
  };
}
function loadGeometry() {
  if (settings && settings.skin === 'qwenpet') {
    GEO = buildQwenpetGeometry();
    flog('assets', `同好动作包几何就绪 base=${GEO.base.w}x${GEO.base.h} 动作${Object.keys(GEO.clips).length}段`);
    return GEO;
  }
  if (settings && settings.skin === 'qianqian') {
    const layoutFile = path.join(QQ_ASSETS, 'layout.json');
    const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
    GEO = buildQqGeometry(layout);
    flog('assets', `千千几何就绪 base=${GEO.base.w}x${GEO.base.h} foot=${GEO.foot.x},${GEO.foot.y} 立绘1张 表情卡${GEO.stickers.length}张`);
    return GEO;
  }
  const layoutFile = path.join(ASSETS, 'layout.json');
  const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
  GEO = buildGeometry(layout, layout.characterHeightPx);
  flog('assets', `几何就绪 base=${GEO.base.w}x${GEO.base.h} foot=${GEO.foot.x},${GEO.foot.y} ` +
    `图${Object.keys(GEO.images).length}张 动作${Object.keys(GEO.clips).length}段`);
  return GEO;
}
function isQq() { return !!(GEO && GEO.skin === 'qianqian'); }
function isQwenpet() { return !!(GEO && GEO.skin === 'qwenpet'); }

let settings = null;
let settingsFile = '';
let tray = null;
let panel = null;          // 设置窗口
let ledgerWin = null;      // 账本窗口
let entryWin = null;       // 记一笔窗口
let bubbleWin = null;      // 气泡窗口（跟随 1 号宠物）
let overlayWin = null;     // 下班拦截全屏层
let overlayIgnoreMouse = false;  // 镜像：拦截层当前是否鼠标穿透（Electron 无 getter，需自己记）
const pets = [];           // {id, win, st, samples, dragOff, busyUntil, runTarget, saved}
let petSeq = 0;
let lastTick = Date.now();
let lastCollideSay = 0;
let LEDGER = null;
let NOTES = null;      // 万物可记（待办/备忘/灵感 + 到点提醒）
let VOICE = null;      // 实时语音（复刻音色/系统音色合成，默认关闭）
let COMPANION = null;  // 陪伴编排器（早安/久坐喝水/撒娇/情绪缓变，阶段4）
let AFF = null;        // 千千好感度（只被暴力行为扣，摸头喂奶茶加，隐藏/退出/拒答不扣）

let SECRETS = null;      // Key 加密存储（settings.json 不落明文 Key）
let DATA_DIR = '';
let selfWriteAt = 0;     // 自己写设置的时间戳：热加载监听据此跳过自写
function saveSettings() {
  selfWriteAt = Date.now();
  // Key 只进加密存储；写盘的设置副本一律剥掉 Key
  if (SECRETS && DATA_DIR) {
    try { SECRETS.save(DATA_DIR, { chatKey: settings.chat.apiKey || '', voiceKey: (settings.voice && settings.voice.apiKey) || '' }); }
    catch (e) { flog('secrets', 'Key 加密保存失败：' + (e && e.message)); }
  }
  const copy = Object.assign({}, settings, {
    chat: Object.assign({}, settings.chat, { apiKey: '' }),
    voice: Object.assign({}, settings.voice, { apiKey: '' })
  });
  store.save(settingsFile, copy);
}
// 真开机自启：注册到系统登录项（安装版/开发版都指向当前可执行文件）
function applyAutostart() {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!settings.autostart,
      path: process.execPath,
      args: app.isPackaged ? [] : [APP_ROOT]
    });
    flog('settings', '开机自启 = ' + (settings.autostart ? '开' : '关') + '（系统登录项）');
  } catch (e) { flog('settings', '开机自启注册失败：' + (e && e.message)); }
}
// 设置防覆盖：运行中外部手改 settings.json 时热加载合并，而不是被下一次保存整个盖掉。
// Key 永远以加密存储为准，热加载不回填磁盘上的空 Key。
let settingsWatchTimer = null;
function watchSettingsFile() {
  try {
    fs.watch(path.dirname(settingsFile), (ev, fname) => {
      if (fname && String(fname) !== 'settings.json') return;
      clearTimeout(settingsWatchTimer);
      settingsWatchTimer = setTimeout(() => {
        if (Date.now() - selfWriteAt < 1500) return;   // 自己刚写的，跳过
        try {
          const fresh = store.load(settingsFile, { appRoot: APP_ROOT });
          const oldScale = settings.scale, oldSkin = settings.skin;
          fresh.chat.apiKey = settings.chat.apiKey;
          fresh.voice.apiKey = settings.voice.apiKey;
          fresh.chat.configured = !!(fresh.chat.baseUrl && fresh.chat.apiKey && fresh.chat.model);
          settings = fresh;
          flog('settings', '检测到外部修改设置，已热加载（Key 保持加密存储值）');
          broadcast('pet:volume', settings.volume);
          if (settings.scale !== oldScale) applyScale();
          if (settings.skin !== 'qianqian') { settings.skin = 'qianqian'; applySkin(); }   // 仅保留千问大小姐一个形象
          else if (settings.skin !== oldSkin) applySkin();
          setPetCount(settings.petCount);
          scheduleMilktea(); scheduleComment(); scheduleGentle();
          applyAutostart();
          refreshTray();
        } catch (e) { flog('settings', '设置热加载失败：' + (e && e.message)); }
      }, 500);
    });
  } catch (e) { flog('settings', '设置监听注册失败：' + (e && e.message)); }
}
function petSize() { return windowSize(GEO, settings.scale || 1); }
function nick() { return '你'; }  // 不再使用「主人」等称呼，也不提供称呼设置

// ================= 台词 =================
const T = (tpl, vars) => persona.fill(tpl, Object.assign({ nick: nick() }, vars || {}));
const pickT = list => T(persona.pick(list));
const pickP = scene => T(persona.pick(persona.pool(scene)));   // 按当前性格取场景台词

// ================= 窗口创建 =================
function petWindowOpts(w, h, x, y) {
  return {
    width: w, height: h, x, y,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false, focusable: false, show: !settings.hidden,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'   // 素材 mp3 需与动作帧同时开播，不能等用户手势
    }
  };
}

function createPet() {
  const id = ++petSeq;
  const { w, h } = petSize();
  const area = screen.getPrimaryDisplay().workArea;
  const slot = (id - 1) % 5;
  const x0 = Math.max(area.x + 20, area.x + area.width - 40 - w - slot * (w + 20));
  // 出生点必须与物理地面完全一致（physics 的地面 = workArea.height - 8），
  // 否则开局会有一次几像素的沉降并被当成「落地回弹」，污染甩出测试的日志判定。
  const y0 = area.y + area.height - 8 - h;
  const win = new BrowserWindow(petWindowOpts(w, h, x0, y0));
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.on('console-message', (e, level, message, line, sourceId) => rlog('pet' + id + ':console', level + ' ' + message + ' @' + sourceId + ':' + line));
  win.webContents.on('did-fail-load', (e, code, desc, url) => rlog('pet' + id + ':fail-load', code + ' ' + desc + ' ' + url));
  // 加载阶段探针：仅测试模式记录导航各节点，定位「一直加载中」卡在哪一步（生产零开销）
  if (process.env.DAISJ_E2E === '1') {
    const wc0 = win.webContents;
    const mark = t => () => rlog('pet' + id + ':loadmark', t + ' url=' + String(wc0.getURL() || '').slice(-30));
    wc0.on('did-start-navigation', mark('start-nav'));
    wc0.on('did-navigate', mark('navigated'));
    wc0.on('dom-ready', mark('dom-ready'));
    wc0.on('did-frame-finish-load', mark('frame-finish'));
    wc0.on('did-finish-load', mark('finish-load'));
    wc0.on('did-stop-loading', mark('stop-loading'));
    wc0.on('render-process-gone', (e, d) => rlog('pet' + id + ':gone', JSON.stringify(d || {})));
  }
  win.webContents.on('preload-error', (e, p, err) => rlog('pet' + id + ':preload-error', p + ' ' + (err && err.message)));
  winwatch.attach(win, '桌宠#' + id, LOG_DIR);   // 渲染崩溃自动重载 + 首帧重绘，桌宠不再一崩就消失
  win.webContents.on('did-finish-load', () => {
    // 页面就绪后下发几何与音量（渲染层收到 geometry 才开始绘制循环）
    sendToPet(findPet(id), 'pet:geometry', Object.assign({}, GEO, { scale: settings.scale || 1, stickers: GEO.stickers || null, skin: GEO.skin || 'daisj' }));
    sendToPet(findPet(id), 'pet:volume', settings.volume);
  });
  win.loadFile(path.join(__dirname, 'pet.html'), { query: { id: String(id) } });
  const b0 = win.getBounds();
  const st = { id, x: b0.x, y: b0.y, w: b0.width, h: b0.height, vx: 0, vy: 0, dragging: false, grounded: true };
  const p = { id, win, st, samples: [], dragOff: { x: b0.width / 2, y: b0.height / 2 }, busyUntil: 0, busyToken: 0, runTarget: null, saved: null, lastAction: null, lastFlip: false,
    idleMode: 'idle', idleNext: Date.now() + 15000 + id * 4000, lastInteract: Date.now() };
  pets.push(p);
  return id;
}

function findPet(id) { return pets.find(q => q.id === id); }
function primaryPet() { return pets[0] || null; }

function removePet() {
  const p = pets.pop();
  if (p && !p.win.isDestroyed()) p.win.close();
}

function setPetCount(n) {
  n = Math.max(1, Math.min(6, n | 0));
  while (pets.length < n) createPet();
  while (pets.length > n) removePet();
  settings.petCount = pets.length;
  refreshTray();
}

function applyScale() {
  const { w, h } = petSize();
  for (const p of pets) {
    if (p.win.isDestroyed()) continue;
    // Windows 上 resizable:false 的窗口 setSize 不生效：临时放开→设尺寸→恢复锁定
    p.win.setResizable(true);
    p.win.setSize(w, h);
    p.win.setResizable(false);
    // st.w/h 必须保存「窗口真实 DPI 尺寸」（= getBounds 读回值），而非请求的逻辑尺寸 w/h。
    // fractional DPI（1.75）下请求 486 系统可能给 488，若 st 记 486，物理循环每帧 setBounds
    // 会把窗口按 486 重钉、系统又圆回 488，形成反复 resize 抖动。读回真实值即可稳定。
    const b1 = p.win.getBounds();
    p.st.w = clampInt(b1.width); p.st.h = clampInt(b1.height);
    sanitizePet(p.st, p.st.w, p.st.h);
    const area = screen.getPrimaryDisplay().workArea;
    p.st.x = Math.min(Math.max(p.st.x, area.x), area.x + area.width - p.st.w);
    p.st.y = area.y + area.height - 8 - p.st.h;
    p.st.x = clampInt(p.st.x); p.st.y = clampInt(p.st.y);
    p.win.setBounds({ x: p.st.x, y: p.st.y, width: p.st.w, height: p.st.h });
    // 缩放同样只改窗口尺寸：渲染层内部按同一系数等比绘制，素材不会被拉伸
    sendToPet(p, 'pet:scale', settings.scale || 1);
  }
  logEnv();
}

/** 有限数校验：任何 NaN/Infinity 立即复位，防止 setPosition 转换失败 */
function sanitizePet(st, fallbackW, fallbackH) {
  const W = Number.isFinite(st.w) && st.w > 0 ? st.w : (fallbackW || GEO.base.w);
  const H = Number.isFinite(st.h) && st.h > 0 ? st.h : (fallbackH || GEO.base.h);
  st.w = Math.round(W); st.h = Math.round(H);
  if (!Number.isFinite(st.x)) st.x = 80;
  if (!Number.isFinite(st.y)) st.y = 80;
  if (!Number.isFinite(st.vx)) st.vx = 0;
  if (!Number.isFinite(st.vy)) st.vy = 0;
  st.x = clampInt(st.x); st.y = clampInt(st.y);
}
function clampInt(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-100000, Math.min(100000, Math.round(v)));
}

/**
 * 统一的位置写入：用 setBounds 同时钉住权威宽高，而非只 setPosition。
 * fractional DPI（1.75）下对透明窗口反复 setPosition 会让尺寸逐帧累积膨胀，
 * 所有「移动宠物窗口」的地方都必须走这里，避免人物越拖越大、最终移出屏幕。
 */
function placePet(p, x, y) {
  if (!p || p.win.isDestroyed()) return;
  const nx = clampInt(x), ny = clampInt(y);
  const w = clampInt(p.st.w), h = clampInt(p.st.h);
  p.win.setBounds({ x: nx, y: ny, width: w, height: h });
}

// 皮肤热切换：重建几何 → 重设窗口尺寸 → 重载渲染页（did-finish-load 会重发新几何）。
// 旧 daisj 与新 qianqian 素材平行共存，settings.skin 随时可切回，不删任何素材。
function applySkin() {
  loadGeometry();
  const { w, h } = petSize();
  const area = screen.getPrimaryDisplay().workArea;
  for (const p of pets) {
    if (p.win.isDestroyed()) continue;
    p.runTarget = null; cancelActTimer(p); p.lastAction = null;
    p.win.setResizable(true);
    p.win.setSize(w, h);
    p.win.setResizable(false);
    const b1 = p.win.getBounds();
    p.st.w = clampInt(b1.width); p.st.h = clampInt(b1.height);
    p.st.x = clampInt(Math.min(p.st.x, area.x + area.width - p.st.w - 10));
    p.st.y = clampInt(area.y + area.height - 8 - p.st.h);
    p.st.vx = 0; p.st.vy = 0; p.st.grounded = true;
    placePet(p, p.st.x, p.st.y);
    p.win.reload();
  }
  saveSettings(); refreshTray();
  flog('settings', '皮肤切换为 ' + settings.skin + '（几何 ' + GEO.base.w + 'x' + GEO.base.h + '）');
}

function sendToPet(p, channel, payload) {
  if (!p || p.win.isDestroyed()) return;
  // 循环/呼吸类消息去重：同一条待机/坐躺消息被多个收尾路径反复下发时，
  // 渲染层会从头重启帧动画（一跳一跳的根因）。签名相同且仍在循环期→不再发。
  if (channel === 'pet:action' && payload && !payload.ms && (payload.loop === true || payload.breath === true)) {
    const sig = JSON.stringify([payload.action || payload.pose || '', !!payload.flip, !!payload.loop, !!payload.holdLast, payload.startFrame || 0]);
    if (p._loopSig === sig) return;
    p._loopSig = sig;
  } else if (channel === 'pet:action') {
    p._loopSig = null;   // 一次性动作打断循环：下次回待机必须真发
  }
  p.win.webContents.send(channel, payload);
}
function broadcast(channel, payload) {
  for (const p of pets) sendToPet(p, channel, payload);
}

/**
 * 让某只大小姐做一个动作。
 * @param {object} p 宠物
 * @param {object} m {action|pose, loop, holdLast, flip, breath, audio, ms}
 *   ms>0 表示 ms 后自动回待机（送奶茶/记账/递伞这类一次性动作）
 */
// 动作状态机收敛到 lib/fsm.cjs（令牌/计时/真开播重计时/互动静默），
// 副作用注入：发消息走 sendToPet，回待机走 backToIdle，拦截判定读 block。
const FSM = fsmMod.createFsm({
  isQq,
  isQwenpet,
  qwenMap: () => (GEO && GEO.map) || null,
  qwenClips: () => (GEO && GEO.clips) || null,
  clips: (n) => (isQq() && GEO && GEO.clips) ? GEO.clips[n] : null,
  send: (p, m) => sendToPet(p, 'pet:action', m),
  backToIdle: (p) => backToIdle(p),
  isBlocked: () => block.active,
  quietMs: () => IDLE_QUIET_MS
});
const act = FSM.act;
const onClipStart = FSM.onClipStart;
const cancelActTimer = FSM.cancelActTimer;
const markInteract = FSM.markInteract;
function actAll(m) { for (const p of pets) act(p, m); }

function backToIdle(p) {
  const q = p || primaryPet();
  if (!q) return;
  // 坐/躺窗沿时任何收尾都恢复原坐躺姿，绝不擅自站起来（"躺着就好好躺着"）
  if (q.st.perched && q.st.perchAction && GEO.clips && (GEO.clips[q.st.perchAction] || (isQwenpet() && GEO.clips[QWEN_MAP[q.st.perchAction]]))) {
    const pa = isQwenpet() ? (QWEN_MAP[q.st.perchAction] || q.st.perchAction) : q.st.perchAction;
    const pm = perchActMsg(pa);
    if (isQwenpet()) { delete pm.loopRange; delete pm.pingpong; }
    sendToPet(q, 'pet:action', pm);
    return;
  }
  sendToPet(q, 'pet:action', fsmMod.idleMsg(q.idleMode, isQq(), isQwenpet() ? (GEO.idleName || '待机呼吸休闲') : null));
}

// ================= 千千：动作翻译 / 情绪卡 / 好感度互动 =================
// 路线丙：身体永远是同一张全身立绘，旧帧动作翻译成程序化动作 + 情绪反应卡，
// 绝不出现半身/全身跳变；情绪卡从头顶弹出，2.6 秒淡出。
// 翻译表与 qqActMsg 已收敛到 lib/fsm.cjs（动作状态机），此处只保留引用
const { QQ_CLIP_MAP, QQ_EMOTE_MAP, qqActMsg } = fsmMod;
// 表情动作化：贴纸不再弹右上角，情绪直接由全身表情动作帧演出来
const EMOTE_ACT = {
  '一脸智慧': 'em_wise', '上班好累': 'em_tired', '千千一笑': 'em_smile', '千千喜欢': 'em_love',
  '千千懂啦': 'em_nod', '千千抱抱': 'em_hug', '千千有问': 'em_ask', '千千生气': 'em_angry',
  '千千认可': 'em_nod', '咕噜咕噜': 'em_smile', '哇库哇库': 'em_excited', '嘿嘿一笑': 'em_hehe',   // 咕噜咕噜旧喝奶茶帧弃用→微笑
  '害羞千千': 'pat', '开心起飞': 'happy', '志在必得': 'em_confident', '怎么回事': 'em_confused',
  '怎么这样': 'em_sad', '没事我帮': 'em_help', '算力不足': 'em_dizzy', '请喝奶茶': 'tea_long',
  '萌贵族举手提问': 'em_ask', '蓝发少女执扇轻笑': 'em_smile', '蓝紫发小女孩开心举起双拳': 'em_excited',
  '千千托腮萌笑': 'em_chin'
};
function emote(p, name, ms) {
  if (isQwenpet()) {
    const q = p || primaryPet();
    if (!q || q.st.perched) return;
    const a = QWEN_MAP[EMOTE_ACT[name]];
    if (!a || !GEO.clips[a]) return;
    if (q.actName === a && Date.now() < (q.busyUntil || 0)) return;
    const c = GEO.clips[a];
    act(q, { action: a, loop: false, ms: Math.round(c.count / c.fps * 1000) });
    return;
  }
  if (!isQq()) return;
  const q = p || primaryPet();
  if (!q) return;
  const a = EMOTE_ACT[name];
  if (!a || !GEO.clips || !GEO.clips[a]) return;   // 动作帧没入库前安静跳过，绝不弹贴纸
  if (q.st.perched) return;   // 坐/躺窗沿时不插播站姿情绪动作，保持好好躺/坐
  if (q.actName === a && Date.now() < (q.busyUntil || 0)) return;   // 同动作正在播：不重复下发（防奶茶序列双播）
  flog('emote', `#${q.id} 表情动作「${name}」→ ${a}`);
  act(q, { action: a });
}
function emoteRandom(p, names, ms) {
  if (!names || !names.length) return;
  emote(p, names[Math.floor(Math.random() * names.length)], ms);
}
// 表情切换：立绘五官换成情绪脸（happy/surprised/sad/angry/shy），ms 后恢复原脸
function qqFace(p, name, ms) {
  if (!isQq() || !GEO.faces || !GEO.faces.includes(name)) return;
  const q = p || primaryPet();
  if (!q) return;
  sendToPet(q, 'pet:face', { name, ms: Number(ms) || 2600 });
}
// 好感度加分互动都有冷却，防连点刷分；扣分只认真实伤害行为
let lastPatAt = 0, lastFeedAt = 0, lastHurtAt = 0;
function patHead(p, from) {
  const q = p || primaryPet();
  if (!q || !AFF) return { ok: false, error: '没有可用桌宠' };
  const now = Date.now();
  markInteract(q);
  // 摸头=她站定享受：停散步/清绊倒定时，演出期间不再边走边被插播跌倒（抽搐根因之一）
  q.runTarget = null; q.runSpeed = 0; q.wanderTripAt = 0; q.lastAction = null;
  // 悬停=用户视频确诊的「被风吹」轻摇+害羞甜笑（程序化无缝）；点击/菜单才播摸头压扁
  // 坐/躺窗沿时只回话不播站姿动作，绝不把她从窗沿上拽起来
  if (!q.st.perched) {
    if (isQwenpet()) act(q, { action: from === 'hover' ? 'pat_wind' : 'pat' });
    else if (from === 'hover') act(q, { action: 'pat_wind', loop: true, ms: 5000 });
    else act(q, { action: 'pat' });
  }
  // 真帧自带害羞表情，不插播表情动作/叠脸，避免打断风吹循环
  // 悬停循环重播时冷却期内只播动画不说话，避免每 8 秒复读一句
  if (now - lastPatAt < 8000) { if (from !== 'hover') say(T('唔……刚摸过啦，让本小姐缓一缓。'), 3000); return { ok: true, affection: AFF.get(), cooled: true }; }
  lastPatAt = now;
  const a = AFF.adjust(2, '摸摸头' + (from ? '(' + from + ')' : ''));
  if (COMPANION) COMPANION.bump(0.15, '摸摸头');
  say(pickP('PAT'), 3600);
  return { ok: true, affection: AFF.get(), delta: a.delta };
}
function feedTea(p, from) {
  const q = p || primaryPet();
  if (!q || !AFF) return { ok: false, error: '没有可用桌宠' };
  const now = Date.now();
  markInteract(q);
  // 喝奶茶=站定慢慢喝：停散步/清绊倒定时，长序列演出不被跌倒插播打断
  q.runTarget = null; q.runSpeed = 0; q.wanderTripAt = 0; q.lastAction = null;
  // 冷却期内只回话，不重播动画（重播会把长序列从头打断）
  if (now - lastFeedAt < 20000) { say(T('本小姐还在喝呢，别急嘛。'), 3000); return { ok: true, affection: AFF.get(), cooled: true }; }
  // 自饮序列只播一次：拿到→喝一口→微笑→把杯子放到身侧（真帧自带表情，不叠脸不双播）
  if (isQwenpet()) {
    const c = GEO.clips['大口吃零食'];
    const ms = c ? Math.round(c.count / c.fps * 1000) : 10000;
    act(q, { action: 'tea_long', loop: false, ms, audio: '大口吃零食' });
  } else {
    const tc = GEO.clips && GEO.clips.tea_long;
    const tms = tc && tc.files ? Math.round(tc.files.length / (tc.fps || 24) * 1000) + 2500 : 13000;
    act(q, { action: 'tea_long', loop: false, holdLast: true, ms: tms });
  }
  lastFeedAt = now;
  const a = AFF.adjust(3, '喂奶茶' + (from ? '(' + from + ')' : ''));
  if (COMPANION) COMPANION.bump(0.2, '喂奶茶');
  say(pickP('TEA'), 4200);
  return { ok: true, affection: AFF.get(), delta: a.delta };
}
// 伤害行为：暴力摔/拖甩/辱骂才扣好感；跌倒本身不扣（她自己摔的不怪你）
function hurt(p, reason, delta) {
  const q = p || primaryPet();
  if (!q || !AFF) return;
  const now = Date.now();
  cancelActTimer(q);   // 委屈演出接管舞台，不被旧的回待机定时器打断
  act(q, { action: 'fall' });
  emoteRandom(q, ['千千生气', '怎么这样', '怎么回事']);
  qqFace(q, 'sad', 4000);
  if (now - lastHurtAt < 3000) return;
  lastHurtAt = now;
  const a = AFF.adjust(delta || -6, reason);
  if (COMPANION) COMPANION.bump(-0.3, '伤害行为');
  const low = AFF.get().value < 40;
  say(low ? T('你这样对本小姐……本小姐有点难过。但不会不理你的，只是需要轻一点。') : pickP('HURT'), 4200);
  flog('affection', `伤害行为「${reason}」扣 ${a.delta} → ${a.value}`);
}
// 她自己绊倒：演出跌倒+爬起，不扣好感
function tripFall(p, why) {
  const q = p || primaryPet();
  if (!q) return;
  cancelActTimer(q);   // 跌倒接管舞台：作废之前的回待机定时器，免得躺到一半被拉起来
  flog('walk', `#${q.id} 绊倒（${why}）`);
  act(q, { action: 'fall' });
  emoteRandom(q, ['怎么这样', '怎么回事']);
  qqFace(q, 'surprised', 3000);
  if (Math.random() < 0.6) say(pickP('THROW'), 3600);
}
// 散步调度：空闲时按好感度权重决定要不要出去走走；走路途中低概率自己绊倒
function wanderTick(now) {
  for (const p of pets) {
    if (p.st.perched || !petIsFree(p, now) || now < p.idleNext) continue;
    if (now < (p.busyUntil || 0)) continue;   // 动作演出中（摸头/喝奶茶等）不抢戏，演完再调度
    // 空闲随机眨眼：每 5~11 秒眨一次，160ms 恢复
    if (now >= (p.blinkNext || 0)) {
      p.blinkNext = now + 5000 + Math.random() * 6000;
      sendToPet(p, 'pet:face', { name: 'blink', ms: 160 });
    }
    // 陪伴节奏：待机=安静站着呼吸眨眼，小动作/散步都是稀有点缀，间隔长且随机，去掉程序感。
    // 小动作 3%、演完歇 3~7 分钟；散步 6%×好感权重、走完歇 2 分钟以上。
    if (Math.random() < 0.03) {
      const pool = ['nap', 'stretch', 'wave', 'em_smile', 'em_love', 'em_chin', 'em_hehe'];   // 旧奶茶序列移出随机池：喝奶茶只由互动/定时触发新序列
      const a = pool[Math.floor(Math.random() * pool.length)];
      act(p, { action: a });
      p.idleNext = now + (IDLE_FAST ? 6000 : 180000 + Math.random() * 240000);
      flog('idle', `#${p.id} 自己演 ${a}`);
      continue;
    }
    const w = AFF ? AFF.weight() : 0.8;
    // 好感低时更安静（权重小→更少主动散步），但绝不冷暴力：仍会回应互动
    if (Math.random() > 0.06 * w) { p.idleNext = now + (IDLE_FAST ? 4000 : 60000 + Math.random() * 120000); continue; }
    const area = screen.getPrimaryDisplay().workArea;
    const span = Math.max(120, area.width - p.st.w - 60);
    const tx = clampInt(area.x + 30 + Math.random() * span);
    const ty = area.y + area.height - 8 - p.st.h;
    p.runTarget = { x: tx, y: ty, wander: true };
    p.runSpeed = 85 + Math.random() * 40;
    p.wanderTripAt = Math.random() < 0.22 ? now + 1200 + Math.random() * 2600 : 0;
    p.lastAction = null;
    flog('walk', `#${p.id} 出门散步 → x=${tx}（好感权重=${w.toFixed(2)}）`);
    if (Math.random() < 0.4) emoteRandom(p, ['开心起飞', '哇库哇库', '千千一笑']);
    p.idleNext = now + (IDLE_FAST ? 8000 : 120000);
  }
}
// 同好包空闲调度：节奏与千千一致（安静陪伴为主，小动作稀有点缀），动作池换 106 动作精华
function qwenpetTick(now) {
  for (const p of pets) {
    if (p.st.perched || !petIsFree(p, now) || now < p.idleNext) continue;
    if (now < (p.busyUntil || 0)) continue;
    if (Math.random() < 0.04) {
      const pool = (GEO && GEO.pool) || QWEN_POOL;
      const a = pool[Math.floor(Math.random() * pool.length)];
      const c = GEO.clips[a];
      const ms = c ? Math.round(c.count / c.fps * 1000) : 10000;
      act(p, { action: a, loop: false, ms });
      p.idleNext = now + (IDLE_FAST ? 6000 : 180000 + Math.random() * 240000);
      flog('idle', `#${p.id} 同好包自己演 ${a}`);
      continue;
    }
    const w = AFF ? AFF.weight() : 0.8;
    if (Math.random() > 0.06 * w) { p.idleNext = now + (IDLE_FAST ? 4000 : 60000 + Math.random() * 120000); continue; }
    const area = screen.getPrimaryDisplay().workArea;
    const span = Math.max(120, area.width - p.st.w - 60);
    const tx = clampInt(area.x + 30 + Math.random() * span);
    const ty = area.y + area.height - 8 - p.st.h;
    p.runTarget = { x: tx, y: ty, wander: true };
    p.runSpeed = 70 + Math.random() * 30;
    p.lastAction = null;
    flog('walk', `#${p.id} 同好包出门散步 → x=${tx}`);
    p.idleNext = now + (IDLE_FAST ? 8000 : 120000);
  }
}
// 哼歌陪听（千音乐玩法的自然融入：不引外部代码，用同好包「悠闲哼歌」音画同步陪一会儿）
function humAlong() {
  const q = primaryPet();
  if (!q) return { ok: false, error: '没有可用桌宠' };
  const name = '悠闲哼歌';
  const c = GEO && GEO.clips && GEO.clips[name];
  markInteract(q);
  if (c) {
    const ms = Math.round(c.count / c.fps * 1000);
    act(q, { action: name, loop: false, ms, audio: name });
    say(pickP('HUM'), 4000);
    return { ok: true, ms };
  }
  // 千千皮肤没有哼歌真帧：开心轻摆 + 温柔台词兜底，任何皮肤都能陪听
  const ms = 6000;
  act(q, { action: 'happy', loop: true, ms });
  say(pickP('HUM'), 4000);
  return { ok: true, ms, fallback: true };
}
// 丢垃圾（返工版）：把文件拖到大小姐身上 → 气泡问「确定要丢吗」→ 说是 →
// 播丢垃圾真帧动画 → 只送回收站（shell.trashItem），绝不永久删除、不碰目录。
let trashAsk = null;   // {paths, from, petId, timer}
function trashHint(from) {
  const p = primaryPet();
  if (p) markInteract(p);
  say(T('把不要的文件或文件夹直接拖到本小姐身上就好啦～我会先问你一声，确认后只丢进回收站，随时能捞回来；丢不动的我会告诉你原因。'), 7000);
  return { ok: true, hint: true, from: from || 'menu' };
}
function askTrashConfirm(p, paths, from) {
  const q = p || primaryPet();
  if (!q) return { ok: false, error: '没有可用桌宠' };
  const list = (paths || []).map(f => path.resolve(String(f || '')))
    .filter(f => { try { fs.statSync(f); return true; } catch (_) { return false; } }).slice(0, 20);
  if (!list.length) { say(T('这些丢不了呢……可能不存在或没权限，换个东西拖给本小姐试试。'), 5000); return { ok: false, error: '没有可丢的东西' }; }
  if (trashAsk) { clearTimeout(trashAsk.timer); trashAsk = null; }
  markInteract(q);
  const names = list.map(f => path.basename(f)).join('、');
  trashAsk = { paths: list, from: from || 'drop', petId: q.id, timer: null };
  flog('trash', `拖入 ${list.length} 个文件，询问确认：${names}`);
  sayConfirm(T(`确定要把这 ${list.length} 个东西丢掉吗？（${names}）只进回收站，后悔了能捞回来。`));
  trashAsk.timer = setTimeout(() => {
    if (!trashAsk) return;
    trashAsk = null; hideBubble();
    say(T('先不丢啦，想丢了再拖给我～'), 3500);
  }, 20000);
  return { ok: true, asking: true, count: list.length };
}
function answerTrash(yes) {
  const ask = trashAsk; trashAsk = null;
  if (!ask) return { ok: false };
  if (ask.timer) clearTimeout(ask.timer);
  const p = findPet(ask.petId) || primaryPet();
  if (!yes) {
    if (p) { markInteract(p); emote(p, '千千认可'); }
    say(T('好～先留着，本小姐不动它。'), 3500);
    return { ok: true, canceled: true };
  }
  if (p) { markInteract(p); cancelActTimer(p); act(p, { action: 'trash' }); emote(p, '千千认可'); }
  flog('trash', `确认丢 ${ask.paths.length} 个 → 播丢垃圾动画`);
  // 动画演到一半再真正送回收站：先看到她丢，再去回收站找
  setTimeout(async () => {
    const res = await trashMod.trashFiles({ shell, paths: ask.paths, log: m => flog('trash', m) });
    const names = res.trashed.map(f => path.basename(f)).join('、');
    if (res.trashed.length && !res.failed.length) say(T(`丢好啦，${res.trashed.length} 个进了回收站（${names}），后悔了随时能捞回来。`), 5200);
    else if (res.trashed.length) say(T(`丢进去 ${res.trashed.length} 个；${res.failed.map(x => path.basename(x.path) + '：' + x.error).join('；')}，这几个没丢成。`), 6500);
    else say(T(`没丢成呢：${res.failed.map(x => path.basename(x.path) + '：' + x.error).join('；')}`), 6500);
  }, 1200);
  return { ok: true, trashing: ask.paths.length };
}

// ================= 自己待着的待机状态 =================
// 用户没跟她玩的时候，她会在几种待机状态之间自己切换：
//   idle         站着轻轻呼吸（甲方原图）
//   idle_fan     一手拎挎包、一手慢悠悠扇扇子（悠闲大小姐）
//   idle_holdtea 捧着自己的奶茶发呆（不跟用户互动）
//   idle_sip     捧着奶茶时偶尔吸一口，喝完回到 idle_holdtea
// 按场景调整概率：刚送过奶茶 → 她也给自己留了一杯，多捧奶茶、喝奶茶；
// 天热（≥26℃）→ 多扇扇子；下午茶时间 14~17 点 → 奶茶多一些。
// 用户一互动（点、拖、记账、各功能）就回到普通站姿，安静 20 秒后再继续自己玩。
const IDLE_FAST = process.env.DAISJ_IDLE_FAST === '1';      // 仅测试用：加快待机切换
const IDLE_QUIET_MS = IDLE_FAST ? 3000 : 20000;
let lastTempC = null;

// idleMsg / markInteract 已收敛到 lib/fsm.cjs：待机消息走 fsmMod.idleMsg，互动静默走 FSM.markInteract

// ================= 层级守护（修「被窗口压住后点不动、拖不动」）=================
// 实证根因：桌宠窗口是 alwaysOnTop + focusable:false。Windows 上「同属置顶档」的窗口之间
// 仍按激活顺序排层，而不可激活的桌宠永远排在置顶档最下面。于是别的置顶窗口
// （开了置顶的播放器/工具窗，或最大化后被系统重新排层的窗口）一被激活，就把她压到下面 ——
// 此时鼠标事件根本送不到桌宠窗口，pointerdown 都收不到，既拖不动也无法自救，
// 表现正是「人看得见，但点不动」。
// 对策：不依赖鼠标事件，由物理 tick 周期性重新声明置顶并抬到档首（moveTop）。
// 两个必须避开的坑：
//  1) 右键菜单弹出期间要暂停，否则原生菜单会被她盖住（hideOverlay 注释里踩过这个坑）；
//  2) 下班拦截时层级必须维持 拦截层0 < 桌宠2 < 气泡3，不能统一抬成 0，否则点不到她、无法放行。
let liftNext = 0;
let menuOpen = false;
let cursorWasInside = false;   // 上一拍鼠标是否在她区域内（用于边沿检测）
// 周期只做「重申置顶标记」（幂等、不抢别的窗口位置）；
// 真正抢档首 moveTop 留给鼠标进入、按下、唤醒、重新显示这些明确时机，
// 否则每几百毫秒 moveTop 会让其他置顶窗口来回跳。
const LIFT_MS = 3000;

function liftPets(why, force) {
  if (settings.pin === false || settings.hidden) return;
  const petLvl = block.active ? 2 : 0;
  const bubLvl = block.active ? 3 : 0;
  // force 时抢档首用「先撤置顶再重新声明」：Electron 文档明确 moveTop 在 Windows 上
  // 可能把置顶窗降回普通层（SetWindowPos 用 HWND_TOP），而 hideOverlay 里正是用
  // false→true 这套让桌宠重新浮到拦截层之上的，行为已被实测验证。
  const raise = (win, lvl) => {
    if (force) { win.setAlwaysOnTop(false); win.setAlwaysOnTop(true, 'screen-saver', lvl); }
    else win.setAlwaysOnTop(true, 'screen-saver', lvl);
  };
  for (const q of pets) {
    if (!q.win.isDestroyed()) {
      try { raise(q.win, petLvl); } catch (e) { rlog('lift', '桌宠抬层失败 ' + e.message); }
    }
  }
  if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) {
    try { raise(bubbleWin, bubLvl); } catch (e) { rlog('lift', '气泡抬层失败 ' + e.message); }
  }
  if (why) rlog('lift', '层级守护：' + why + (force ? '（抢档首）' : ''));
}
function idleScene(now) {
  const h = new Date(now).getHours();
  if (teaUntil > now) return 'tea';
  if (lastTempC !== null && lastTempC >= 26) return 'hot';
  if (h >= 14 && h < 17) return 'afternoon';
  return 'normal';
}
function weightedPick(w) {
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(w)) { if ((r -= v) < 0) return k; }
  return Object.keys(w)[0];
}
function petIsFree(p, now) {
  return p && !p.win.isDestroyed() && !settings.hidden && !p.st.dragging && !p.runTarget && !p.st.perched &&
    p.st.grounded && p.busyUntil <= now && !(block.active && p.id === block.petId) &&
    (now - p.lastInteract) >= IDLE_QUIET_MS;
}
function idleTick() {
  const now = Date.now();
  if (isQwenpet()) { qwenpetTick(now); return; }   // 同好包：空闲=散步+106动作稀有轮换
  if (isQq()) { wanderTick(now); return; }   // 千千：空闲=散步/呼吸，不用帧动画待机轮换
  for (const p of pets) {
    if (p.st.perched) continue;
    if (!petIsFree(p, now) || now < p.idleNext) continue;
    const scene = idleScene(now);
    // 捧着奶茶时，有一半机会先吸一口再说
    if (p.idleMode === 'idle_holdtea' && Math.random() < (scene === 'tea' ? 0.7 : 0.5)) {
      const clip = GEO.clips.idle_sip;
      const ms = Math.round((clip.frames / clip.fps) * 1000);
      flog('idle', `#${p.id} 吸一口奶茶（场景=${scene}）`);
      act(p, { action: 'idle_sip', loop: false, holdLast: true, ms: ms + 300 });   // 播完 act 定时器回 idle_holdtea
      p.idleNext = now + ms + (IDLE_FAST ? 2000 : 8000 + Math.random() * 8000);
      continue;
    }
    const W = {
      tea:       { idle: 10, idle_fan: 15, idle_holdtea: 75 },
      hot:       { idle: 25, idle_fan: 55, idle_holdtea: 20 },
      afternoon: { idle: 30, idle_fan: 25, idle_holdtea: 45 },
      normal:    { idle: 40, idle_fan: 35, idle_holdtea: 25 }
    }[scene];
    let next = weightedPick(W);
    if (next === p.idleMode) next = weightedPick(W);          // 尽量换个花样
    p.idleMode = next;
    flog('idle', `#${p.id} 自己待着 → ${next}（场景=${scene}）`);
    sendToPet(p, 'pet:action', fsmMod.idleMsg(next, isQq(), isQwenpet() ? (GEO.idleName || '待机呼吸休闲') : null));
    p.idleNext = now + (IDLE_FAST ? 7000 : 25000 + Math.random() * 20000);
  }
}
async function refreshTemp() {
  try {
    const j = await fetchForecast(settings.city);
    const t = Number(j && j.current_condition && j.current_condition[0] && j.current_condition[0].temp_C);
    if (Number.isFinite(t)) { lastTempC = t; flog('idle', `当前气温 ${t}℃（${settings.city}）`); }
  } catch (e) { flog('idle', '气温获取失败：' + (e && e.message || e)); }
}

function logEnv() {
  try {
    const d = screen.getPrimaryDisplay();
    const lines = [new Date().toISOString() + ' display bounds=' + JSON.stringify(d.bounds) + ' workArea=' + JSON.stringify(d.workArea) + ' scaleFactor=' + d.scaleFactor];
    for (const p of pets) { if (!p.win.isDestroyed()) lines.push('  pet#' + p.id + ' bounds=' + JSON.stringify(p.win.getBounds())); }
    if (overlayWin && !overlayWin.isDestroyed()) lines.push('  overlay bounds=' + JSON.stringify(overlayWin.getBounds()));
    fs.appendFileSync(path.join(LOG_DIR, 'env.log'), lines.join('\n') + '\n', 'utf8');
    fs.writeFileSync(path.join(LOG_DIR, 'env-live.log'), lines.join('\n') + '\n', 'utf8');
  } catch {}
}

function resetPositions() {
  const area = screen.getPrimaryDisplay().workArea;
  pets.forEach((p, i) => {
    // 用窗口真实尺寸 st.w/st.h（fractional DPI 下与 petSize() 逻辑值可能差几像素），
    // 保证复位后正好落在 physics 地面线上，不会再沉降或触发一次虚假回弹。
    const w = clampInt(p.st.w), h = clampInt(p.st.h);
    const x = Math.max(area.x + 20, area.x + area.width - 40 - w - i * (w + 24));
    const y = area.y + area.height - 8 - h;
    p.st.x = clampInt(x); p.st.y = clampInt(y); p.st.vx = 0; p.st.vy = 0; p.st.grounded = true; p.st.perched = false; p.st.perchWinId = null;
    p.runTarget = null;
    placePet(p, p.st.x, p.st.y);
  });
  logEnv();
}

// ================= 气泡 =================
// 独立置顶小窗口，跟随 1 号大小姐头顶显示。文字里已含称呼，由 persona 统一填充。
let bubbleHideTimer = null;
let bubbleSize = { w: 240, h: 60 };
let bubblePending = null;
let lastBubble = null;      // 最近一次气泡内容（测试与排查用）

function ensureBubble() {
  if (bubbleWin && !bubbleWin.isDestroyed()) return bubbleWin;
  bubbleWin = new BrowserWindow({
    width: 260, height: 80, show: false, frame: false, transparent: true,
    alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, focusable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  bubbleWin.setAlwaysOnTop(true, 'screen-saver');
  bubbleWin.setIgnoreMouseEvents(true);   // 气泡绝不挡点击
  if (process.env.DAISJ_E2E === '1') {
    const wcB = bubbleWin.webContents;
    const markB = t => () => rlog('bubble:loadmark', t + ' url=' + String(wcB.getURL() || '').slice(-30));
    wcB.on('did-start-navigation', markB('start-nav'));
    wcB.on('dom-ready', markB('dom-ready'));
    wcB.on('did-finish-load', markB('finish-load'));
    wcB.on('did-stop-loading', markB('stop-loading'));
    wcB.on('did-fail-load', (e, code, desc) => rlog('bubble:fail-load', code + ' ' + desc));
    wcB.on('render-process-gone', (e, d) => rlog('bubble:gone', JSON.stringify(d || {})));
  }
  bubbleWin.loadFile(path.join(__dirname, 'bubble.html'), { query: { w: 'bubble' } });
  return bubbleWin;
}

/**
 * 显示气泡。
 * @param {string} text 台词（已填充称呼）
 * @param {number} ms 显示毫秒；0=常驻直到 hideBubble
 */
function say(text, ms) {
  const t = String(text == null ? '' : text);
  if (!t) return;
  lastBubble = { text: t, at: Date.now(), ms: Number.isFinite(ms) ? ms : 4200 };
  const w = ensureBubble();
  const dur = Number.isFinite(ms) ? ms : 4200;
  flog('bubble', t);
  const push = () => {
    if (!w || w.isDestroyed()) return;
    w.setIgnoreMouseEvents(true);    // 普通气泡绝不挡点击
    w.webContents.send('bubble:show', { text: t, ms: dur, confirm: false });
    if (!w.isVisible()) w.showInactive();
    placeBubble();
    if (bubbleHideTimer) clearTimeout(bubbleHideTimer);
    if (dur > 0) bubbleHideTimer = setTimeout(() => { if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.hide(); }, dur + 260);
  };
  if (w.webContents.isLoading()) bubblePending = push;
  else push();
  speakAsync(t);   // 语音开关开启时并行合成并播报（失败只记日志，绝不影响气泡）
}
/** 确认气泡：常驻 + 「丢吧/先不丢」按钮（丢垃圾询问用）；气泡临时可点击 */
function sayConfirm(text) {
  const t = String(text == null ? '' : text);
  if (!t) return;
  lastBubble = { text: t, at: Date.now(), ms: 0 };
  const w = ensureBubble();
  flog('bubble', t);
  const push = () => {
    if (!w || w.isDestroyed()) return;
    w.setIgnoreMouseEvents(false);   // 确认模式要能点按钮
    w.webContents.send('bubble:show', { text: t, ms: 0, confirm: true });
    if (!w.isVisible()) w.showInactive();
    placeBubble();
    if (bubbleHideTimer) clearTimeout(bubbleHideTimer);
  };
  if (w.webContents.isLoading()) bubblePending = push;
  else push();
  speakAsync(t);
}
/** 实时语音：气泡文本 → 合成 wav → 通知 1 号宠物窗口播放（file:// 绝对路径）
 *  提速：按句读切段，首段合成好立刻开播，其余段随后按序串播（渲染层队列）。 */
let speakSeq = 0;
function sendSpeak(r) {
  if (!r || !r.ok) return false;
  const p = primaryPet();
  if (!p || p.win.isDestroyed()) return false;
  const src = 'file:///' + String(r.file).replace(/\\/g, '/');
  p.win.webContents.send('pet:speak', { src, name: r.voice || '' });
  return true;
}
function speakAsync(text) {
  const vs = (settings && settings.voice) || {};
  if (!VOICE || !vs.enabled) return;
  const seq = ++speakSeq;
  const { segs, first, rest } = VOICE.synthesizeFirst(text);
  first.then(r => {
    if (seq !== speakSeq) return;                   // 更新的话只播最新一句
    if (!r.ok) { if (r.code !== 'empty') flog('voice', '合成未成功：' + (r.error || r.code)); return; }
    flog('voice', '播报 ' + (r.voice || '') + ' → ' + path.basename(r.file) + (segs.length > 1 ? '（首段/共' + segs.length + '段）' : ''));
    sendSpeak(r);
  }).catch(() => {});
  if (segs.length > 1) rest.then(list => {
    if (seq !== speakSeq) return;
    let n = 0;
    for (const r of list) if (sendSpeak(r)) n++;
    if (n) flog('voice', '续播 ' + n + ' 段');
  }).catch(() => {});
}
function hideBubble() {
  if (bubbleHideTimer) { clearTimeout(bubbleHideTimer); bubbleHideTimer = null; }
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.setIgnoreMouseEvents(true); bubbleWin.hide(); }
}
/** 气泡贴到 1 号大小姐头顶，并夹取在工作区内 */
function placeBubble() {
  if (!bubbleWin || bubbleWin.isDestroyed()) return;
  const p = primaryPet();
  if (!p || p.win.isDestroyed()) return;
  const area = screen.getPrimaryDisplay().workArea;
  const bw = bubbleSize.w, bh = bubbleSize.h;
  const footAbsX = p.st.x + GEO.foot.x * (settings.scale || 1);
  let x = Math.round(footAbsX - bw / 2);
  let y = Math.round(p.st.y - bh + 16);            // 略压窗口顶部，视觉上贴着头
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - bw - 4));
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - bh - 4));
  bubbleWin.setBounds({ x, y, width: bw, height: bh });
}

// ================= 送奶茶 =================
// 每隔 settings.milkteaMinutes 触发：idle_to_milktea 动作 + milktea.mp3 + 气泡，停几秒回待机。
let milkteaTimer = null;
let milkteaRunning = false;
let teaUntil = 0;          // 送过奶茶后 20 分钟内，她自己也捧着一杯

function scheduleMilktea() {
  if (milkteaTimer) { clearTimeout(milkteaTimer); milkteaTimer = null; }
  const mins = settings.milkteaMinutes || 60;
  milkteaTimer = setTimeout(() => {
    doMilktea('timer');
    scheduleMilktea();     // 触发后重新计时，改间隔后下一轮生效
  }, Math.max(10000, mins * 60000));
  flog('milktea', `定时器已排：${mins} 分钟后`);
}

function doMilktea(reason) {
  if (milkteaRunning) { flog('milktea', '跳过：上一次仍在播放'); return false; }
  if (block.active) { flog('milktea', '跳过：下班拦截中'); return false; }
  const pp = primaryPet();
  if (pp && pp.st.perched) { flog('milktea', '跳过：正坐/躺窗沿，不打断她休息'); return false; }
  milkteaRunning = true;
  const clip = GEO.clips.tea_long;
  // 自饮序列只播一次：拿到→喝一口→微笑→放下杯子；时长=帧数/帧率（files 数组），演完回待机
  let ms, holdMs = 3000;
  if (isQwenpet()) {
    const qc = GEO.clips['大口吃零食'];
    ms = qc ? Math.round(qc.count / qc.fps * 1000) : 10000;
    holdMs = 500;
  } else {
    ms = clip && clip.files ? Math.round((clip.files.length / (clip.fps || 24)) * 1000) : 10500;
  }
  const p = primaryPet();
  flog('milktea', `触发（${reason}）：播 ${isQwenpet() ? '大口吃零食' : 'tea_long'} ${ms}ms（语音走心海实时合成），定格 ${holdMs}ms 后回待机`);
  markInteract(p);
  teaUntil = Date.now() + 20 * 60000;
  // 旧 6 条 mp3 已删：语音一律走心海实时合成（say），不再叠旧音轨
  act(p, { action: 'tea_long', loop: false, holdLast: !isQwenpet(), ms: ms + holdMs });
  emoteRandom(p, QQ_EMOTE_MAP.idle_to_milktea);
  if ((isQq() || isQwenpet()) && AFF) { const a = AFF.adjust(1, '送奶茶'); flog('affection', `送奶茶 +${a.delta} → ${a.value}`); }
  say(pickP('MILKTEA'), ms + holdMs);
  setTimeout(() => { milkteaRunning = false; }, ms + holdMs + 200);
  return true;
}

// ================= 下班拦截 =================
// 到点：run_loop 小跑到屏幕正中（往左跑水平翻转）→ overtime_block + overtime.mp3
// → 气泡「不许加班了！」→ 停在「大」字姿势 → 铺全屏透明层挡住所有点击。
// 期间用户试图绕开她操作其它区域，大小姐会气鼓鼓抱怨；点她一下 / Esc / 超时才放行。
const block = { active: false, petId: null, savedPos: null, timer: null, startedAt: 0, releasing: false, nudgeCount: 0, lastNudgeAt: 0 };
const BLOCK_NUDGE_LINES = [
  '明天再做也来得及，先休息一下吧。',
  '本小姐就站在这儿，是想让你别再熬夜啦。',
  '活儿是干不完的，身体要紧，点我一下就好。',
  '累了就别硬撑，剩下的我陪你明天一起弄。',
  '乖，先关掉屏幕，去喝口水。',
  '你要是坚持，本小姐就让步一次，但只到今晚哦。'
];
const RUN_SPEED = 260;      // px/s，小跑速度
const RUN_ARRIVE_PX = 6;    // 到达判定

let offWorkLastFireDate = '';   // 每天只自动触发一次

function parseHHmm(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  return { h: Number(m[1]), mi: Number(m[2]) };
}

/** 每秒检查一次是否到了下班/查天气的时刻（按当天日期去重，不重复触发），到点立即反应 */
function startClock() {
  setInterval(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');

    // 下班拦截
    if (hhmm === settings.offWorkTime && offWorkLastFireDate !== today + '|off') {
      offWorkLastFireDate = today + '|off';
      startBlock('schedule');
    }
    // 雨天递伞
    if (settings.rainEnabled && hhmm === settings.rainTime && offWorkLastFireDate !== today + '|rain') {
      offWorkLastFireDate = today + '|rain';
      checkRainTomorrow('schedule');
    }
    // 万物可记：到点提醒
    if (NOTES && NOTES.items.some(x => x.kind === 'todo' && !x.done && !x.fired && x.due != null && x.due <= Date.now())) {
      remindTick();
    }
  }, 1000);
  flog('clock', `定时检查启动：下班=${settings.offWorkTime} 递伞=${settings.rainEnabled ? settings.rainTime : '关'}`);
}

function startBlock(reason) {
  const p = primaryPet();
  if (!p || p.win.isDestroyed()) { flog('block', '触发失败：没有可用桌宠'); return false; }
  if (block.active) { flog('block', '已在拦截中，忽略重复触发'); return true; }

  const area = screen.getPrimaryDisplay().workArea;
  const scale = settings.scale || 1;
  // 记录原位，放行后回到这里
  markInteract(p);
  block.savedPos = { x: p.st.x, y: p.st.y };
  block.petId = p.id;
  block.active = true;
  block.startedAt = Date.now();
  block.releasing = false;
  block.nudgeCount = 0;
  block.lastNudgeAt = 0;

  // 目标：挡在用户「当前窗口」的正中间（找不到窗口时退回屏幕正中）
  const fw = frontWindowRect(area);
  const cx = fw ? fw.x + fw.w / 2 : area.x + area.width / 2;
  const cy = fw ? fw.y + fw.h / 2 : area.y + area.height / 2;
  const targetX = clampInt(Math.max(area.x, Math.min(area.x + area.width - p.st.w, cx - GEO.foot.x * scale)));
  const targetY = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, cy - p.st.h / 2)));
  flog('block', fw ? `当前窗口：${fw.owner || '?'} (${fw.x},${fw.y},${fw.w}x${fw.h})` : '没取到当前窗口，退回屏幕正中');

  flog('block', `触发（${reason}）：从 (${Math.round(p.st.x)},${Math.round(p.st.y)}) 小跑到 (${targetX},${targetY})，真的挡住=${!!settings.blockReal}`);

  // 停掉其它一次性动作（含待触发的回待机），交给跑动状态机
  cancelActTimer(p);
  p.st.perched = false;
  p.st.vx = 0; p.st.vy = 0;
  p.runTarget = { x: targetX, y: targetY };
  // 拦截要果断：最多约 0.8 秒跑到位（路远就跑快些）
  const dist = Math.hypot(targetX - p.st.x, targetY - p.st.y);
  p.runSpeed = Math.max(RUN_SPEED, dist / BLOCK_RUN_MAX_S);
  // 往左跑要水平翻转（素材本身朝右）；语音和后面的拦截动作按同一时间轴播放
  const goLeft = targetX < p.st.x;
  act(p, { action: 'run_loop', loop: true, flip: goLeft });
  say(pickP('BLOCK'), 0);      // 气泡和语音同时出现，常驻直到放行
  // 一触发就铺拦截层，不等跑到位，避免这一两秒里还能继续操作
  showOverlay();

  // 保险：超时自动解除
  const timeoutMs = Math.max(1, settings.blockTimeoutMin || 10) * 60000;
  if (block.timer) clearTimeout(block.timer);
  block.timer = setTimeout(() => releaseBlock('timeout'), timeoutMs);
  return true;
}

/** 取用户当前（最前面）的普通窗口；太小的忽略。返回屏幕坐标（与 Electron 一致） */
function frontWindowRect(area) {
  try {
    const sf = screen.getPrimaryDisplay().scaleFactor;
    const wins = winEdges.getVisibleWindows(sf);
    for (const w of wins) {
      if (!w || !(w.w >= 200 && w.h >= 150)) continue;
      // 只认和工作区有交集的窗口
      if (w.x + w.w < area.x + 40 || w.x > area.x + area.width - 40 || w.y + w.h < area.y + 40 || w.y > area.y + area.height - 40) continue;
      return w;
    }
  } catch (e) { flog('block', '取当前窗口失败：' + (e && e.message || e)); }
  return null;
}

// 拦截节奏（千千皮肤）：overtime_block 翻译为 em_angry 生气真帧（73帧@24≈3秒），
// 演完一遍循环保持拦截姿势直到放行。语音改由心海实时合成（旧 mp3 已删）。
const BLOCK_RUN_MAX_S = 0.75;
function blockClipMs() {
  const name = QQ_CLIP_MAP.overtime_block || 'em_angry';
  const clip = GEO.clips[name];
  if (!clip) return 1600;
  // 千千素材表帧数字段是 files 数组（旧 clip.frames 不存在 → NaNms → 循环保持消息立即发被去重吞掉）
  const n = Array.isArray(clip.files) ? clip.files.length : Number(clip.frames) || 0;
  if (!n || !clip.fps) return 1600;
  return Math.round((n / clip.fps) * 1000);
}

/** 跑动到位 → 播放拦截动作 + 立即铺层 */
function arriveBlock() {
  const p = findPet(block.petId);
  if (!p || !block.active || p.runTarget) return;
  const ms = blockClipMs();
  flog('block', `到位：播拦截演出 overtime_block（${ms}ms，语音已在跑动时开始），同时铺拦截层，演完循环保持到放行`);
  act(p, { action: 'overtime_block', loop: false, holdLast: true });
  // 到位即铺拦截层（与拦截动作同时），堵住「动画播放期间还能点击」的空档
  showOverlay();
  flog('block', settings.blockReal ? '拦截层已铺：屏幕点击被接管' : '「真的挡住」已关闭：只播动画不挡点击');
  // 演完一遍后循环保持拦截姿势（旧 block_pose 立绘已不存在，发它会回普通待机=没做完）
  setTimeout(() => {
    if (!block.active) return;
    act(p, { action: 'overtime_block', loop: true, pingpong: true });
  }, ms + 120);
}

/**
 * 按 settings.blockReal 设置拦截层是否鼠标穿透，并同步镜像变量。
 * Electron 的 setIgnoreMouseEvents 没有对应 getter，测试与状态查询都依赖 overlayIgnoreMouse。
 * blockReal=true → 不穿透（吃掉点击，真的挡住）；false → 穿透（只播动画）。
 */
function applyOverlayIgnore() {
  overlayIgnoreMouse = !settings.blockReal;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.setIgnoreMouseEvents(overlayIgnoreMouse);
}

function showOverlay() {
  const d = screen.getPrimaryDisplay();
  if (!overlayWin || overlayWin.isDestroyed()) {    overlayWin = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      resizable: false, hasShadow: false, focusable: true, show: false,
      fullscreen: false,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
    });
    overlayWin.setAlwaysOnTop(true, 'screen-saver', 0);
    overlayWin.loadFile(path.join(__dirname, 'overlay.html'), { query: { w: 'overlay' } });
  }
  overlayWin.setBounds({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height });
  // 「真的挡住」= 接收鼠标事件（整层吃掉点击）；关闭 = 完全穿透，只留动画
  applyOverlayIgnore();
  overlayWin.showInactive();
  // 大小姐必须浮在拦截层之上，否则点不到她、无法放行
  // macOS 用 relativeLevel 明确分层（拦截层 0 < 桌宠 2 < 气泡 3），Windows 再 moveTop 兜底
  for (const q of pets) {
    if (!q.win.isDestroyed()) { q.win.setAlwaysOnTop(false); q.win.setAlwaysOnTop(true, 'screen-saver', 2); try { q.win.moveTop(); } catch {} }
  }
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.setAlwaysOnTop(false); bubbleWin.setAlwaysOnTop(true, 'screen-saver', 3); try { bubbleWin.moveTop(); } catch {} }
  registerEscShortcut();
  logEnv();
}

function hideOverlay() {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
  unregisterEscShortcut();
  // 放行后把桌宠和气泡恢复成平时的置顶层级。
  // 拦截时为了浮在拦截层上把它们抬高了一档，若不恢复，macOS 的右键菜单会被桌宠挡在身后。
  for (const q of pets) {
    if (!q.win.isDestroyed()) { q.win.setAlwaysOnTop(false); q.win.setAlwaysOnTop(true, 'screen-saver'); }
  }
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.setAlwaysOnTop(false); bubbleWin.setAlwaysOnTop(true, 'screen-saver'); }
}

function registerEscShortcut() {
  try {
    // overlay 页面自身也监听 Esc；这里再加全局快捷键兜底（拦截层没拿到焦点时也能解除）
    if (!globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => releaseBlock('esc-global'));
  } catch (e) { flog('block', 'Esc 全局快捷键注册失败：' + e.message); }
}
function unregisterEscShortcut() {
  try { if (globalShortcut.isRegistered('Escape')) globalShortcut.unregister('Escape'); } catch {}
}

/**
 * 放行：气泡「哼，就这一次哦」→ 拦截层消失 → 回到原位。
 * @param {string} reason click|esc|esc-global|timeout|manual
 */
function releaseBlock(reason, opts) {
  if (!block.active || block.releasing) return false;
  block.releasing = true;
  const keepPos = !!(opts && opts.keepPos);
  const p = findPet(block.petId);
  flog('block', `放行（${reason}）：撤下拦截层${keepPos ? '（随手拖开）' : '，回到原位'}`);
  if (block.timer) { clearTimeout(block.timer); block.timer = null; }
  hideOverlay();
  hideBubble();
  if (p && !p.win.isDestroyed()) {
    markInteract(p);
    if (!keepPos) act(p, { pose: 'idle', breath: true });
    say(pickP('BLOCK_RELEASE'), 3600);
    const back = block.savedPos;
    if (back && !keepPos) {
      p.runTarget = null;
      p.st.vx = 0; p.st.vy = 0;
      p.st.x = clampInt(back.x); p.st.y = clampInt(back.y);
      placePet(p, p.st.x, p.st.y);
    }
  }
  block.active = false;
  block.savedPos = null;
  block.petId = null;
  setTimeout(() => { block.releasing = false; }, 400);
  logEnv();
  return true;
}

function onOverlayNudge() {
  if (!block.active || block.releasing) return;
  const now = Date.now();
  if (now - block.lastNudgeAt < 1600) return;
  block.lastNudgeAt = now;
  block.nudgeCount = (block.nudgeCount || 0) + 1;
  const p = findPet(block.petId);
  const line = T(BLOCK_NUDGE_LINES[(block.nudgeCount - 1) % BLOCK_NUDGE_LINES.length]);
  flog('block', `用户不听话试图操作屏幕（第 ${block.nudgeCount} 次）→ 抱怨：${line}`);
  say(line, 0);
  if (p && !p.win.isDestroyed() && (block.nudgeCount % 3 === 0)) {
    const ms = blockClipMs();
    act(p, { action: 'overtime_block', loop: false, holdLast: true });
    setTimeout(() => { if (block.active) act(p, { action: 'overtime_block', loop: true, pingpong: true }); }, ms + 120);
  }
}

// ================= 本机联动（千问工作助理 / 任务提醒） =================
// 别的程序（千问工作助理、Codex、Claude Code、脚本……）调用本机 http://127.0.0.1:18620：
//   /status          → 返回运行状态与今日账本统计
//   /bookkeeping     → 联动记账（落库 + 掏小本子动作 + 语音吐槽）
//   /ledger/summary  → 返回今日/本月合计与最近 10 笔明细
//   /milktea         → 送奶茶
//   /umbrella        → 查天气/递伞（force=1 时直接递伞）
//   /overtime        → 下班大字拦截
//   /release         → 解除下班拦截
//   /say             → 冒泡说一句话
//   /done / /help    → 任务完成欢呼 / 卡住求助
const taskAlert = { pending: null, timer: null };

async function onTaskNotify(n) {
  const p = primaryPet();
  if (n.type === 'status') {
    return {
      running: true,
      version: app.getVersion(),
      nick: nick(),
      city: settings.city,
      blockActive: !!block.active,
      todayTotal: LEDGER ? LEDGER.todayTotal() : 0,
      todayCount: LEDGER ? LEDGER.todayCount() : 0,
      monthTotal: LEDGER ? LEDGER.monthTotal() : 0,
      skin: 'qianqian',
      affection: AFF ? AFF.get() : null,
      notesOpen: NOTES ? NOTES.list('open').length : 0,
      notesNext: (() => {
        if (!NOTES) return null;
        const nx = NOTES.nextDue();
        return nx ? { text: nx.text, due: nx.due, dueText: dueLabel(nx.due) } : null;
      })()
    };
  }
  if (n.type === 'ledger_summary') {
    return {
      today: LEDGER.todayTotal(),
      month: LEDGER.monthTotal(),
      todayCount: LEDGER.todayCount(),
      recent: LEDGER.list().slice(0, 10)
    };
  }
  if (!p) return { ok: false, error: '没有可用桌宠' };
  if (settings.hidden && n.type !== 'release') {
    for (const q of pets) if (!q.win.isDestroyed()) q.win.showInactive();
    // 强制显示必须同步清隐藏标记：否则 petIsFree/抬层守护仍被 hidden=true 锁死，
    // 悬停摸头、散步、置顶全部静默失效（「人看得见却点不动、没反应」的根因）
    settings.hidden = false;
    saveSettings(); refreshTray();
    liftPets('联动强制显示', true);
  }

  if (n.type === 'bookkeeping') {
    const rawText = n.text || [n.item, n.amount].filter(Boolean).join(' ');
    flog('link', `收到外部记账联动 from=${n.from || '千问'} text=${rawText}`);
    return addExpense(rawText);
  }
  if (n.type === 'note') {
    flog('link', `收到外部记事联动 from=${n.from || '千问'} text=${n.text || ''}`);
    const r = addNote(n.text, ['todo', 'memo', 'idea'].includes(n.kind) ? n.kind : null);
    if (r.ok) notifyNotesChanged();
    return r;
  }
  if (n.type === 'note_list') {
    if (!NOTES) return { ok: false, error: '记事还没就绪' };
    const open = NOTES.list('open');
    return {
      ok: true,
      items: open.map(x => ({ id: x.id, kind: x.kind, text: x.text, due: x.due, dueText: x.due != null ? dueLabel(x.due) : '' })),
      memos: NOTES.list('memo').slice(0, 20)
    };
  }
  if (n.type === 'note_done') {
    if (!NOTES || !n.text) return { ok: false, error: '缺少要完成的记录 id' };
    const it = NOTES.setDone(n.text, true);
    if (it) { notifyNotesChanged(); flog('link', `外部标记完成：「${it.text}」`); }
    return it ? { ok: true, text: it.text } : { ok: false, error: '没找到这一条。' };
  }
  if (n.type === 'milktea') {
    flog('link', `收到外部送奶茶联动 from=${n.from || '千问'}`);
    return { ok: doMilktea('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'hum') {
    flog('link', `收到外部哼歌陪听联动 from=${n.from || '千问'}`);
    return humAlong();
  }
  if (n.type === 'umbrella') {
    flog('link', `收到外部递伞联动 from=${n.from || '千问'} force=${!!n.force} desc=${n.desc || ''}`);
    if (n.force) {
      doUmbrella({ rain: { descZh: n.desc || '有雨' } });
      return { ok: true, rainy: true, forced: true };
    }
    return await checkRainTomorrow('external:' + (n.from || 'qwen'), false);
  }
  if (n.type === 'overtime') {
    flog('link', `收到外部下班拦截联动 from=${n.from || '千问'}`);
    return { ok: startBlock('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'release') {
    flog('link', `收到外部解除拦截联动 from=${n.from || '千问'}`);
    return { ok: releaseBlock('external:' + (n.from || 'qwen')) };
  }
  if (n.type === 'open_ledger') {
    flog('link', '收到外部请求：打开账本窗口');
    ensureLedgerWin();
    return { ok: true };
  }
  if (n.type === 'look') {
    flog('link', '收到外部请求：看一眼屏幕并讲解');
    return describeScreen('link');
  }
  if (n.type === 'pat') {
    flog('link', `收到外部摸头联动 from=${n.from || '千问'}`);
    return patHead(p, 'external:' + (n.from || 'qwen'));
  }
  if (n.type === 'feed') {
    flog('link', `收到外部喂奶茶联动 from=${n.from || '千问'}`);
    return feedTea(p, 'external:' + (n.from || 'qwen'));
  }
  if (n.type === 'affection') {
    return { ok: true, affection: AFF ? AFF.get() : null };
  }
  if (n.type === 'trash') {
    flog('link', `收到外部丢垃圾联动 from=${n.from || '千问'} paths=${(n.paths || []).length}`);
    if (!n.paths || !n.paths.length) return trashHint('external:' + (n.from || 'qwen'));
    return askTrashConfirm(p, n.paths, 'external:' + (n.from || 'qwen'));
  }
  if (n.type === 'say') {
    const line = n.text || T('本小姐在呢，怎么啦？');
    flog('link', `收到外部说话联动 from=${n.from || '千问'} text=${line}`);
    markInteract(p);
    say(line, 5000);
    return { ok: true, text: line };
  }

  flog('task', `收到${n.type === 'done' ? '完成' : '求助'}通知 from=${n.from || '未知'} text=${n.text || ''}`);
  if (taskAlert.timer) clearTimeout(taskAlert.timer);
  taskAlert.pending = { type: n.type, from: n.from, text: n.text, repeats: 0 };
  playTaskAlert();
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: n.type === 'done' ? '千问大小姐：任务做完了' : '千问大小姐：需要你帮忙',
        body: (n.from ? n.from + '：' : '') + (n.text || (n.type === 'done' ? '快来看看吧' : '快来看一下吧')),
        silent: true
      }).show();
    }
  } catch {}
  return { ok: true };
}

function playTaskAlert() {
  const a = taskAlert.pending;
  const p = primaryPet();
  if (!a || !p) return;
  const isDone = a.type === 'done';
  const tp = persona.pool('TASK');
  const line = T(tp[isDone ? 0 : 1] || (isDone ? persona.TASK_DONE_LINE : persona.TASK_HELP_LINE));
  const detail = [a.from, a.text].filter(Boolean).join('：');
  const clipName = isDone ? 'task_done' : 'task_help';
  const clip = GEO.clips[clipName];
  if (!block.active) {
    markInteract(p);
    if (clip) {
      const ms = Math.round((clip.frames / clip.fps) * 1000);
      act(p, { action: clipName, loop: false, holdLast: false, ms: ms + 200 });
    } else if (isQq()) {
      act(p, { action: isDone ? 'happy' : 'stumble', ms: 2000 });
    }
    emoteRandom(p, QQ_EMOTE_MAP[clipName]);
  }
  say(line + (detail ? `（${detail}）` : ''), 12000);
  const gap = isDone ? 60000 : 30000;
  if (a.repeats < 3) {
    taskAlert.timer = setTimeout(() => {
      if (taskAlert.pending !== a) return;
      a.repeats++;
      flog('task', `用户还没来看，第 ${a.repeats} 次再提醒`);
      playTaskAlert();
    }, gap);
  }
}

/** 用户点她 = 看到提醒了 */
function ackTaskAlert() {
  const a = taskAlert.pending;
  if (!a) return false;
  taskAlert.pending = null;
  if (taskAlert.timer) { clearTimeout(taskAlert.timer); taskAlert.timer = null; }
  flog('task', '用户点了她，提醒已读');
  say(T(a.type === 'done' ? '你来看啦，本小姐等你好一会儿了。' : '这里有点棘手，需要你在旁边看一眼。'), 3600);
  return true;
}

// ================= 下雨递伞 =================
// 每天 settings.rainTime（默认 17:30）查一次明天的天气；明天有雨 →
// umbrella 动作 + umbrella.mp3 + 气泡「明天有雨，记得带伞哦」。
let rainLastDate = '';
let rainRunning = false;

async function fetchForecast(city) {
  const res = await fetch('https://wttr.in/' + encodeURIComponent(city) + '?format=j1', { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('天气服务返回 ' + res.status);
  return res.json();
}

/**
 * 查明天是否下雨，下雨就递伞。
 * @param {string} reason schedule|manual
 * @param {boolean} [force] true 时明天没雨也说一句（菜单「查明天天气」用，方便看到结果）
 */
async function checkRainTomorrow(reason, force) {
  if (rainRunning) { flog('rain', '跳过：上一次检查未结束'); return { ok: false, busy: true }; }
  rainRunning = true;
  const city = settings.city;
  try {
    const j = await fetchForecast(city);
    const fc = weatherLib.parseForecast(j, settings.rainChanceThreshold);
    // weather[0]=今天，weather[1]=明天
    const tomorrow = fc.days[1] || null;
    if (!tomorrow) throw new Error('预报里没有明天的数据');
    flog('rain', `查询（${reason}）城市=${city} 明天=${tomorrow.date} 有雨=${tomorrow.rain.rainy} ` +
      `最大降雨概率=${tomorrow.rain.maxChance}% 降水量=${tomorrow.rain.maxPrecip}mm 描述=${tomorrow.rain.descZh || tomorrow.rain.desc || '无'}`);
    if (tomorrow.rain.rainy) {
      doUmbrella(tomorrow);
      rainLastDate = tomorrow.date;
      return { ok: true, rainy: true, tomorrow };
    }
    if (force) {
      // 手动查询且明天没雨：只用气泡报明天的天气，不递伞、不放「明天有雨」的语音
      markInteract(primaryPet());
      const parts = [tomorrow.descZh || '不下雨'];
      if (Number.isFinite(tomorrow.minC) && Number.isFinite(tomorrow.maxC)) parts.push(`${tomorrow.minC}~${tomorrow.maxC}℃`);
      parts.push(`降雨概率${tomorrow.rain.maxChance}%`);
      say(`明天${city}：${parts.join('，')}`, 4500);
      flog('rain', '手动查询：明天无雨，只冒气泡说明，不播递伞动作和语音');
      return { ok: true, rainy: false, tomorrow };
    }
    return { ok: true, rainy: false, tomorrow };
  } catch (err) {
    flog('rain', '查询失败：' + (err && err.message || err));
    return { ok: false, error: err && err.message || String(err) };
  } finally {
    rainRunning = false;
  }
}

function doUmbrella(tomorrow) {
  const clip = GEO.clips.umbrella;
  const ms = clip ? Math.round((clip.frames / clip.fps) * 1000) : 1800;
  const holdMs = 3000;
  const desc = (tomorrow && tomorrow.rain && (tomorrow.rain.descZh || tomorrow.rain.desc)) || '雨';
  markInteract(primaryPet());
  flog('rain', `递伞：播 umbrella ${ms}ms（语音走心海实时合成），天气「${desc}」`);
  act(primaryPet(), { action: 'umbrella', loop: false, holdLast: true, ms: ms + holdMs });
  emoteRandom(primaryPet(), QQ_EMOTE_MAP.umbrella);
  say(pickP('UMBRELLA') + `（明天${desc}）`, ms + holdMs);
}

// ================= 记账 =================
// 账本文件在用户数据目录（data/ledger.json），不在程序目录，也不进开源仓库。
function ledgerFile() { return path.join(app.getPath('userData'), 'ledger.json'); }

// ================= 万物可记 =================
// 账本管钱，这里管"其它一切"：待办、备忘、灵感。带时间的到点由她冒泡提醒。
// 数据与账本同级（userData/notes.json），不进程序目录、不进开源仓库。
function notesFile() { return path.join(app.getPath('userData'), 'notes.json'); }

/** 记一条（自动从自然语言里挑时间） */
function addNote(raw, forceKind) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: '要记的内容是空的。' };
  if (!NOTES) return { ok: false, error: '记事还没就绪' };
  const it = NOTES.add({ parseFrom: text });
  if (!it) return { ok: false, error: '没听清要记什么，写具体一点就好。' };
  if (forceKind && it.kind !== forceKind) { it.kind = forceKind; NOTES._save(); }
  const p = primaryPet();
  if (p) markInteract(p);
  const when = it.due != null ? dueLabel(it.due) : '';
  const kindName = { todo: '待办', memo: '备忘', idea: '灵感' }[it.kind];
  const reply = it.kind === 'todo'
    ? (when ? `记下了，${when}提醒你：${it.text}` : `记下了：${it.text}（想让我几点提醒就补一句时间）`)
    : `记好了（${kindName}）：${it.text}`;
  flog('note', `记录成功：${kindName}「${it.text}」${when ? ' 提醒 ' + new Date(it.due).toLocaleString('zh-CN') : ''}`);
  say(T(reply), 4600);
  return { ok: true, item: it, kind: it.kind, due: it.due, when, comment: reply };
}

/** 每分钟查一次有没有到点的待办 */
function remindTick() {
  if (!NOTES || settings.remindPaused) return;
  const due = NOTES.dueNow();
  if (!due.length) return;
  const p = primaryPet();
  for (const it of due) {
    NOTES.markFired(it.id);
    const line = T(`该做这件事啦：${it.text}`);
    flog('note', `到点提醒：「${it.text}」原定 ${new Date(it.due).toLocaleString('zh-CN')}`);
    try {
      if (Notification.isSupported()) {
        new Notification({ title: '千问大小姐的提醒', body: it.text, silent: true }).show();
      }
    } catch {}
    if (p) {
      markInteract(p);
      const clip = GEO.clips && GEO.clips.task_done;
      if (clip && !block.active) {
        const ms = Math.round((clip.frames / clip.fps) * 1000);
        act(p, { action: 'task_done', loop: false, holdLast: false, ms: ms + 200 });
      } else if (isQq() && !block.active) {
        act(p, { action: 'happy', ms: 2000 });
      }
      emoteRandom(p, ['千千认可', '志在必得']);
      say(line, 12000);
    }
  }
}

function ensureLedgerWin() {
  if (ledgerWin && !ledgerWin.isDestroyed()) {
    ledgerWin.show(); ledgerWin.focus();
    winwatch.repaint(ledgerWin, '账本窗口复用重绘');
    return ledgerWin;
  }
  ledgerWin = new BrowserWindow({
    width: 520, height: 560, show: true, frame: true, title: '账本 · 千问大小姐桌宠',
    autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  ledgerWin.setMenu(null);
  winwatch.attach(ledgerWin, '账本', LOG_DIR);
  ledgerWin.loadFile(path.join(__dirname, 'ledger.html'), { query: { w: 'ledger' } });
  ledgerWin.on('closed', () => { ledgerWin = null; });
  return ledgerWin;
}

function ensureEntryWin() {
  if (entryWin && !entryWin.isDestroyed()) {
    entryWin.show(); entryWin.focus();
    winwatch.repaint(entryWin, '记一笔窗口复用重绘');
    return entryWin;
  }
  const area = screen.getPrimaryDisplay().workArea;
  entryWin = new BrowserWindow({
    width: 360, height: 268, show: false, frame: true, title: '记一笔 · 千问大小姐桌宠',
    resizable: false, autoHideMenuBar: true, backgroundColor: '#ffffff',
    x: area.x + area.width - 390, y: area.y + 90,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  entryWin.setMenu(null);
  winwatch.attach(entryWin, '记一笔', LOG_DIR);
  entryWin.loadFile(path.join(__dirname, 'entry.html'), { query: { w: 'entry' } });
  entryWin.webContents.on('did-finish-load', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.show(); });
  entryWin.on('closed', () => { entryWin = null; });
  return entryWin;
}

/**
 * 记一笔：解析自然语言 → 落库 → bookkeeping 动作 + bookkeeping.mp3 + 傲娇吐槽（含今日合计）。
 * @returns {{ok:boolean, entry?:object, comment?:string, error?:string}}
 */
function addExpense(text) {
  const parsed = persona.parseExpense(text);
  if (!parsed.ok) {
    const why = parsed.reason === 'no-amount' ? '没找到金额' : (parsed.reason === 'empty' ? '内容为空' : '金额不合法');
    flog('ledger', `解析失败（${why}）：${JSON.stringify(String(text).slice(0, 40))}`);
    say(pickP('LEDGER_PARSE'), 3600);
    return { ok: false, error: why + '。写成「奶茶 18」这样就行。' };
  }
  const entry = LEDGER.add({ item: parsed.item, category: parsed.category, amount: parsed.amount });
  const today = LEDGER.todayTotal();
  const comment = persona.ledgerComment({
    item: entry.item, amount: entry.amount, category: entry.category,
    totalToday: today, nick: nick(), bigThreshold: 200
  });
  const clip = GEO.clips.bookkeeping;
  const ms = clip ? Math.round((clip.frames / clip.fps) * 1000) : 0;
  const holdMs = 2600;
  flog('ledger', `记账成功：${entry.date} ${hhmmOf(entry.ts)} ${entry.item}（${entry.category}）${entry.amount}元 ` +
    `今日累计${today}元/${LEDGER.todayCount()}笔；播 bookkeeping ${ms}ms（语音走心海实时合成）`);
  markInteract(primaryPet());
  act(primaryPet(), { action: 'bookkeeping', loop: false, holdLast: true, ms: ms + holdMs });
  emoteRandom(primaryPet(), QQ_EMOTE_MAP.bookkeeping);
  say(comment, Math.max(4200, ms + holdMs + 1500));
  notifyLedgerChanged();
  return { ok: true, entry, comment, todayTotal: today };
}

function hhmmOf(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function notifyLedgerChanged() {
  if (ledgerWin && !ledgerWin.isDestroyed()) ledgerWin.webContents.send('ledger:changed', {});
}
function notifyNotesChanged() {
  if (panel && !panel.isDestroyed()) panel.webContents.send('note:changed', {});
}

// ================= 聊天 =================
const chatHistory = [];
function chatFile() { return path.join(app.getPath('userData'), 'chat-history.json'); }
function loadChat() { try { chatHistory.push(...JSON.parse(fs.readFileSync(chatFile(), 'utf8'))); } catch {} }
function saveChat() {
  // 原子写：先写临时文件再改名，避免写一半损坏聊天历史
  try {
    const f = chatFile(), tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(chatHistory.slice(-200)), 'utf8');
    fs.renameSync(tmp, f);
  } catch {}
}
// 辱骂检测：命中会扣好感并让她委屈，但绝不冷暴力——仍然温柔回应
const INSULT_RE = /笨蛋|蠢货|废物|滚开|垃圾东西|丑八怪|傻逼|煞笔|去死吧|讨厌你|恶心死了|闭嘴吧/;
async function chatSend(text) {
  const s = String(text || '');
  // 底线一：敏感话题温柔拒答，不调模型、不扣好感
  const b = boundaries.checkText(s);
  if (b.blocked) {
    flog('chat', `底线拒答 kind=${b.kind}（不扣好感）`);
    markInteract(primaryPet());
    emoteRandom(primaryPet(), ['千千生气', '怎么回事']);
    say(b.reply, 6000);
    return { ok: true, reply: b.reply, refused: true, kind: b.kind };
  }
  // 底线二：辱骂她 → 扣好感、演出委屈，但回复依旧温柔
  if (INSULT_RE.test(s)) hurt(primaryPet(), '辱骂', -3);
  const r = await chatMod.send({
    chat: settings.chat, history: chatHistory, text: s, nick: nick(),
    persona: chatMod.makePersona ? chatMod.makePersona(nick(), AFF ? AFF.get() : null) : undefined
  });
  if (r.ok) {
    saveChat();
    markInteract(primaryPet());
    // 人性的丰富举动：回复必带表情切换；贴纸卡按好感权重概率弹出
    if (isQq()) {
      const reply = String(r.reply || '');
      let cards = ['千千懂啦', '一脸智慧'], face = 'shy';
      if (/生气|哼|不理/.test(reply)) { cards = ['千千生气']; face = 'angry'; }
      else if (/害羞|脸红|唔/.test(reply)) { cards = ['害羞千千', '千千托腮萌笑']; face = 'shy'; }
      else if (/奶茶|喝/.test(reply)) { cards = ['请喝奶茶', '咕噜咕噜']; face = 'happy'; }
      else if (/抱|喜欢|爱你/.test(reply)) { cards = ['千千抱抱', '千千喜欢']; face = 'happy'; }
      else if (/哈|嘿|笑|开心/.test(reply)) { cards = ['千千一笑', '嘿嘿一笑', '哇库哇库']; face = 'happy'; }
      qqFace(primaryPet(), face, 3000);
      if (AFF && Math.random() < 0.3 + 0.55 * AFF.weight()) emoteRandom(primaryPet(), cards);
    }
  }
  return r;
}
async function chatStatus() {
  return {
    localUp: false,
    configured: settings.chat.configured,
    nick: nick(),
    activeModel: settings.chat.configured ? settings.chat.model : null
  };
}

// ================= 看屏解说 =================
// 截屏 → 交给用户自己配置的视觉模型 → 用气泡讲一句。
// 隐私边界：画面只在内存里转 PNG，不落盘；只会发往用户在「设置 → 聊天」里填写的地址。
let commentTimer = null;
let commentBusy = false;

async function describeScreen(trigger) {
  if (commentBusy) return { ok: false, code: 'busy', error: '本小姐正在看上一眼呢。' };
  if (!settings.chat.configured) {
    const msg = '还没配置千问 API：请在「设置 → 聊天」填写地址、Key 和支持看图的模型（如 qwen-vl-plus）。';
    flog('comment', trigger + ' 跳过：' + msg);
    say(T('要先看屏幕的话，得先在本小姐的设置里接上千问的聊天接口呢。'), 5000);
    return { ok: false, code: 'not-configured', error: msg };
  }
  commentBusy = true;
  try {
    const cap = await screenMod.captureScreen({ desktopCapturer, screen });
    if (!cap.ok) {
      flog('comment', trigger + ' 截屏失败 ' + (cap.reason || '') + ' ' + (cap.error || ''));
      say(T('咦，屏幕一下子看不到了……再试一次好不好？'), 4000);
      return { ok: false, code: cap.reason || 'capture-failed', error: cap.error || '截屏失败' };
    }
    // 底线：先分类画面主体。广告不算不良（忽略广告继续讲主体）；
    // 主体是色情/血腥 → 拒看，只回拒答句，不描述细节、不扣好感。
    let cls = 'normal';
    try {
      const c = await screenMod.sendVision({
        chat: settings.chat, dataUrl: cap.dataUrl, model: settings.comment.model,
        prompt: boundaries.CLASSIFY_PROMPT, maxTokens: 8
      });
      if (c.ok) cls = boundaries.parseClassify(c.reply);
    } catch (e) { flog('comment', '画面分类失败，按正常处理：' + (e && e.message)); }
    if (cls === 'porn' || cls === 'gore') {
      const line = boundaries.REFUSE_LINES[cls];
      flog('comment', trigger + ` 底线拒看 kind=${cls}（不扣好感）`);
      markInteract(primaryPet());
      emoteRandom(primaryPet(), ['千千生气', '怎么回事']);
      say(line, 6000);
      return { ok: false, code: 'refused', kind: cls, reply: line };
    }
    const r = await screenMod.sendVision({
      chat: settings.chat,
      dataUrl: cap.dataUrl,
      model: settings.comment.model,
      history: chatHistory.slice(-4),
      maxTokens: 120
    });
    if (r.ok) {
      flog('comment', trigger + ' 解说「' + r.reply + '」 画面' + cap.width + 'x' + cap.height + ' model=' + r.modelName);
      markInteract(primaryPet());
      say(T(r.reply), 6500);
    } else {
      flog('comment', trigger + ' 解说失败 ' + r.code + ' ' + r.error);
      say(T('看了，不过那边没给本小姐回话，等下再试试。'), 4000);
    }
    return r;
  } finally {
    commentBusy = false;
  }
}

/** 按设置重建定时器：关闭即清空，开启则按间隔定时看一眼 */
function scheduleComment() {
  if (commentTimer) { clearInterval(commentTimer); commentTimer = null; }
  if (!settings.comment.enabled) { flog('comment', '自动讲解已停用'); return; }
  const sec = Math.max(5, Math.min(3600, Number(settings.comment.interval) || 30));
  commentTimer = setInterval(() => {
    if (block.active || settings.hidden) return;   // 拦屏中或人已隐藏时不打扰
    describeScreen('timer');
  }, sec * 1000);
  flog('comment', '自动讲解已开启，每 ' + sec + ' 秒看一次屏幕');
}

// ================= 迷你任务引擎 =================
// 让大小姐用用户自己配置的 API 干简单活：写代码、改写降重、写文案、总结、看图分析。
// 边界：结果只写本机 data/tasks/；不外发账本等私人数据（除非用户自己粘进任务里）；
//       产出的是文本，绝不声称已经改动用户电脑上的文件。
const TASK_DIR = path.join(app.getPath('userData'), 'tasks');
const taskHistory = [];      // { id, kind, label, title, file, at, ok, seconds }
let taskBusy = false;

function taskDigest(reply) {
  const one = String(reply || '').replace(/[#*`>]/g, '').replace(/\s+/g, ' ').trim();
  return one.length > 96 ? one.slice(0, 96) + '…' : one;
}

async function runTaskJob(payload, from) {
  if (taskBusy) return { ok: false, code: 'busy', error: '本小姐手上正有一个任务在忙，稍等一下再派给我。' };
  if (!settings.chat.configured) {
    const msg = '还没配置千问 API：请在「设置 → 聊天」填写地址、Key 和模型名。';
    flog('task', (from || 'panel') + ' 拒绝：' + msg);
    return { ok: false, code: 'not-configured', error: msg };
  }
  const kind = taskLib.KINDS[payload && payload.kind] ? payload.kind : 'write';
  const instruction = String((payload && payload.instruction) || '').trim().slice(0, 8000);
  const contextText = String((payload && payload.contextText) || '').trim().slice(0, 24000);
  if (!instruction && !contextText) return { ok: false, code: 'empty-input', error: '任务内容不能为空。' };

  taskBusy = true;
  say(T('这活本小姐接了，稍等我一会儿。'), 4200);
  flog('task', (from || 'panel') + ' 开始 kind=' + kind + ' 指令' + instruction.length + '字 材料' + contextText.length + '字');
  const started = Date.now();
  try {
    let imageDataUrl = '';
    if (payload && payload.withScreen) {
      const cap = await screenMod.captureScreen({ desktopCapturer, screen });
      if (cap.ok) imageDataUrl = cap.dataUrl;
      else flog('task', '屏幕没抓到，跳过附图：' + (cap.reason || cap.error || ''));
    }
    const r = await taskLib.runTask({
      chat: settings.chat, kind, instruction, contextText, imageDataUrl,
      history: chatHistory.slice(-4),
      maxTokens: Number(payload && payload.maxTokens) || (kind === 'code' ? 3000 : 2000),
      timeoutMs: 180000
    });

    if (!r.ok) {
      flog('task', (from || 'panel') + ' 失败 ' + r.code + ' ' + r.error);
      say(T('这事本小姐没办成：{why}', { why: taskDigest(r.error) }), 6000);
      if (panel && !panel.isDestroyed()) panel.webContents.send('task:result', { ok: false, kind, error: r.error, code: r.code });
      return r;
    }

    // 落盘一份 Markdown，方便直接拿走用
    let file = '';
    try {
      fs.mkdirSync(TASK_DIR, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      file = path.join(TASK_DIR, stamp + '-' + kind + '.md');
      fs.writeFileSync(file, taskLib.toMarkdown({
        label: r.label, kind, modelName: r.modelName, seconds: r.seconds,
        withScreen: !!imageDataUrl, instruction, reply: r.reply
      }), 'utf8');
    } catch (e) {
      file = '';
      flog('task', '结果写文件失败：' + ((e && e.message) || e));
    }

    const item = {
      id: taskHistory.length + 1, kind, label: r.label,
      title: taskDigest(instruction || contextText) || r.label,
      file, at: new Date().toISOString(), ok: true, seconds: r.seconds,
      reply: r.reply, modelName: r.modelName
    };
    taskHistory.unshift(item);
    if (taskHistory.length > 30) taskHistory.pop();

    markInteract(primaryPet());
    const mins = Math.round((Date.now() - started) / 1000);
    say(T('办好了，用了 {n} 秒。完整结果我写到文件里了，去「任务」页就能看。', { n: mins }), 7000);
    flog('task', (from || 'panel') + ' 完成 kind=' + kind + ' 用时' + mins + 's 输出' + r.reply.length + '字 file=' + (file || '无'));
    if (panel && !panel.isDestroyed()) panel.webContents.send('task:result', item);
    return { ok: true, kind, label: r.label, reply: r.reply, file, seconds: r.seconds, modelName: r.modelName };
  } finally {
    taskBusy = false;
  }
}

// ================= 随机温柔闲聊 =================
// 默认关闭。开启后按平均间隔随机冒一句陪伴台词，只在她空闲、没拦屏、没隐藏时说。
let gentleTimer = null;
const gentleRecent = [];

function scheduleGentle() {
  if (gentleTimer) { clearInterval(gentleTimer); gentleTimer = null; }
  if (!settings.gentle.enabled) { flog('gentle', '随机闲聊已停用'); return; }
  const base = Math.max(5, Math.min(720, Number(settings.gentle.intervalMin) || 25)) * 60000;
  const next = Math.round(base * (0.6 + Math.random() * 0.8));   // ±40% 抖动，避免像闹钟
  flog('gentle', '随机闲聊已开启，下次约 ' + Math.round(next / 60000) + ' 分钟后');
  gentleTimer = setTimeout(() => {
    gentleTimer = null;
    const p = primaryPet();
    const now = Date.now();
    const free = !settings.gentle.idleOnly || (p && petIsFree(p, now) && !block.active);
    if (free && !commentBusy && !taskBusy) {
      // 时段问候（掌柜项目玩法融入）：早/午/晚先暖心一句，其余走随机闲聊
      const h = new Date().getHours();
      const greet = (h >= 5 && h < 11) ? ['早上好呀，今天也要元气满满哦。', '早~本小姐陪你开始新的一天啦。']
        : (h >= 12 && h < 14) ? ['中午啦，记得吃饭，别饿着肚子干活。', '午安~眯一会儿也好，本小姐替你看着屏幕。']
        : (h >= 22 || h < 5) ? ['夜深了，早点休息好不好？本小姐陪你收尾。', '这么晚还在忙……喝口热的，别熬太狠哦。'] : null;
      const line = (greet && Math.random() < 0.5) ? greet[Math.floor(Math.random() * greet.length)]
        : (COMPANION ? COMPANION.pickChatLine(gentleRecent, h) : persona.gentleChat(gentleRecent, h));
      gentleRecent.push(line);
      if (gentleRecent.length > 6) gentleRecent.shift();
      flog('gentle', '主动陪伴：' + line);
      say(T(line), 6000);
    } else {
      flog('gentle', '到点但她在忙/被挡着，这次不打扰');
    }
    scheduleGentle();   // 重新抖一次间隔
  }, next);
}

// ================= 物理主循环 =================
let perchIdx = 0;
const PERCH_MODES = [
  { action: 'perch_sit',  offsetRatio: 0.9, line: '这框边坐着挺舒服，本小姐陪你待一会儿~' },
  { action: 'perch_lie',  offsetRatio: 0.95, line: '让我躺在这儿歇会儿，顺便看看你今天在忙什么~' }
];
// 真实接触线（源像素 y）：坐=裙摆下缘实测388（中心列alpha剖面 y380=104→y400=33，小腿自然垂在窗口前）。
// 躺姿旧 offsetRatio 0.95 已被用户目检合格，保持旧路径不动，勿改。
const PERCH_CONTACT = { perch_sit: 388, perch_lie: 304 };
function perchSnapY(p, action, edgeY) {
  const c = GEO && GEO.clips && GEO.clips[action];
  const cy = PERCH_CONTACT[action];
  if (action === 'perch_sit' && c && cy && c.srcH > 0) {
    // 渲染层把锚点对齐到立足点：接触线窗内偏移=(foot.y-ay)+接触线源y*(内容高/源高)，再乘显示缩放
    const off = (GEO.foot.y - c.ay + cy * (c.h / c.srcH)) * (settings.scale || 0.55);
    return edgeY - off;
  }
  const m = PERCH_MODES.find(x => x.action === action);
  return edgeY - p.st.h * ((m && m.offsetRatio) || 0.72);
}
// 躺姿只循环安睡段：122帧里 f54–f121 连续闭眼（手渐抬至脸侧、极稳定），
// 前段睁闭眼交替是「躺着频繁切动画」的根因；区间内往返播掩盖接缝。
function perchActMsg(action) {
  const m = { action, loop: true };
  if (action === 'perch_lie') { m.loopRange = [54, 121]; m.pingpong = true; }
  return m;
}

function trySnapToWindowEdge(p) {
  const disp = screen.getPrimaryDisplay();
  const area = disp.workArea;
  const edge = winEdges.findSnapEdge({ x: p.st.x, y: p.st.y, w: p.st.w, h: p.st.h }, area, disp.scaleFactor);
  if (!edge) {
    flog('drag', `未吸附 #${p.id} pet=(${p.st.x},${p.st.y},${p.st.w}x${p.st.h}) sf=${disp.scaleFactor} wins=${winEdges.getVisibleWindows(disp.scaleFactor).length}`);
    return false;
  }
  const pick = PERCH_MODES[perchIdx % PERCH_MODES.length];
  perchIdx++;
  if (!GEO.clips[pick.action]) return false;
  const snapY = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, Math.round(perchSnapY(p, pick.action, edge.y)))));
  p.st.perched = true;
  p.st.perchAction = pick.action;
  p.st.perchWinId = edge.wid != null ? edge.wid : null;
  p.st.perchOffsetX = p.st.x - edge.x;
  p.st.perchOffsetRatio = pick.offsetRatio;
  p.st.vx = 0; p.st.vy = 0; p.st.grounded = true;
  p.st.y = snapY;
  placePet(p, p.st.x, p.st.y);
  flog('drag', `吸附到窗口上边框(${edge.owner || 'win'} wid=${edge.wid} y=${edge.y}) #${p.id} → ${pick.action} at (${p.st.x},${p.st.y})`);
  act(p, perchActMsg(pick.action));
  say(pickP(pick.action === 'perch_sit' ? 'PERCH_SIT' : 'PERCH_LIE'), 3800);
  return true;
}

function startPerchFollowLoop() {
  setInterval(() => {
    const perchedPets = pets.filter(p => p.st.perched && p.st.perchWinId != null && !p.st.dragging && !p.win.isDestroyed());
    if (!perchedPets.length) return;
    const disp = screen.getPrimaryDisplay();
    const wins = winEdges.getVisibleWindows(disp.scaleFactor);
    const byId = new Map();
    for (const w of wins) if (w.wid != null) byId.set(w.wid, w);
    const area = disp.workArea;
    for (const p of perchedPets) {
      const w = byId.get(p.st.perchWinId);
      if (!w) {
        // 窗口被关掉或最小化了：松开自然落回桌面
        p.st.perched = false;
        p.st.perchWinId = null;
        p.st.perchAction = null;
        backToIdle(p);
        continue;
      }
      const nx = clampInt(Math.max(area.x, Math.min(area.x + area.width - p.st.w, w.x + (p.st.perchOffsetX || 0))));
      const ny = clampInt(Math.max(area.y, Math.min(area.y + area.height - p.st.h, Math.round(perchSnapY(p, p.st.perchAction, w.y)))));
      if (nx !== p.st.x || ny !== p.st.y) {
        p.st.x = nx; p.st.y = ny;
        placePet(p, nx, ny);
      }
    }
  }, 80);
}

const drag = new DragTracker();
const THROW_MIN_SPEED = 450;   // px/s：低于这个速度松手只是放下，不算甩出
// 拖拽朝向死区（px）：水平累计位移超过这个值才改朝向并重发动画，
// 避免鼠标小幅抖动/纯纵向拖动导致每帧重发动画而闪烁。
const DRAG_TURN_PX = 26;
let moveLogCount = 0;

function applyDragEvent(ev) {
  const p = findPet(ev.id);
  if (!p || p.win.isDestroyed()) return;
  if (ev.type === 'begin') {
    // 拦截期间被拖开：顺势撤下拦截层放行，不硬拽回原位
    if (block.active) {
      flog('block', '拦截中被拖开，放行');
      releaseBlock('drag', { keepPos: true });
    }
    markInteract(p);
    p.st.dragging = true; p.st.perched = false; p.st.vx = 0; p.st.vy = 0; p.st.grounded = false;
    p.st.gentleRelease = false; p.st.gentleFall = false;
    p.runTarget = null;                       // 手动拖动打断小跑
    cancelActTimer(p);                        // 打断待触发的回待机
    p.lastAction = null;                      // 强制重新下发拖拽动画
    p.dragAnchorX = p.st.x;                   // 朝向判定的锚点
    p.dragT0 = Date.now(); p.dragDist = 0;    // 暴力拖甩判定用
    p.lastPressY = Number.isFinite(ev.oy) ? ev.oy : null;
    // 拖动专属「欸欸你要干什么」惊讶循环，与走路素材彻底分离（用户明令不共用）
    if (isQq()) act(p, { action: 'drag', loop: true, flip: p.lastFlip });
    ilog(`drag-begin id=${ev.id} source=${ev.source} dRend=${Math.round(ev.dR)} dOs=${Math.round(ev.dO)}`);
  } else if (ev.type === 'apply') {
    const nx = clampInt(ev.x), ny = clampInt(ev.y);
    p.st.dragging = true;
    if (Number.isFinite(p.dragDist)) p.dragDist += Math.abs(nx - p.st.x) + Math.abs(ny - p.st.y);
    p.st.x = nx; p.st.y = ny; p.st.vx = 0; p.st.vy = 0;
    placePet(p, nx, ny);                        // 立即同步落实，不等物理 tick
    // 朝向改为按「相对锚点的累计水平位移」判定，带 DRAG_TURN_PX 死区。
    // 旧实现用单帧位移 Math.sign(nx - prevX)：纵向拖动时 dx=0，符号在 ±0 之间来回跳，
    // 于是每个 move 事件（每秒上百次）都下发一次带新 flip 的 run_loop，
    // 渲染层 applyState 每次把 clip 清空重建、动画倒回起始帧 → 拖拽时人物明显闪烁抽动。
    const prevFlip = p.lastFlip;
    const ddx = nx - (Number.isFinite(p.dragAnchorX) ? p.dragAnchorX : nx);
    if (ddx > DRAG_TURN_PX) { p.lastFlip = false; p.dragAnchorX = nx; }
    else if (ddx < -DRAG_TURN_PX) { p.lastFlip = true; p.dragAnchorX = nx; }
    const dragAct = isQq() ? 'drag' : 'run_loop';
    if (p.lastAction !== dragAct || p.lastFlip !== prevFlip) {
      p.lastAction = dragAct;
      act(p, { action: dragAct, loop: true, flip: p.lastFlip });
    }
    if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) placeBubble();
  } else if (ev.type === 'end') {
    p.st.dragging = false;
    p.lastAction = null;                      // 拖拽动画结束，松手后的状态必须重新下发
    p.dragAnchorX = p.st.x;
    if (ev.dragged) {
      if (ev.x !== null && Number.isFinite(ev.x)) { p.st.x = clampInt(ev.x); p.st.y = clampInt(ev.y); placePet(p, p.st.x, p.st.y); }
      p.st.vx = ev.vx; p.st.vy = ev.vy;
      ilog(`up id=${ev.id} dragged=true dur=${ev.durMs}ms src=${ev.source} final=${p.st.x},${p.st.y} throw=${Math.round(ev.vx)},${Math.round(ev.vy)}`);
      if (Math.hypot(ev.vx, ev.vy) > THROW_MIN_SPEED) {
        p.st.perched = false;
        const speed = Math.hypot(ev.vx, ev.vy);
        // 暴力=松手瞬间极快甩出（>1400）或短促猛甩；普通快拖只算玩耍不扣分
        const violent = speed > 1400 || (Number(p.dragDist) > 1600 && Number(ev.durMs) < 700);
        flog('drag', `甩出 #${p.id}：v=(${Math.round(ev.vx)},${Math.round(ev.vy)})，等待下落回弹` + (violent ? '（判定暴力）' : ''));
        if (isQq() && violent) hurt(p, '暴力拖甩', -4);
        else say(pickP('THROW'), 3000);
      } else {
        // 调位置≠砸：慢速松手只是挪动她。千千皮肤给「软着陆」——
        // 抑制重力弹跳、按离地高度限速落地，绝不触发跌倒演出和扣分。
        if (isQq()) p.st.gentleRelease = true;   // 必须写在 st 上：物理循环读的是 st.gentleRelease（写在 p 上=半空轻放永远自由落体被判摔）
        if (!trySnapToWindowEdge(p)) {
          p.st.perched = false;
          if (!isQq()) backToIdle(p);   // 千千等落地事件温和回待机
        }
      }
    } else {
      ilog(`up id=${ev.id} dragged=false dur=${ev.durMs}ms click=${ev.click}`);
      if (ev.click) onPetClick(p);
    }
  } else if (ev.type === 'cancel') {
    const q = findPet(ev.id);
    if (q) { q.st.dragging = false; q.lastAction = null; }
    ilog(`drag-cancel id=${ev.id}`);
  }
}

/** 点她一下：拦截中=放行；否则随机一句大小姐口吻的话 */
function onPetClick(p) {
  if (block.active && p.id === block.petId) {
    flog('block', '点击放行');
    releaseBlock('click');
    return;
  }
  if (block.active) { flog('block', '点击了非拦截中的桌宠，放行'); releaseBlock('click'); return; }
  if (ackTaskAlert()) { markInteract(p); return; }
  markInteract(p);
  // 千千：点到上半身（头/肩区域）= 摸摸头，加好感；点下半身 = 普通互动
  if (isQq() && Number.isFinite(p.lastPressY) && p.lastPressY < p.st.h * 0.45) {
    flog('click', `点击 #${p.id} 头部区域 → 摸摸头`);
    patHead(p, 'click');
    return;
  }
  flog('click', `点击 #${p.id}，冒一句台词`);
  if (isQq()) {
    act(p, { action: 'happy' });
    if (AFF && Math.random() < 0.6 * AFF.weight()) emoteRandom(p, COMPANION ? COMPANION.emotePool() : ['千千一笑', '嘿嘿一笑', '千千托腮萌笑', '哇库哇库', '千千喜欢']);
  }
  say(pickP('CLICK'), 4000);
}

function startPhysicsLoop() {
  lastTick = Date.now();   // 首个 tick 的 dt 必须从启动时刻算起，否则会拿到一个巨大的 dt
  setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.05, (now - lastTick) / 1000);
    lastTick = now;
    const area = screen.getPrimaryDisplay().workArea;
    const physArea = { x: area.x, y: area.y, width: area.width, height: Math.max(200, area.height - 8) };

    // 注意：这里刻意「不」把 win.getBounds() 的尺寸读回 p.st。
    // 高 DPI（如 1.75）下 setPosition 会引入亚像素舍入，窗口实际高度可能比请求值大零点几像素；
    // 一旦读回来当权威尺寸，下一帧按它反算 y，就会形成「高度每帧增长、人被顶出屏幕」的正反馈。
    // 尺寸的唯一权威来源是 petSize()（= 几何基准 × 用户缩放），写入统一走 placePet。
    for (const p of pets) sanitizePet(p.st, p.st.w, p.st.h);

    // 小跑状态机：朝目标 x 匀速移动，到位后触发拦截动作
    for (const p of pets) {
      if (!p.runTarget || p.st.dragging) continue;
      const tgt = p.runTarget;
      const dx = tgt.x - p.st.x;
      const dy = tgt.y - p.st.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= RUN_ARRIVE_PX) {
        p.st.x = tgt.x; p.st.y = tgt.y;
        p.st.vx = 0; p.st.vy = 0;
        p.runTarget = null; p.runSpeed = 0;
        placePet(p, p.st.x, p.st.y);
        if (block.active && p.id === block.petId) arriveBlock();
        else if (tgt.wander) { p.lastAction = null; backToIdle(p); p.idleNext = Date.now() + (IDLE_FAST ? 5000 : 120000 + Math.random() * 180000); }
        continue;
      }
      const step = (p.runSpeed || RUN_SPEED) * dt;
      const k = dist <= step ? 1 : step / dist;
      const nx = p.st.x + dx * k, ny = p.st.y + dy * k;
      const moved = Math.round(nx) !== Math.round(p.st.x) || Math.round(ny) !== Math.round(p.st.y);
      p.st.x = clampInt(nx);
      p.st.y = clampInt(ny);
      p.st.vx = 0; p.st.vy = 0;
      p.st.grounded = true;
      if (moved) {
        // 方向变了才重发动作，避免每帧刷 IPC。
        // 变向滞回：目标就在身边时 dx 符号会逐拍抖动（±1px），直接翻转会让走路动画
        // 每拍重建（同毫秒双 clip 实锤）。水平差超过 12px 才允许变向。
        const flip = (Math.abs(dx) > 12 || p.lastFlip === undefined) ? dx < 0 : p.lastFlip;
        const actName = (isQq() || isQwenpet()) ? 'walk' : 'run_loop';
        if (p.lastFlip !== flip || p.lastAction !== actName) {
          p.lastFlip = flip; p.lastAction = actName;
          sendToPet(p, 'pet:action', { action: actName, loop: true, flip });
        }
        // 散步途中低概率自己绊倒（演出跌倒+爬起，不扣好感）
        // 互动/演出中绝不绊倒：摸头喂奶茶时插播跌倒+困惑=用户看到的「抽搐」
        if (tgt.wander && p.wanderTripAt && now >= p.wanderTripAt && p.busyUntil <= now && now - (p.lastInteract || 0) > 3000) {
          p.wanderTripAt = 0;
          p.runTarget = null; p.runSpeed = 0; p.lastAction = null;
          tripFall(p, '散步绊倒');
          p.idleNext = Date.now() + 12000;
        }
      }
    }

    // 拖拽 tick 兜底：渲染层坐标过期时用 OS 光标
    const cursor = screen.getCursorScreenPoint();
    for (const ev of drag.tick({ osx: cursor.x, osy: cursor.y, t: now })) applyDragEvent(ev);

    // 层级守护：不依赖鼠标事件，周期性重新声明置顶并抬到档首。
    // 菜单弹出期间必须让路，否则原生右键菜单会被桌宠盖住。
    if (!menuOpen && now >= liftNext) { liftNext = now + LIFT_MS; liftPets(); }

    // 边沿检测：鼠标从外面移进她所在区域 → 立刻抬层，不等下一个周期。
    // 关键：她被压在下面时渲染层收不到任何鼠标事件，只有主进程轮询系统光标
    // 能察觉「用户正朝她伸手」。提前这一拍，下一次按下就能直接拖起来。
    if (!menuOpen && settings.pin !== false && !settings.hidden) {
      const inside = pets.some(q => !q.win.isDestroyed() &&
        cursor.x >= q.st.x && cursor.x < q.st.x + q.st.w &&
        cursor.y >= q.st.y && cursor.y < q.st.y + q.st.h);
      if (inside && !cursorWasInside) { liftNext = now + LIFT_MS; liftPets('鼠标进入', true); }
      cursorWasInside = inside;
    }

    // 拦截中的宠物不参与物理（她要保持「大」字姿势站定）
    const physPets = pets.filter(p => !(block.active && p.id === block.petId && !p.st.dragging)).map(p => p.st);
    // 软着陆：调位置松手后不积累重力，下落速度按离地高度封顶（最高520），
    // 保证落地冲击永远低于「摔一下」阈值；暴力甩出/抛掷不带这个标记。
    for (const st of physPets) {
      if (st.gentleRelease && !st.dragging && !st.perched && !st.gentleFall) {
        st.gentleFall = true;   // 物理步内限速慢落、落地不反弹
        // gentleRelease 一次性消费：物理落地时会清 gentleFall，若这里每拍重新置位，
        // 贴地后会每拍发假 gentle 落地事件、反复打断刚恢复的待机动画。
        st.gentleRelease = false;
      }
    }
    const events = physics.stepWorld(physPets, physArea, dt);

    for (const p of pets) {
      if (p.win.isDestroyed()) continue;
      const nx = clampInt(p.st.x), ny = clampInt(p.st.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
      const w = clampInt(p.st.w), h = clampInt(p.st.h);
      const b = p.win.getBounds();
      // fractional DPI（如 1.75）下对透明窗口反复 setPosition 会让窗口尺寸逐帧累积膨胀
      // （实测 486→787，人物被越顶越大、最终移出屏幕）。改用 setBounds 同时钉住权威宽高，
      // 位置或尺寸一旦漂移超过 1px 立即纠正回 st 里的权威值（st.w/h 为创建时真实 DPI 尺寸）。
      if (b.x !== nx || b.y !== ny || Math.abs(b.width - w) > 1 || Math.abs(b.height - h) > 1) {
        p.win.setBounds({ x: nx, y: ny, width: w, height: h });
      }
    }
    if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) placeBubble();

    for (const ev of events) {
      if (ev.type === 'wall-bounce') {
        const p = findPet(ev.id);
        if (p && !block.active) {
          // 落地/撞墙后回待机；抛掷时给一句抱怨
          // 正在播记账/送奶茶等动作时不打断（落地判定可能因轻微沉降误触发）
          if (ev.side === 'bottom') {
            if (p.busyUntil > Date.now()) flog('drag', `#${ev.id} 落地，但正在播动作，不打断`);
            else if (p.runTarget) flog('drag', `#${ev.id} 落地，但正在走向目标，不打断`);
            else if (isQq() && Number(ev.impact) <= 160 && !ev.gentle) { /* 站立微沉降：物理已贴地归零，不回待机不播报（防假落地风暴打断动画） */ }
            else if (isQq() && (ev.gentle || Number(ev.impact) <= 560)) { flog('drag', `#${ev.id} 轻放落地 impact=${ev.impact}${ev.gentle ? '(软着陆)' : ''}，回待机`); backToIdle(p); }
            else if (isQq() && Number(ev.impact) > 1200) { flog('drag', `#${ev.id} 重摔落地 impact=${ev.impact}`); tripFall(p, '重摔落地 impact=' + ev.impact); }
            else if (isQq()) { act(p, { action: 'fall' }); emoteRandom(p, ['怎么这样', '怎么回事']); flog('drag', `#${ev.id} 摔了一下 impact=${ev.impact}`); }
            else { flog('drag', `#${ev.id} 落地回弹结束，回待机`); backToIdle(p); }
          }
          else if (isQq()) { act(p, { action: 'stumble', ms: 900 }); emoteRandom(p, ['怎么回事']); }
          else act(p, { action: 'umbrella', loop: false, holdLast: false, ms: 700 });
        }
      } else if (ev.type === 'pet-collision' && ev.strength > 160) {
        if (!block.active) {
          if (now - lastCollideSay > 2500) { lastCollideSay = now; say(pickP('COLLIDE'), 3000); }
        }
      }
    }
  }, 16);
}

// ================= IPC =================
function registerIpc() {
  ipcMain.on('pet:press', (e, msg) => {
    closePetMenu();   // 点桌宠（不抢焦点，blur 不触发）也要让菜单消失
    const p = findPet(msg.id);
    if (!p || p.win.isDestroyed()) return;
    // 按下即抢一次层：万一她刚被别的置顶窗口压住，这次点击之后就能稳定拖起来
    liftNext = Date.now() + LIFT_MS; liftPets('按下', true);
    const cur = screen.getCursorScreenPoint();
    const b = p.win.getBounds();
    p.lastPressY = Number(msg.oy);   // 千千摸头判定：按下的窗口内纵坐标
    drag.press({ id: msg.id, ox: msg.ox, oy: msg.oy, rsx: msg.sx, rsy: msg.sy, osx: cur.x, osy: cur.y, t: Date.now(), wx: b.x, wy: b.y });
    ilog(`press id=${msg.id} client=${msg.ox},${msg.oy} rendScreen=${msg.sx},${msg.sy} osCursor=${cur.x},${cur.y} win=${b.x},${b.y}`);
  });
  ipcMain.on('pet:move', (e, msg) => {
    if (!drag.active || drag.id !== msg.id) return;
    for (const ev of drag.move({ id: msg.id, rsx: msg.sx, rsy: msg.sy, t: Date.now() })) applyDragEvent(ev);
    if ((moveLogCount++ % 20) === 0) { const cur = screen.getCursorScreenPoint(); ilog(`move#${moveLogCount} id=${msg.id} rendScreen=${msg.sx},${msg.sy} osCursor=${cur.x},${cur.y}`); }
  });
  ipcMain.on('pet:up', (e, msg) => {
    if (!drag.active || drag.id !== msg.id) {
      const p = findPet(msg.id);
      if (p && p.st.dragging) { p.st.dragging = false; ilog(`up(orphan) id=${msg.id} dragging cleared`); }
      return;
    }
    for (const ev of drag.up({ id: msg.id, rsx: msg.sx, rsy: msg.sy, t: Date.now() })) applyDragEvent(ev);
  });
  ipcMain.on('pet:throw', (e, msg) => {
    const p = findPet(msg.id);
    if (!p || block.active) return;
    p.st.vy = -(600 + Math.random() * 500);
    p.st.vx = (Math.random() - 0.5) * 500;
    p.st.grounded = false;
    p.runTarget = null;
    flog('drag', `#${p.id} 向上弹跳`);
    if (isQq()) hurt(p, '向上抛摔', -3);
    else say(pickP('THROW'), 3000);
  });
  // 右键 → 在光标处弹出大小姐菜单
  ipcMain.on('pet:clipstart', (e, msg) => { const p = msg && findPet(msg.id); if (p) onClipStart(p, msg.action); });
  ipcMain.on('pet:menu', (e, msg) => {
    const p = findPet(msg.id);
    if (!p) return;
    showPetMenu(p, msg.sx, msg.sy);
  });
  // 自绘菜单窗：就绪重发 / 项点击 / 展开后高度自适应
  ipcMain.on('petmenu:ready', () => {
    if (menuPayload && menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) menuWin.webContents.send('menu:show', menuPayload);
  });
  ipcMain.on('petmenu:act', (e, m) => {
    const fn = menuActions.get(String(m && m.id));
    closePetMenu();          // 先关菜单恢复层级守护，再执行动作（动作里可能要置顶/开新窗）
    if (fn) {
      try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(err => flog('menu', '菜单动作失败：' + (err && err.message))); }
      catch (err) { flog('menu', '菜单动作失败：' + (err && err.message)); }
    }
  });
  ipcMain.on('petmenu:resize', (e, m) => placeMenu(Number(m && m.h)));

  ipcMain.on('pet:wheel', (e, msg) => wheelResize(Number(msg && msg.dy)));
  // 悬停摸头：鼠标停在头上触发风吹式摸头（渲染层已带 8 秒冷却）
  ipcMain.on('pet:hoverhead', (e, msg) => {
    const p = findPet(msg && msg.id);
    const now = Date.now();
    // 悬停摸头用独立轻判定：不套 20 秒互动静默期（刚摸过再悬停也该有反应），
    // 只排除拖拽/走路/坐躺/演出中/拦截这些真正忙碌的状态
    if (!p || p.win.isDestroyed() || settings.hidden) return;
    if (p.st.dragging || p.runTarget || p.st.perched || !p.st.grounded) return;
    if (p.busyUntil > now || (block.active && p.id === block.petId)) return;
    flog('pat', `#${p.id} 悬停摸头触发`);
    patHead(p, 'hover');
  });
  // 渲染层帧率自检上报（每 2 秒一条）：卡顿治理的实测依据
  ipcMain.on('pet:fps', (e, msg) => {
    flog('fps', `#${msg && msg.id} ${Number(msg && msg.fps) || 0}`);
  });
  // 文件拖到大小姐身上 → 询问确认（不弹任何选择窗口）
  ipcMain.handle('pet:drop', (e, msg) => {
    const paths = (msg && msg.paths) || [];
    flog('trash', `拖放文件 ${paths.length} 个`);
    return askTrashConfirm(findPet(msg && msg.id), paths, 'drop');
  });
  ipcMain.on('bubble:answer', (e, m) => { hideBubble(); answerTrash(!!(m && m.yes)); });
  ipcMain.on('bubble:ready', () => { if (bubblePending) { const f = bubblePending; bubblePending = null; f(); } });
  ipcMain.on('bubble:size', (e, m) => {
    const w = Math.max(60, Math.min(360, Number(m.w) || 240));
    const h = Math.max(36, Math.min(200, Number(m.h) || 60));
    if (w === 0 || h === 0) { hideBubble(); return; }
    bubbleSize = { w, h };
    if (bubbleWin && !bubbleWin.isDestroyed()) {
      bubbleWin.setResizable(true);
      bubbleWin.setSize(w, h);
      bubbleWin.setResizable(false);
      placeBubble();
    }
  });

  ipcMain.on('entry:ready', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.focus(); });
  ipcMain.on('entry:cancel', () => { if (entryWin && !entryWin.isDestroyed()) entryWin.close(); });
  ipcMain.handle('entry:submit', (e, msg) => addExpense(String((msg && msg.text) || '')));

  ipcMain.on('overlay:ready', () => flog('block', '拦截层页面就绪'));
  ipcMain.on('overlay:esc', () => releaseBlock('esc'));
  ipcMain.on('overlay:nudge', () => onOverlayNudge());

  ipcMain.handle('ledger:list', () => ({ ok: true, entries: LEDGER.list() }));
  ipcMain.handle('ledger:remove', (e, msg) => {
    const id = String((msg && msg.id) || '');
    const ok = LEDGER.remove(id);
    flog('ledger', `删除一笔 id=${id} 结果=${ok ? '成功' : '未找到'}`);
    if (ok) notifyLedgerChanged();
    return ok ? { ok: true } : { ok: false, error: '没找到这一笔，可能已被删除。' };
  });
  ipcMain.handle('ledger:summary', () => ({
    ok: true,
    today: LEDGER.todayTotal(),
    month: LEDGER.monthTotal(),
    todayCount: LEDGER.todayCount(),
    todayStr: new Date().toLocaleDateString('zh-CN'),
    file: ledgerFile()
  }));
  ipcMain.handle('ledger:add', (e, msg) => addExpense(String((msg && msg.text) || '')));

  // ---- 万物可记 ----
  ipcMain.handle('note:add', (e, msg) => {
    const raw = String((msg && msg.text) || '');
    const kind = (msg && msg.kind) || 'auto';
    const r = addNote(raw, kind === 'auto' ? null : kind);
    if (r.ok) notifyNotesChanged();
    return r;
  });
  ipcMain.handle('note:list', () => ({
    ok: true,
    items: NOTES ? NOTES.list().map(x => Object.assign({}, x, {
      dueText: x.due != null ? dueLabel(x.due) : '',
      dueFull: x.due != null ? new Date(x.due).toLocaleString('zh-CN') : ''
    })) : [],
    paused: !!settings.remindPaused,
    file: notesFile()
  }));
  ipcMain.handle('note:done', (e, msg) => {
    const it = NOTES && NOTES.setDone(String((msg && msg.id) || ''), msg && msg.done !== false);
    flog('note', it ? `标记完成：「${it.text}」` : '标记完成失败：未找到该条');
    if (it) notifyNotesChanged();
    return it ? { ok: true } : { ok: false, error: '没找到这一条。' };
  });
  ipcMain.handle('note:remove', (e, msg) => {
    const id = String((msg && msg.id) || '');
    const ok = !!(NOTES && NOTES.remove(id));
    flog('note', `删除记录 id=${id} 结果=${ok ? '成功' : '未找到'}`);
    if (ok) notifyNotesChanged();
    return ok ? { ok: true } : { ok: false, error: '没找到这一条。' };
  });

  ipcMain.handle('feat:milktea', () => { const ok = doMilktea('manual'); return { ok }; });
  ipcMain.handle('feat:task', (e, msg) => { onTaskNotify({ type: msg && msg.type === 'help' ? 'help' : 'done', from: '', text: '' }); return { ok: true }; });
  ipcMain.handle('feat:umbrella', async () => checkRainTomorrow('manual', true));
  ipcMain.handle('feat:block', () => ({ ok: startBlock('manual') }));
  ipcMain.handle('feat:release', () => ({ ok: releaseBlock('manual') }));
  ipcMain.handle('block:test', () => ({ ok: startBlock('manual') }));
  ipcMain.handle('block:release', () => ({ ok: releaseBlock('manual') }));
  ipcMain.handle('ui:settings', () => { openPanel(); return { ok: true }; });
  ipcMain.handle('ui:ledger', () => { ensureLedgerWin(); return { ok: true }; });
  ipcMain.handle('ui:entry', () => { ensureEntryWin(); return { ok: true }; });

  ipcMain.handle('app:get', () => ({
    settings: {
      nick: settings.nick, volume: settings.volume, petCount: pets.length, scale: settings.scale,
      personality: persona.getPersonality(),
      city: settings.city, milkteaMinutes: settings.milkteaMinutes, offWorkTime: settings.offWorkTime,
      blockReal: settings.blockReal, blockTimeoutMin: settings.blockTimeoutMin,
      rainEnabled: settings.rainEnabled, rainTime: settings.rainTime,
      commentEnabled: settings.comment.enabled, commentInterval: settings.comment.interval, commentModel: settings.comment.model,
      gentleEnabled: settings.gentle.enabled, gentleIntervalMin: settings.gentle.intervalMin, gentleIdleOnly: settings.gentle.idleOnly,
      companionEnabled: settings.companion.enabled, companionMorning: settings.companion.morning,
      companionWaterMin: settings.companion.waterMin, companionCoquetMin: settings.companion.coquetMin,
      mood: COMPANION ? COMPANION.getMood() : 0,
      taskBusy,
      chatConfigured: settings.chat.configured, chatBaseUrl: settings.chat.baseUrl, chatModel: settings.chat.model,
      hasApiKey: !!settings.chat.apiKey,     // 只告诉界面「有没有填」，绝不回传 Key 本身（Key 存本机加密文件）
      autostart: settings.autostart !== false,
      hidden: settings.hidden,
      pin: settings.pin !== false,
      remindPaused: !!settings.remindPaused,
      voiceEnabled: !!(settings.voice && settings.voice.enabled),
      voiceChoice: ((settings.voice || {}).voice && (settings.voice || {}).model) ? String(settings.voice.voice) : 'auto',
      voiceInfo: VOICE ? VOICE.status() : { hasKey: false, hasRef: false },
      notesCount: NOTES ? NOTES.items.filter(x => x.kind === 'todo' && !x.done).length : 0
    },
    pets: pets.map(p => ({ id: p.id, x: Math.round(p.st.x), y: Math.round(p.st.y) })),
    block: { active: block.active },
    ledger: { file: ledgerFile(), count: LEDGER.list().length },
    geometry: { base: GEO.base, foot: GEO.foot, charHeight: GEO.charHeight },
    display: (() => { const d = screen.getPrimaryDisplay(); return { bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor }; })()
  }));
  ipcMain.handle('app:reset-positions', () => { resetPositions(); return { ok: true }; });
  // 一键智能整理：先出方案（只读），用户在面板确认后才执行移动；绝不删除、绝不覆盖
  ipcMain.handle('organize:plan', async (e, arg) => {
    // 仅测试模式（DAISJ_E2E=1）允许直达指定目录；正常路径必须经用户亲手选文件夹
    // 直达根可经参数或环境变量 DAISJ_E2E_ORG_ROOT 指定（端到端脚本用后者，免打桩）
    const direct = process.env.DAISJ_E2E === '1'
      ? String((arg && arg.root) || process.env.DAISJ_E2E_ORG_ROOT || '') : '';
    let root = direct;
    if (!root) {
      const r = await dialog.showOpenDialog(panel || undefined, { title: '选一个要整理的文件夹', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
      root = r.filePaths[0];
    }
    try {
      const p = organizer.plan(root);
      flog('organize', '整理方案：' + p.root + ' 待整理 ' + p.count + ' 个，跳过 ' + p.skipped.length + ' 个');
      return { ok: true, plan: p };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });
  ipcMain.handle('organize:apply', (e, p) => {
    try {
      const r = organizer.apply(p);
      flog('organize', '整理完成：移动 ' + r.moved + ' 个，同名跳过 ' + r.skipped + ' 个，失败 ' + r.failed.length + ' 个');
      if (r.moved) say(persona.pick([persona.TASK_DONE_LINE]));
      else if (r.failed.length) say(persona.pick([persona.TASK_HELP_LINE]));
      return r;
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });
  ipcMain.handle('app:set', (e, patch) => {
    const p = patch || {};
    if (p.nick !== undefined) {
      const v = String(p.nick).trim().slice(0, 12);
      settings.nick = v;
      flog('settings', '称呼改为「' + settings.nick + '」，所有台词随之变化');
    }
    if (p.personality !== undefined) {
      settings.personality = persona.setPersonality(p.personality);
      flog('settings', '性格切换为 ' + settings.personality);
    }
    if (p.volume !== undefined) {
      settings.volume = Math.max(0, Math.min(100, p.volume | 0));
      broadcast('pet:volume', settings.volume);
    }
    if (p.scale !== undefined) {
      const v = store.clampScale(p.scale, null);
      if (v !== null && v !== settings.scale) { settings.scale = v; applyScale(); }
    }
    if (p.petCount !== undefined) { setPetCount(p.petCount); logEnv(); }
    if (p.skin !== undefined) {
      // 换肤功能已移除：只保留千问大小姐一个形象，任何请求都锁回 qianqian
      if (settings.skin !== 'qianqian') { settings.skin = 'qianqian'; applySkin(); }
      flog('settings', '换形象功能已移除，仅保留千问大小姐');
    }
    if (p.city !== undefined && String(p.city).trim()) settings.city = String(p.city).trim();
    if (p.milkteaMinutes !== undefined) {
      settings.milkteaMinutes = Math.max(1, Math.min(1440, Number(p.milkteaMinutes) || 60));
      scheduleMilktea();
      flog('settings', `送奶茶间隔改为 ${settings.milkteaMinutes} 分钟，已重新计时`);
    }
    if (p.offWorkTime !== undefined) {
      settings.offWorkTime = store.sanitizeTime(p.offWorkTime, settings.offWorkTime);
      offWorkLastFireDate = '';      // 改了时间允许当天重新触发
      flog('settings', '下班时间改为 ' + settings.offWorkTime);
    }
    if (p.blockReal !== undefined) {
      settings.blockReal = !!p.blockReal;
      // 正在拦截时立即生效
      applyOverlayIgnore();
      flog('settings', '真的挡住 = ' + (settings.blockReal ? '开' : '关'));
    }
    if (p.pin !== undefined) {
      settings.pin = !!p.pin;
      liftNext = 0;
      if (settings.pin) liftPets('开关：总在最前');
      flog('settings', '总在最前 = ' + (settings.pin ? '开' : '关'));
    }
    if (p.remindPaused !== undefined) {
      settings.remindPaused = !!p.remindPaused;
      flog('settings', '记事安静模式 = ' + (settings.remindPaused ? '开（到点不冒泡）' : '关'));
    }
    if (p.autostart !== undefined) {
      settings.autostart = !!p.autostart;
      applyAutostart();
    }
    if (p.voice !== undefined) {
      const v = p.voice || {};
      settings.voice = Object.assign({}, settings.voice);
      if (v.enabled !== undefined) settings.voice.enabled = !!v.enabled;
      if (v.apiKey !== undefined) settings.voice.apiKey = String(v.apiKey).trim();
      if (v.voice !== undefined) settings.voice.voice = String(v.voice).trim();
      if (v.model !== undefined) settings.voice.model = String(v.model).trim();
      if (v.voice !== undefined || v.model !== undefined) saveSettings();
      flog('settings', '实时语音 = ' + (settings.voice.enabled ? '开' : '关') + '，音色 = ' + (settings.voice.voice || '自动'));
    }
    if (p.blockTimeoutMin !== undefined) {
      settings.blockTimeoutMin = Math.max(1, Math.min(180, Number(p.blockTimeoutMin) || 10));
    }
    if (p.rainEnabled !== undefined) settings.rainEnabled = !!p.rainEnabled;
    if (p.rainTime !== undefined) settings.rainTime = store.sanitizeTime(p.rainTime, settings.rainTime);
    if (p.comment !== undefined) {
      const c = p.comment || {};
      if (c.enabled !== undefined) settings.comment.enabled = !!c.enabled;
      if (c.interval !== undefined) settings.comment.interval = Math.max(5, Math.min(3600, Number(c.interval) || settings.comment.interval));
      if (c.model !== undefined) settings.comment.model = String(c.model).trim();
      saveSettings();
      scheduleComment();
      flog('settings', '看屏解说设置更新：' + (settings.comment.enabled ? '开，每 ' + settings.comment.interval + ' 秒' : '关'));
    }
    if (p.hidden !== undefined) {
      settings.hidden = !!p.hidden;
      for (const q of pets) { if (!q.win.isDestroyed()) settings.hidden ? q.win.hide() : q.win.show(); }
      if (settings.hidden) hideBubble();
      else { liftNext = 0; liftPets('重新显示后置顶', true); }
    }
    if (p.gentle !== undefined) {
      const g = p.gentle || {};
      if (g.enabled !== undefined) settings.gentle.enabled = !!g.enabled;
      if (g.intervalMin !== undefined) settings.gentle.intervalMin = Math.max(5, Math.min(720, Number(g.intervalMin) || settings.gentle.intervalMin));
      if (g.idleOnly !== undefined) settings.gentle.idleOnly = !!g.idleOnly;
      saveSettings();
      scheduleGentle();
      flog('settings', '随机闲聊设置更新：' + (settings.gentle.enabled ? '开，平均 ' + settings.gentle.intervalMin + ' 分钟' : '关'));
    }
    if (p.companion !== undefined) {
      const c = p.companion || {};
      if (c.enabled !== undefined) settings.companion.enabled = !!c.enabled;
      if (c.morning !== undefined) settings.companion.morning = !!c.morning;
      if (c.waterMin !== undefined) settings.companion.waterMin = Math.max(30, Math.min(240, Number(c.waterMin) || settings.companion.waterMin));
      if (c.coquetMin !== undefined) settings.companion.coquetMin = Math.max(15, Math.min(240, Number(c.coquetMin) || settings.companion.coquetMin));
      saveSettings();
      flog('settings', '陪伴编排更新：' + (settings.companion.enabled ? '开' : '关') + ' 早安=' + settings.companion.morning + ' 喝水=' + settings.companion.waterMin + '分 撒娇=' + settings.companion.coquetMin + '分');
    }
    if (!p.live) saveSettings();
    refreshTray();
    return { ok: true };
  });

  ipcMain.handle('weather:get', async (e, msg) => {
    const city = (msg && msg.city) || settings.city;
    try {
      const j = await fetchForecast(city);
      return { ok: true, data: weatherLib.parseWttr(j, city, new Date().toISOString()), source: 'wttr.in' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('weather:tomorrow', async (e, msg) => {
    const city = (msg && msg.city) || settings.city;
    try {
      const j = await fetchForecast(city);
      const fc = weatherLib.parseForecast(j, settings.rainChanceThreshold);
      return { ok: true, city, days: fc.days, source: 'wttr.in' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('chat:send', (e, msg) => chatSend(String((msg && msg.text) || '')));
  ipcMain.handle('chat:history', () => chatHistory.slice(-50));
  ipcMain.handle('chat:status', () => chatStatus());
  ipcMain.handle('screen:describe', () => describeScreen('panel'));

  // ---- 迷你任务 ----
  ipcMain.handle('task:run', (e, payload) => runTaskJob(payload, 'panel'));
  ipcMain.handle('task:kinds', () => ({ ok: true, kinds: Object.keys(taskLib.KINDS) }));
  ipcMain.handle('task:list', () => ({ ok: true, items: taskHistory.map(x => ({
    id: x.id, kind: x.kind, label: x.label, title: x.title, at: x.at, ok: x.ok,
    seconds: x.seconds, file: x.file || ''
  })) }));
  ipcMain.handle('task:open', async (e, msg) => {
    const id = Number(msg && msg.id);
    const item = taskHistory.find(x => x.id === id) || taskHistory[0];
    if (!item || !item.file || !fs.existsSync(item.file)) return { ok: false, error: '还没有可打开的结果文件。' };
    try { await shell.openPath(item.file); return { ok: true, file: item.file }; }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });

  // ---- 随机温柔闲聊：手动来一句（不受开关限制，用户主动要的就说）----
  ipcMain.handle('gentle:say', () => {
    const p = primaryPet();
    const now = Date.now();
    if (block.active || settings.hidden) return { ok: false, error: '现在不方便插话' };
    if (p && settings.gentle.idleOnly && !petIsFree(p, now)) return { ok: false, error: '她正在忙' };
    const line = COMPANION ? COMPANION.pickChatLine(gentleRecent, new Date().getHours()) : persona.gentleChat(gentleRecent, new Date().getHours());
    gentleRecent.push(line);
    if (gentleRecent.length > 6) gentleRecent.shift();
    flog('gentle', '手动陪伴：' + line);
    say(T(line), 6000);
    return { ok: true, line };
  });

  // ---- 实时语音：状态 / 复刻心海音色 / 试听一句 ----
  ipcMain.handle('voice:status', () => ({ ok: true, ...(VOICE ? VOICE.status() : { hasKey: false }), enabled: !!(settings && settings.voice && settings.voice.enabled) }));
  ipcMain.handle('voice:enroll', async () => {
    if (!VOICE) return { ok: false, error: '语音模块未就绪' };
    flog('voice', '用户点击复刻心海音色');
    return VOICE.enrollXinhai();
  });
  ipcMain.handle('voice:preview', async (e, msg) => {
    if (!VOICE) return { ok: false, error: '语音模块未就绪' };
    const text = String((msg && msg.text) || '别担心，本小姐陪着你呢。').slice(0, 120);
    const t0 = Date.now();
    const r = await VOICE.synthesize(text);
    r.ms = Date.now() - t0;
    if (r.ok) sendSpeak(r);
    return r;
  });

  // ---- 画面发白自救：强制重绘指定窗口（pet / settings / ledger / entry / bubble）----
  ipcMain.handle('win:rescue', (e, msg) => {
    const kind = String((msg && msg.kind) || '');
    const map = { settings: panel, ledger: ledgerWin, entry: entryWin, bubble: bubbleWin };
    if (kind === 'pet') {
      let n = 0;
      for (const q of pets) {
        if (q.win.isDestroyed()) continue;
        if (settings.hidden) q.win.show();
        winwatch.repaint(q.win, '桌宠窗口手动重绘 #' + q.id);
        n++;
      }
      return { ok: n > 0, repainted: n };
    }
    const win = map[kind] || (e && e.sender && e.sender.getBrowserWindow && e.sender.getBrowserWindow());
    if (!win || win.isDestroyed()) return { ok: false, error: '窗口还没打开' };
    if (!win.isVisible()) win.show();
    const done = winwatch.repaint(win, kind + ' 窗口手动重绘');
    return { ok: done, logged: !!done };
  });
  ipcMain.handle('chat:configure', (e, patch) => {    const p = patch || {};
    // API Key 由用户自己填；留空表示「不改」，避免界面没回填就把已有 Key 抹掉
    if (p.baseUrl !== undefined) settings.chat.baseUrl = String(p.baseUrl).trim();
    if (p.model !== undefined) settings.chat.model = String(p.model).trim();
    if (p.apiKey !== undefined && String(p.apiKey).trim()) settings.chat.apiKey = String(p.apiKey).trim();
    if (p.clearKey) settings.chat.apiKey = '';
    settings.chat.configured = !!(settings.chat.baseUrl && settings.chat.apiKey && settings.chat.model);
    saveSettings();
    flog('chat', 'API 配置已保存（configured=' + settings.chat.configured + '，Key 不回显、不外发）');
    return { ok: true, configured: settings.chat.configured };
  });
}

// ================= 右键菜单 =================
const SIZE_OPTIONS = [
  { v: 0.3, label: '特小' }, { v: 0.4, label: '小' }, { v: 0.5, label: '中（默认）' },
  { v: 0.6, label: '稍大' }, { v: 0.75, label: '大' }, { v: 1, label: '特大' }, { v: 1.25, label: '超大' }
];
/** 鼠标停在她身上滚滚轮：每格 ±5%，在 20%~150% 之间自由缩放，停手 0.8 秒后保存 */
let wheelSaveTimer = null;
function wheelResize(deltaY) {
  if (!Number.isFinite(deltaY) || deltaY === 0) return;
  const step = deltaY < 0 ? 0.05 : -0.05;
  const v = store.clampScale(Math.min(store.SCALE_MAX, Math.max(store.SCALE_MIN, (settings.scale || 0.5) + step)), null);
  if (v === null || v === settings.scale) return;
  settings.scale = v;
  applyScale();
  clearTimeout(wheelSaveTimer);
  wheelSaveTimer = setTimeout(() => { saveSettings(); flog('settings', '滚轮调整大小为 ' + Math.round(v * 100) + '%'); }, 800);
}
// ================= 自绘右键菜单 =================
// 原生 Menu.popup 在 focusable:false 的置顶桌宠窗上不可靠（项点不动、位置漂移，实测多轮）。
// 改为自绘透明小窗：光标右侧优先、放不下丢左侧；失焦自动关；点桌宠本体也关（她不抢焦点，blur 不会触发）。
let menuWin = null;
let menuActions = new Map();
let menuPayload = null;
let menuAnchor = null;
let menuCloseTimer = null;
const MENU_W = 280;
function ensureMenuWin() {
  if (menuWin && !menuWin.isDestroyed()) return menuWin;
  menuWin = new BrowserWindow({
    width: MENU_W, height: 420, show: false,
    frame: false, transparent: true, resizable: false, movable: false,
    skipTaskbar: true, focusable: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  menuWin.setAlwaysOnTop(true, 'screen-saver');   // 高于桌宠本档，菜单不会被她压住
  menuWin.loadFile(path.join(__dirname, 'menu.html'), { query: { w: 'menu' } });
  menuWin.on('blur', () => closePetMenu());       // 点菜单之外任何抢焦点的地方 → 自动消失
  menuWin.on('closed', () => { menuWin = null; });
  return menuWin;
}
function closePetMenu() {
  clearTimeout(menuCloseTimer); menuCloseTimer = null;
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) menuWin.hide();
  if (menuOpen) { menuOpen = false; liftNext = 0; flog('menu', '菜单关闭，恢复层级守护'); }
}
function menuEstH(items) {
  let h = 12;
  for (const it of items) h += it.sep ? 9 : 30;
  return h;
}
function placeMenu(h) {
  if (!menuAnchor || !menuWin || menuWin.isDestroyed()) return;
  const wa = menuAnchor.wa;
  const height = Math.max(60, Math.min(Math.round(h) || 60, wa.height - 8));
  let y = Math.min(menuAnchor.sy, wa.y + wa.height - height);
  y = Math.max(wa.y, y);
  menuWin.setBounds({ x: menuAnchor.x, y, width: MENU_W, height });
}
function showPetMenu(p, sx, sy) {
  const items = [];
  const acts = new Map();
  const add = (id, label, fn, children) => { items.push(children ? { id, label, children } : { id, label }); if (fn) acts.set(id, fn); };
  const sep = () => items.push({ sep: true });
  if (block.active) {
    add('release', '放行（结束下班拦截）', () => { flog('menu', '菜单放行'); releaseBlock('menu'); });
    sep();
  }
  add('pat', '摸摸头', () => { flog('menu', '摸摸头'); patHead(p, 'menu'); });
  add('tea', '喂奶茶', () => { flog('menu', '喂奶茶'); feedTea(p, 'menu'); });
  add('aff', '好感度：' + (AFF ? AFF.get().value + '/100（' + AFF.get().level + '）' : '未知'), () => { const a = AFF ? AFF.get() : null; say(a ? T(`现在的好感度是 ${a.value}/100（${a.level}）。对本小姐好一点，它会慢慢涨哦。`) : T('好感度还没就绪呢。'), 5000); });
  add('trash', '丢垃圾：把文件拖到我身上（只进回收站）', () => { flog('menu', '丢垃圾引导'); trashHint('menu'); });
  sep();
  add('entry', '记一笔…', () => { flog('menu', '记一笔'); ensureEntryWin(); });
  add('ledger', '查看账本', () => { flog('menu', '查看账本'); ensureLedgerWin(); });
  add('chat', '和大小姐聊天…', () => openPanel('chat'));
  add('screen', '看一眼屏幕', async () => { flog('menu', '菜单：看一眼屏幕'); await describeScreen('menu'); });
  add('comment', settings.comment.enabled ? '关闭自动解说' : '开启自动解说', () => { settings.comment.enabled = !settings.comment.enabled; scheduleComment(); saveSettings(); flog('settings', '自动解说（菜单）：' + (settings.comment.enabled ? '开' : '关')); });
  add('weather', '查明天天气', async () => { flog('menu', '查明天天气'); const r = await checkRainTomorrow('menu', true); if (!r.ok) say(T('天气查不到呢……' + (r.error || '未知错误')), 4000); });
  sep();
  const sizeChildren = SIZE_OPTIONS.map(o => {
    const id = 'size:' + o.v;
    acts.set(id, () => { settings.scale = o.v; applyScale(); saveSettings(); flog('settings', '大小改为 ' + o.label); });
    return { id, label: o.label + '  ' + Math.round(o.v * 100) + '%' + (o.v === settings.scale ? ' ✓' : '') };
  });
  acts.set('size:free', () => openPanel('settings'));
  sizeChildren.push({ id: 'size:free', label: '自由调节…（设置里拖滑块，或在她身上滚滚轮）' });
  add('size', '大小（当前 ' + Math.round((settings.scale || 0.5) * 100) + '%）', null, sizeChildren);
  const countChildren = [1, 2, 3, 4, 5, 6].map(n => {
    const id = 'count:' + n;
    acts.set(id, () => { setPetCount(n); logEnv(); });
    return { id, label: n + ' 只' + (n === pets.length ? ' ✓' : '') };
  });
  add('count', '数量：' + pets.length + ' 只', null, countChildren);
  add('reset', '重置位置', () => resetPositions());
  add('hum', '哼歌陪听（悠闲哼歌）', () => { humAlong(); });
  add('pin', '总在最前' + (settings.pin !== false ? ' ✓（被窗口压住会自动浮回）' : ''), () => {
    settings.pin = settings.pin === false;
    liftNext = 0;
    if (settings.pin) liftPets('菜单开启置顶', true);
    saveSettings(); refreshTray();
    flog('settings', '总在最前（菜单）：' + (settings.pin ? '开' : '关'));
  });
  add('hide', settings.hidden ? '显示桌宠' : '隐藏桌宠', () => {
    settings.hidden = !settings.hidden;
    for (const q of pets) { if (!q.win.isDestroyed()) settings.hidden ? q.win.hide() : q.win.show(); }
    if (settings.hidden) hideBubble();
    else { liftNext = 0; liftPets('菜单显示后置顶', true); }
    saveSettings(); refreshTray();
  });
  add('settings', '设置…', () => openPanel('settings'));
  sep();
  add('quit', '退出千问大小姐桌宠', () => app.quit());
  acts.set('__close', () => {});   // 菜单里按 Esc
  menuActions = acts;
  menuPayload = { items };
  // 定位：光标右侧优先；右边放不下整体丢左侧；y 钳制在工作区内
  const cx = Number.isFinite(sx) ? Math.round(sx) : 0;
  const cy = Number.isFinite(sy) ? Math.round(sy) : 0;
  const wa = screen.getDisplayNearestPoint({ x: cx, y: cy }).workArea;
  let x = cx + 4;
  if (x + MENU_W > wa.x + wa.width) x = cx - MENU_W - 4;
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - MENU_W));
  menuAnchor = { x, sy: cy, wa };
  const win = ensureMenuWin();
  placeMenu(menuEstH(items));
  const send = () => { if (!win.isDestroyed()) win.webContents.send('menu:show', menuPayload); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
  win.show(); win.focus(); win.moveTop();
  menuOpen = true;
  clearTimeout(menuCloseTimer);
  menuCloseTimer = setTimeout(closePetMenu, 120000);   // 兜底：万一 blur 丢失也不让层级守护永久停摆
  liftPets();               // 先确保她在本档最前，菜单才不会被别的置顶窗口挡住
}

// ================= 托盘 =================
function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  try { tray.setImage(trayIcon()); } catch (_) {}
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: settings.hidden ? '显示桌宠' : '隐藏桌宠', click: () => { settings.hidden = !settings.hidden; for (const p of pets) { if (!p.win.isDestroyed()) settings.hidden ? p.win.hide() : p.win.show(); } if (settings.hidden) hideBubble(); else liftPets('托盘显示后置顶', true); saveSettings(); refreshTray(); } },
    { label: '总在最前' + (settings.pin !== false ? ' ✓' : ''), click: () => { settings.pin = settings.pin === false; liftNext = 0; if (settings.pin) liftPets('托盘开启置顶', true); saveSettings(); refreshTray(); } },
    { label: '设置…', click: () => openPanel('settings') },
    { label: '查看账本', click: () => ensureLedgerWin() },
    { label: '看一眼屏幕', click: () => describeScreen('tray') },
    { label: settings.comment.enabled ? '关闭自动解说' : '开启自动解说', click: () => { settings.comment.enabled = !settings.comment.enabled; scheduleComment(); saveSettings(); refreshTray(); } },
    { label: '记一笔…', click: () => ensureEntryWin() },
    { type: 'separator' },
    { label: '现在送奶茶', click: () => doMilktea('tray') },
    ...(isQq() ? [
      { label: '摸摸头', click: () => patHead(primaryPet(), 'tray') },
      { label: '喂奶茶（加好感）', click: () => feedTea(primaryPet(), 'tray') },
      { label: '丢垃圾：把文件拖到我身上（只进回收站）', click: () => trashHint('tray') }
    ] : []),
    { label: block.active ? '放行（结束拦截）' : '现在下班拦截', click: () => { block.active ? releaseBlock('tray') : startBlock('tray'); } },
    { label: '查明天天气（有雨递伞）', click: () => checkRainTomorrow('tray', true) },
    { type: 'separator' },
    { label: '重置桌宠位置', click: () => resetPositions() },
    { label: '大小姐数量：' + pets.length, enabled: false },
    { type: 'separator' },
    { label: '退出千问大小姐桌宠', click: () => app.quit() }
  ]));
}

function trayIcon() {
  // 托盘图标由 tools/make-icon.cjs 从角色素材等比生成（tray.png），保证不变形
  const p1 = path.join(ASSETS, 'tray.png');
  const p2 = path.join(__dirname, 'build', 'icon.png');
  const pq = path.join(QQ_ASSETS, 'tray.png');
  for (const f of (isQq() ? [pq, p1, p2] : [p1, p2])) {
    if (fs.existsSync(f)) {
      const im = nativeImage.createFromPath(f);
      if (!im.isEmpty()) return im.resize({ width: 32, height: 32 });
    }
  }
  return nativeImage.createEmpty();
}

function buildTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('千问大小姐桌宠');
  refreshTray();
  tray.on('double-click', () => openPanel('settings'));
}

// ================= 设置窗口 =================
function openPanel(tab) {
  if (panel && !panel.isDestroyed()) {
    panel.show(); panel.focus();
    winwatch.repaint(panel, '设置窗口复用重绘');
    if (tab) panel.webContents.send('panel:tab', tab);
    return;
  }
  panel = new BrowserWindow({
    width: 520, height: 700, show: true, frame: true, title: '千问大小姐桌宠 · 设置',
    autoHideMenuBar: true, backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, backgroundThrottling: false }
  });
  panel.setMenu(null);
  // 桌宠是 screen-saver 档置顶：设置窗口获焦时抬一次，避免开出来被盖在她身后（右键设置「没反应」的根因）
  panel.on('focus', () => { try { if (panel && !panel.isDestroyed()) panel.moveTop(); } catch (_) {} });
  winwatch.attach(panel, '设置', LOG_DIR);
  panel.loadFile(path.join(__dirname, 'panel.html'), { query: Object.assign({ w: 'settings' }, tab ? { tab } : {}) });
  panel.on('closed', () => { panel = null; });
}

// ================= 启动 =================
// 端到端测试代理：仅当 DAISJ_E2E=1 时加载，生产（安装版/便携版）不启用。
function maybeStartTestAgent() {
  if (process.env.DAISJ_E2E !== '1') return;
  try {
    const { startTestAgent } = require('./tools/e2e-agent.cjs');
    startTestAgent({
      app, screen, logDir: LOG_DIR,
      api: { state: testState, acts: testActs() }
    });
    flog('e2e', '测试代理已启用（DAISJ_E2E=1）');
  } catch (e) {
    flog('e2e', '测试代理启用失败：' + (e && e.message || e));
  }
}

/** 汇总真实运行状态，供端到端测试断言（不编造，全部取自活动窗口/账本/拦截状态） */
function testState() {
  const d = screen.getPrimaryDisplay();
  return {
    version: app.getVersion(),
    userData: app.getPath('userData'),
    display: { workArea: d.workArea, scaleFactor: d.scaleFactor },
    settings: {
      nick: settings.nick, volume: settings.volume, scale: settings.scale,
      petCount: settings.petCount, city: settings.city, milkteaMinutes: settings.milkteaMinutes,
      offWorkTime: settings.offWorkTime, blockReal: settings.blockReal, blockTimeoutMin: settings.blockTimeoutMin,
      rainEnabled: settings.rainEnabled, rainTime: settings.rainTime, chatConfigured: settings.chat.configured,
      commentEnabled: settings.comment.enabled, commentInterval: settings.comment.interval, commentModel: settings.comment.model
    },
    geometry: { base: GEO.base, foot: GEO.foot, charHeight: GEO.charHeight,
      images: Object.keys(GEO.images), clips: Object.keys(GEO.clips) },
    pets: pets.map(p => ({
      id: p.id, destroyed: p.win.isDestroyed(),
      bounds: p.win.isDestroyed() ? null : p.win.getBounds(),
      st: { x: Math.round(p.st.x), y: Math.round(p.st.y), vx: Math.round(p.st.vx), vy: Math.round(p.st.vy), dragging: p.st.dragging, grounded: p.st.grounded },
      runTarget: p.runTarget,
      // 页面加载/可见性探针（主进程侧事实，渲染层卡死时也能读）
      wc: p.win.isDestroyed() ? null : {
        loading: p.win.webContents.isLoading(),
        url: String(p.win.webContents.getURL() || '').slice(-40),
        visible: p.win.isVisible(),
        crashed: p.win.webContents.isCrashed()
      }
    })),
    bubble: {
      exists: !!(bubbleWin && !bubbleWin.isDestroyed()),
      visible: !!(bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()),
      bounds: (bubbleWin && !bubbleWin.isDestroyed()) ? bubbleWin.getBounds() : null,
      last: lastBubble
    },
    overlay: {
      exists: !!(overlayWin && !overlayWin.isDestroyed()),
      visible: !!(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()),
      ignoreMouse: overlayIgnoreMouse && !!(overlayWin && !overlayWin.isDestroyed()),
      bounds: (overlayWin && !overlayWin.isDestroyed()) ? overlayWin.getBounds() : null
    },
    block: { active: block.active, petId: block.petId, savedPos: block.savedPos, releasing: block.releasing },
    windows: {
      panel: !!(panel && !panel.isDestroyed()),
      ledger: !!(ledgerWin && !ledgerWin.isDestroyed()),
      entry: !!(entryWin && !entryWin.isDestroyed())
    },
    ledger: { file: ledgerFile(), count: LEDGER.list().length, today: LEDGER.todayTotal(), month: LEDGER.monthTotal() },
    tray: !!(tray && !tray.isDestroyed())
  };
}

/** 测试通道专用：页面级操作限时等待，渲染层卡死时返回错误而不是无限挂起 */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(label + ' 超时（页面可能未加载或无响应）')), ms);
    Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

/** 端到端测试可调用的动作集（全部复用与右键菜单/定时器相同的真实函数） */
function testActs() {
  return {
    // 直接触发各功能（与右键菜单同源）
    milktea: () => doMilktea('e2e'),
    // 通用动作触发：与状态机同源，供上屏帧率实测逐类验收（仅 DAISJ_E2E=1 时可达）
    act: (a) => { const p = primaryPet(); if (!p) return { ok: false }; act(p, a || {}); return { ok: true, action: (a || {}).action }; },
    // 摸头：与右键菜单/点击头部同源（from=click 播加长往返摸头），仅 DAISJ_E2E=1 时可达
    pat: (from) => patHead(primaryPet(), String(from || 'e2e')),
    // 上屏实测前把桌宠抢回档首（与鼠标进入同源），仅 DAISJ_E2E=1 时可达
    lift: () => { liftPets('e2e', true); return { ok: true }; },
    // 诊断探针：强制重载桌宠页 / 页内取值（判断渲染层是否存活），仅 DAISJ_E2E=1 时可达
    reloadPet: () => { const p = primaryPet(); if (!p) return { ok: false }; p.win.webContents.reload(); return { ok: true }; },
    evalPet: async (code) => {
      const p = primaryPet(); if (!p) return { ok: false };
      try {
        const v = await Promise.race([
          p.win.webContents.executeJavaScript(String(code || '1'), true),
          new Promise(res => setTimeout(() => res('__TIMEOUT_3S__'), 3000))
        ]);
        return { ok: true, value: v };
      } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
    },
    block: () => startBlock('e2e'),
    release: (reason) => releaseBlock(String(reason || 'e2e')),
    umbrella: async () => checkRainTomorrow('e2e', true),
    addExpense: (text) => addExpense(String(text || '')),
    ledgerList: () => LEDGER.list(),
    ledgerClear: () => { LEDGER.entries = []; LEDGER._save(); return { ok: true, count: 0 }; },
    setPetCount: (n) => { setPetCount(Number(n) || 1); return pets.length; },
    setNick: (v) => { settings.nick = String(v || '').slice(0, 12); saveSettings(); return settings.nick; },
    setBlockReal: (v) => {
      settings.blockReal = !!v;
      applyOverlayIgnore();
      saveSettings(); return settings.blockReal;
    },
    resetPositions: () => { resetPositions(); return { ok: true }; },
    // 聊天：配置走与设置窗口同一个 handler 逻辑（Key 只落在 userData，不回显）
    configureChat: (patch) => {
      const p = patch || {};
      if (p.baseUrl !== undefined) settings.chat.baseUrl = String(p.baseUrl).trim();
      if (p.model !== undefined) settings.chat.model = String(p.model).trim();
      if (p.apiKey !== undefined && String(p.apiKey).trim()) settings.chat.apiKey = String(p.apiKey).trim();
      if (p.clearKey) settings.chat.apiKey = '';
      settings.chat.configured = !!(settings.chat.baseUrl && settings.chat.apiKey && settings.chat.model);
      saveSettings();
      // 返回值刻意不含 apiKey，避免密钥经测试通道外泄
      return { ok: true, configured: settings.chat.configured, baseUrl: settings.chat.baseUrl, model: settings.chat.model };
    },
    chatSend: async (text) => chatSend(String(text || '')),
    chatStatus: async () => chatStatus(),
    chatHistory: () => chatHistory.slice(-10),
    // 验证「按 Esc 解除」的全局快捷键保险是否真的注册上了
    escRegistered: () => { try { return globalShortcut.isRegistered('Escape'); } catch { return false; } },
    // 打开各窗口
    openPanel: (tab) => { openPanel(tab); return { ok: true }; },
    openLedger: () => { ensureLedgerWin(); return { ok: true }; },
    openEntry: () => { ensureEntryWin(); return { ok: true }; },
    // 向指定窗口注入真实输入事件（用于验证拖动/点击/Esc）
    inject: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const win = p.win;
      const seq = a.seq || [];
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (const ev of seq) {
        if (ev.t === 'sleep') { await sleep(ev.ms || 16); continue; }
        if (ev.t === 'move') {
          // sendInputEvent 用窗口内坐标；鼠标移动前先确保窗口能收到
          win.webContents.sendInputEvent({ type: 'mouseMove', x: ev.x, y: ev.y, button: 'left', modifiers: ev.mod || [] });
          continue;
        }
        if (ev.t === 'down') { win.webContents.sendInputEvent({ type: 'mouseDown', x: ev.x, y: ev.y, button: 'left', clickCount: 1 }); continue; }
        if (ev.t === 'up') { win.webContents.sendInputEvent({ type: 'mouseUp', x: ev.x, y: ev.y, button: 'left', clickCount: 1 }); continue; }
        if (ev.t === 'key') { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ev.key }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ev.key }); continue; }
      }
      await sleep(30);
      return { ok: true, applied: seq.length, bounds: win.getBounds() };
    },
    // 直接驱动主进程 DragTracker 模拟拖动/甩出。
    // 为什么不用 sendInputEvent：合成的 mouseMove 事件 screenX/screenY 恒为 0，
    // DragTracker 会判定位移=0 把拖拽当成点击（实测 input.log: rendScreen=0,0 dragged=false），
    // 无法覆盖拖动/抛掷路径。这里用「真实屏幕坐标」喂 press/move/up，走的正是 IPC 收到
    // pet:press/move/up 后的同一套 drag.press/move/up + applyDragEvent 代码路径。
    dragSim: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
      const b0 = p.win.getBounds();
      // 抓取点：窗口内 (ox,oy) → 对应屏幕坐标 = 窗口左上 + 抓取偏移
      const ox = Number.isFinite(a.ox) ? a.ox : Math.round(p.st.w / 2);
      const oy = Number.isFinite(a.oy) ? a.oy : Math.round(p.st.h / 2);
      const startScreenX = b0.x + ox, startScreenY = b0.y + oy;
      // press：采样起点用窗口位置与事件坐标（与 IPC handler 一致）
      drag.press({ id: p.id, ox, oy, rsx: startScreenX, rsy: startScreenY, osx: startScreenX, osy: startScreenY, t: Date.now(), wx: b0.x, wy: b0.y });
      // move 序列：a.dx/dy 为相对抓取点的总位移，a.steps 为步数，a.stepMs 为每步间隔
      const steps = Math.max(1, a.steps || 6);
      const dx = a.dx || 0, dy = a.dy || 0;
      for (let i = 1; i <= steps; i++) {
        const sx = startScreenX + Math.round(dx * i / steps);
        const sy = startScreenY + Math.round(dy * i / steps);
        for (const ev of drag.move({ id: p.id, rsx: sx, rsy: sy, t: Date.now() })) applyDragEvent(ev);
        await sleepMs(a.stepMs === undefined ? 25 : a.stepMs);
      }
      // up：携带最后渲染坐标
      const endSX = startScreenX + dx, endSY = startScreenY + dy;
      let endEv = null;
      for (const ev of drag.up({ id: p.id, rsx: endSX, rsy: endSY, t: Date.now() })) { applyDragEvent(ev); if (ev.type === 'end') endEv = ev; }
      await sleepMs(30);
      return {
        ok: true,
        dragged: endEv ? endEv.dragged : null,
        click: endEv ? endEv.click : null,
        throwV: endEv ? { vx: Math.round(endEv.vx), vy: Math.round(endEv.vy) } : null,
        durMs: endEv ? endEv.durMs : null,
        bounds: p.win.getBounds(),
        st: { x: Math.round(p.st.x), y: Math.round(p.st.y), vx: Math.round(p.st.vx), vy: Math.round(p.st.vy) }
      };
    },
    // 向覆盖层注入 Esc（验证「拦截层自身按键」路径）
    overlayEsc: () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      return { ok: true };
    },
    // 读取渲染层自检数据（真实像素统计）
    rendererStats: async (arg) => {
      const a = arg || {};
      const p = findPet(a.petId || (primaryPet() && primaryPet().id));
      if (!p || p.win.isDestroyed()) return { ok: false, error: 'no pet' };
      const out = await withTimeout(p.win.webContents.executeJavaScript('window.__daisjStats ? window.__daisjStats() : {ready:false,error:"no stats fn"}', true), 8000, 'rendererStats');
      return out;
    },
    // 截取窗口真实像素为 PNG（base64），供视觉核验
    screenshot: async (arg) => {
      const a = arg || {};
      const wins = { overlay: overlayWin, bubble: bubbleWin, panel, ledger: ledgerWin, entry: entryWin };
      const target = a.target && wins[a.target] !== undefined
        ? wins[a.target]
        : (findPet(a.petId || (primaryPet() && primaryPet().id)) || {}).win;
      if (!target || target.isDestroyed()) return { ok: false, error: 'no window ' + (a.target || 'pet') };
      const img = await withTimeout(target.webContents.capturePage(), 10000, 'screenshot');
      return { ok: true, png: img.toPNG().toString('base64'), size: img.getSize() };
    },
    // 读日志文件尾部（验证功能确实走到预期分支）
    logTail: (arg) => {
      const a = arg || {};
      const file = path.join(LOG_DIR, String(a.file || 'features.log'));
      try {
        const txt = fs.readFileSync(file, 'utf8');
        const lines = txt.split('\n').filter(Boolean);
        return lines.slice(-(Number(a.n) || 20));
      } catch (e) { return { error: e.message }; }
    },
    // 在指定窗口内执行只读 JS 表达式，返回其值（账本/记一笔/设置窗口的 DOM 核验）
    evalWindow: async (arg) => {
      const a = arg || {};
      const win = ({ ledger: ledgerWin, entry: entryWin, panel, overlay: overlayWin, bubble: bubbleWin })[a.win];
      if (!win || win.isDestroyed()) return { error: 'no window ' + a.win };
      try {
        const value = await withTimeout(win.webContents.executeJavaScript(String(a.code), true), 8000, 'evalWindow');
        return { value };
      } catch (e) { return { error: e && e.message }; }
    },
    // 在指定窗口内触发一次真实 click（走 DOM .click()，与用户点击删除按钮同源）
    clickInWindow: async (arg) => {
      const a = arg || {};
      const win = ({ ledger: ledgerWin, entry: entryWin, panel, overlay: overlayWin, bubble: bubbleWin })[a.win];
      if (!win || win.isDestroyed()) return { error: 'no window ' + a.win };
      try {
        const value = await withTimeout(win.webContents.executeJavaScript(
          `(function(){var el=document.querySelector(${JSON.stringify(String(a.selector))});if(!el)return 'no-el';el.click();return 'clicked';})()`, true), 8000, 'clickInWindow');
        return { value };
      } catch (e) { return { error: e && e.message }; }
    }
  };
}

if (!app.requestSingleInstanceLock()) { app.quit(); } else {
  app.on('second-instance', () => openPanel('settings'));
  app.whenReady().then(() => {
    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    settings = store.load(settingsFile, { appRoot: APP_ROOT });
    // Key 水合：settings.json 不再存明文 Key，统一从本机加密存储读取；
    // 旧版留在设置里的明文 Key 在这里一次性迁移进加密文件并抹掉。
    DATA_DIR = app.getPath('userData');
    SECRETS = createSecrets(safeStorage, m => flog('secrets', m));
    try {
      const sec = SECRETS.load(DATA_DIR);
      const hadPlain = !!(settings.chat.apiKey || settings.voice.apiKey);
      if (settings.chat.apiKey && !sec.chatKey) sec.chatKey = settings.chat.apiKey;
      if (settings.voice.apiKey && !sec.voiceKey) sec.voiceKey = settings.voice.apiKey;
      settings.chat.apiKey = sec.chatKey;
      settings.voice.apiKey = sec.voiceKey;
      settings.chat.configured = !!(settings.chat.baseUrl && settings.chat.apiKey && settings.chat.model);
      SECRETS.save(DATA_DIR, sec);
      if (hadPlain) { saveSettings(); flog('secrets', '旧明文 Key 已迁入本机加密存储，settings.json 不再含 Key'); }
      else if (sec.chatKey || sec.voiceKey) flog('secrets', 'Key 已从本机加密存储加载（不回显、不外发）');
    } catch (e) { flog('secrets', 'Key 存储初始化失败：' + (e && e.message)); }
    if (settings.skin !== 'qianqian') { settings.skin = 'qianqian'; saveSettings(); }   // 仅保留千问大小姐一个形象，旧皮肤配置自动纠正
    applyAutostart();
    watchSettingsFile();
    AFF = createAffection(path.join(app.getPath('userData'), 'affection.json'), m => flog('affection', m));
    loadGeometry();
    LEDGER = new Ledger(ledgerFile());
    NOTES = new Notes(notesFile());
    VOICE = createVoice({ dataDir: app.getPath('userData'), getSettings: () => settings, log: m => flog('voice', m) });
    COMPANION = createCompanion({
      dataDir: app.getPath('userData'), getSettings: () => settings, log: m => flog('companion', m),
      persona, boundaries, chatMod,
      env: () => {
        const p = primaryPet();
        if (!p || p.win.isDestroyed()) return null;
        const now = Date.now();
        return {
          free: petIsFree(p, now), hidden: !!settings.hidden, blockActive: !!block.active,
          commentBusy: !!commentBusy, taskBusy: !!taskBusy,
          affection: AFF ? AFF.get() : null, hour: new Date().getHours(),
          lastInteract: p.lastInteract || 0,
          say: (t, ms) => say(t, ms), emote: n => emote(p, n), T
        };
      }
    });
    COMPANION.start();
    flog('boot', `启动 v${app.getVersion()} userData=${app.getPath('userData')} 账本=${ledgerFile()}（已有 ${LEDGER.list().length} 笔）记事=${notesFile()}（${NOTES.items.length} 条）`);
    loadChat();
    registerIpc();
    buildTray();
    ensureBubble();
    setPetCount(settings.petCount || 1);
    startPhysicsLoop();
    startPerchFollowLoop();
    startClock();
    scheduleMilktea();
    setInterval(idleTick, 1000);
    if (settings.notifyEnabled) startNotifyServer({ port: settings.notifyPort, onNotify: onTaskNotify, log: m => flog('task', m) });
    refreshTemp(); setInterval(refreshTemp, 2 * 3600 * 1000);
    logEnv();
    if (settings.hidden) for (const p of pets) p.win.hide();
    setInterval(logEnv, 5000);
    scheduleComment();
    scheduleGentle();
    persona.setPersonality(settings.personality);
    // 语音预热：启动 20 秒后把静态台词池预合成进本机缓存（已缓存的跳过、串行限速），
    // 之后她开口基本秒出声。语音开关关闭或没 Key 时 prewarm 自动跳过，不花一分钱。
    setTimeout(() => {
      if (!VOICE) return;
      const pool = [].concat(
        persona.allLines(),
        ['已经很晚了，忙完这段就休息吧，本小姐陪你收个尾。',
         '中午了，先吃点东西再忙，事情比你想的更等得起。',
         '你来啦。本小姐就在桌面上待着，有事随时叫我。',
         '这么晚了还不睡，本小姐才不是担心你……快收尾。',
         '深夜档冠军又是你，忙完这段就睡，本小姐陪你收尾。',
         '中午了，先吃饭，本小姐命令你不许空腹忙。',
         '饭点到了，先喂饱自己再喂工作，事情等得起。']
      ).map(t => T(t));
      VOICE.prewarm(pool).then(r => flog('voice', '预热结果 ' + JSON.stringify(r))).catch(() => {});
    }, 20000);
    liftPets('启动');
    // 睡眠唤醒 / 显示器切换后，Windows 常把置顶标记悄悄清掉，这里主动补一次
    try {
      powerMonitor.on('resume', () => { liftNext = 0; liftPets('唤醒后补置顶', true); });
      powerMonitor.on('unlock-screen', () => { liftNext = 0; liftPets('解锁后补置顶', true); });
      screen.on('display-metrics-changed', () => { liftNext = 0; liftPets('分辨率变化后补置顶', true); });
    } catch (e) { flog('lift', '电源/显示事件注册失败：' + e.message); }
    maybeStartTestAgent();
    // 启动问候：让她先开口，用户立刻知道称呼生效
    setTimeout(() => {
      if (!settings.hidden) say(T('你来啦。本小姐就在桌面上待着，有事随时叫我。'), 5000);
    }, 1200);
  });
  app.on('window-all-closed', () => { /* 托盘常驻，不退出 */ });
  app.on('will-quit', () => {
    try { globalShortcut.unregisterAll(); } catch {}
    try { winEdges.stop(); } catch {}
    if (milkteaTimer) clearTimeout(milkteaTimer);
    if (block.timer) clearTimeout(block.timer);
    if (commentTimer) clearInterval(commentTimer);
    if (COMPANION) COMPANION.stop();
  });
}
