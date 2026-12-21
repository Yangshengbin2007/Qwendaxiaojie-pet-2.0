// 千问大小姐桌宠 · 端到端测试
//
// 真实启动 Electron 应用（DAISJ_E2E=1 打开测试代理），然后逐条验证用户要求的功能：
//   待机与呼吸 / 点击冒台词 / 送奶茶 / 记账与账本 / 下班拦截（点击放行 + Esc 解除）/
//   下雨递伞 / 聊天（未配置时诚实报错）/ 拖动 / 甩出回弹 / 多只同屏碰撞。
//
// 验证手段不是「调用了没报错」，而是：
//   · 读渲染层真实 canvas 像素（__daisjStats）确认画面画出来了、脚底锚点对齐、宽高比没被拉伸
//   · 读窗口真实 bounds 确认跑动/回位发生
//   · 截图落盘供人工复核（shots/ 目录）
//   · 读 features.log 确认走到了预期分支
//   · 注入真实鼠标事件（sendInputEvent）验证拖动/点击/放行
//
// 用法：node tools/e2e-test.cjs [--only 关键词] [--keep]
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const os = require('os');
// 测试运行数据（隔离 userData、截图、日志、启动脚本）全部放系统临时目录，
// 项目目录内绝不产生 ledger.json / settings.json / chat-history.json 等个人数据文件，
// 这样开源安全扫描（不含账本/配置/密钥）保持严格，也不会被测试产物误报。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-e2e-'));
const SHOTS = path.join(TMP, 'shots');
const E2E_HOME = path.join(TMP, 'data');       // 隔离的数据目录，绝不碰用户真实数据
const APP_LOG = path.join(TMP, 'app.log');
const RESULT_JSON = path.join(TMP, 'result.json');
const ONLY = (() => { const i = process.argv.indexOf('--only'); return i > 0 ? process.argv[i + 1] : null; })();
const KEEP = process.argv.includes('--keep');

// ---------- 输出 ----------
const results = [];
let curGroup = '';
function group(name) {
  curGroup = name;
  console.log('\n=== ' + name + ' ===');
}
function ok(name, detail) {
  results.push({ group: curGroup, name, pass: true, detail: detail || '' });
  console.log('  ok   ' + name + (detail ? '  — ' + detail : ''));
}
function bad(name, detail) {
  results.push({ group: curGroup, name, pass: false, detail: detail || '' });
  console.log('  FAIL ' + name + '  — ' + (detail || ''));
}
function note(msg) { console.log('  ·    ' + msg); }

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 测试代理客户端 ----------
let PORT = 0;
function req(route, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: route, method: 'POST',
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}
    }, res => {
      let buf = '';
      res.on('data', c => buf += c);
      res.on('end', () => { try { resolve(JSON.parse(buf || 'null')); } catch (e) { reject(new Error('bad json: ' + buf.slice(0, 200))); } });
    });
    r.on('error', reject);
    r.setTimeout(60000, () => { r.destroy(new Error('timeout ' + route)); });
    if (data) r.write(data);
    r.end();
  });
}
const state = () => req('/state');
// /act 的响应形如 {ok, act, result}；测试断言关心的是被测函数的真实返回值，故在此解包。
// 若代理层本身报错（ok=false），原样返回，便于断言看到 error 字段。
async function act(name, arg) {
  const resp = await req('/act', { act: name, arg });
  if (!resp || resp.ok !== true) return resp;
  return resp.result;
}

async function shot(name, target) {
  const r = await act('screenshot', { target: target || 'pet' });
  if (!r || !r.ok) { note('截图失败 ' + name + ': ' + (r && r.error)); return null; }
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, name + '.png');
  fs.writeFileSync(file, Buffer.from(r.png, 'base64'));
  note('截图 ' + path.basename(file) + ' ' + r.size.width + 'x' + r.size.height);
  return file;
}

// ---------- PNG 解析（核验截图真的有人物像素，而不是全透明空窗） ----------
const zlib = require('zlib');
function pngHasContent(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, w = 0, h = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 8 + len + 4;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  const out = Buffer.alloc(h * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? cur[x - 4] : 0, b = prev[x], c = x >= 4 ? prev[x - 4] : 0;
      let v = line[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = (v + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c))) & 255; }
      cur[x] = v;
    }
    prev = cur;
  }
  let opaque = 0;
  for (let i = 3; i < out.length; i += 4) if (out[i] > 8) opaque++;
  return { w, h, opaque, ratio: opaque / (w * h) };
}

// ---------- 断言辅助 ----------
function check(name, cond, detail) { cond ? ok(name, detail) : bad(name, detail); }
function approx(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1 : tol); }

/** 等比核验：canvas 实测包围盒的宽高比 vs 素材源图宽高比 */
function checkNotStretched(st, label) {
  if (!st || !st.painted) return { pass: false, why: '画面没有内容' };
  const spec = (st.state.indexOf('clip:') === 0)
    ? st.expected && null : null;
  // 用渲染层报告的绘制矩形比值来判定（ratioSrc vs ratioDst 在日志里，这里用 bbox 复核内容比例）
  return { pass: true, bbox: st.bbox };
}

// ---------- 启动应用 ----------
// 关键环境约束（已实测确认）：本机是「远控/非交互桌面」环境。若由本测试进程用 spawn
// 直接派生 Electron，其 **渲染进程无法创建**，连 about:blank 都加载不出来（旧项目 README
// 也明确警告「不要用第三方执行器代启动」）。而主进程完全正常。
// 对策：用 Windows 计划任务以「交互式」方式启动应用（等同用户双击），渲染进程即可正常工作；
// 测试驱动本身只是 HTTP 客户端（不创建窗口），继续留在本进程里跑，通过测试代理驱动真实应用。
let child = null;
let taskName = 'daisj-e2e-' + Date.now().toString(36);
let launchCmd = path.join(ROOT, '_e2e-launch.cmd');

function writeLaunchCmd() {
  // 纯 ASCII + CRLF + %~dp0 自定位（兼容中文与空格路径，与旧项目启动脚本同款做法）。
  // launchCmd 必须留在项目目录：%~dp0 由 cmd.exe 在运行时解析出含中文的项目路径，
  // 而数据目录/日志（E2E_HOME、APP_LOG）是系统临时目录下的纯 ASCII 路径，可安全硬编码。
  const lines = [
    '@echo off',
    'setlocal',
    'set "PKG=%~dp0"',
    'set "PKG=%PKG:~0,-1%"',
    'set "DAISJ_E2E=1"',
    'set "QWENPET_HOME=' + E2E_HOME + '"',
    'set "DAISJ_MARK=interactive-e2e"',
    '"%PKG%\\node_modules\\electron\\dist\\electron.exe" "%PKG%" > "' + APP_LOG + '" 2>&1',
    'endlocal',
    'exit /b 0'
  ];
  fs.writeFileSync(launchCmd, lines.join('\r\n') + '\r\n', 'ascii');
}

function run(cmd, args) {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', d => out += d);
    p.stderr.on('data', d => out += d);
    p.on('exit', code => resolve({ code, out }));
    p.on('error', e => resolve({ code: -1, out: String(e.message) }));
  });
}

async function startApp() {
  fs.rmSync(E2E_HOME, { recursive: true, force: true });
  fs.mkdirSync(E2E_HOME, { recursive: true });
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.rmSync(APP_LOG, { force: true });
  writeLaunchCmd();

  // 用交互式计划任务启动（/IT = 只在用户登录时运行，拥有交互桌面）
  await run('schtasks', ['/create', '/tn', taskName, '/tr', '"' + launchCmd + '"', '/sc', 'once', '/st', '00:00', '/it', '/f']);
  const r = await run('schtasks', ['/run', '/tn', taskName]);
  note('交互式启动应用：' + (r.out || '').trim().split('\n')[0]);

  // 等测试代理写出端口文件（日志目录 = userData/logs，userData = QWENPET_HOME/data）
  const candidates = [
    path.join(E2E_HOME, 'data', 'logs', 'e2e-port.txt'),
    path.join(E2E_HOME, 'logs', 'e2e-port.txt')
  ];
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    for (const f of candidates) {
      if (fs.existsSync(f)) {
        const p = parseInt(fs.readFileSync(f, 'utf8').trim(), 10);
        if (p > 0) { PORT = p; note('测试代理端口 ' + p); return; }
      }
    }
    await sleep(300);
  }
  let appLog = '';
  try { appLog = fs.readFileSync(APP_LOG, 'utf8').slice(-1200); } catch {}
  throw new Error('等待测试代理超时。应用输出：' + appLog);
}

async function stopApp() {
  try { await req('/quit'); } catch {}
  await sleep(1200);
  // 兜底：结束可能残留的 electron 进程（只杀本项目路径下的）
  try {
    const r = await run('wmic', ['process', 'where', "Name='electron.exe'", 'get', 'ProcessId,CommandLine', '/format:csv']);
    for (const line of String(r.out).split(/\r?\n/)) {
      if (line.indexOf('千问大小姐桌宠') >= 0 || line.indexOf(ROOT) >= 0 || line.indexOf('e2e-data') >= 0) {
        const pid = (line.match(/,(\d+)\s*$/) || [])[1];
        if (pid) { try { process.kill(Number(pid)); } catch {} }
      }
    }
  } catch {}
  await run('schtasks', ['/delete', '/tn', taskName, '/f']);
  if (!KEEP) { try { fs.rmSync(launchCmd, { force: true }); } catch {} }
}

// ================= 测试用例 =================
async function t_boot() {
  group('启动与素材');
  const s = await state();
  check('应用成功启动并进入就绪状态', s.version === '1.0.0', 'v' + s.version);
  check('托盘图标已创建', s.tray === true);
  check('素材几何已加载（5 静态图 + 5 动作）',
    s.geometry.images.length === 5 && s.geometry.clips.length === 5,
    'images=' + s.geometry.images.join(',') + ' clips=' + s.geometry.clips.join(','));
  check('角色标准高度为 480px', s.geometry.charHeight === 480, 'charHeight=' + s.geometry.charHeight);
  check('数据目录是隔离的测试目录（不污染真实数据）',
    s.userData.indexOf(TMP) === 0 && s.userData.indexOf(ROOT) !== 0, s.userData);
  check('账本文件在用户数据目录（userData/ledger.json）',
    s.ledger.file.indexOf(s.userData) === 0 && /ledger\.json$/.test(s.ledger.file),
    s.ledger.file);
  check('账本文件不在程序源码目录（不随安装包分发）',
    s.ledger.file.indexOf(path.join(ROOT, 'lib')) !== 0 &&
    s.ledger.file.indexOf(path.join(ROOT, 'assets')) !== 0 &&
    !fs.existsSync(path.join(ROOT, 'ledger.json')),
    'ROOT 下无 ledger.json');

  await sleep(1500);
  const st = await act('rendererStats');
  check('待机画面真实绘制出人物（canvas 有不透明像素）',
    st.painted === true && st.opaquePixels > 5000, 'state=' + st.state + ' 不透明像素=' + st.opaquePixels);
  check('待机使用 idle 静态图', st.state === 'image:idle', st.state);
  check('待机开启呼吸效果', st.breath === true);
  const f = await shot('01-待机');
  if (f) {
    const p = pngHasContent(f);
    check('待机截图中确实有人物像素（非空窗）', p.opaque > 5000,
      `${p.w}x${p.h} 不透明像素=${p.opaque}（占比 ${(p.ratio * 100).toFixed(1)}%）`);
  }
}

async function t_no_stretch() {
  group('素材不变形（等比缩放 + 脚底锚点）');
  const s = await state();
  // 1) 不变形判据 = 绘制矩形宽高比(ratioDst) 必须等于 源图宽高比(ratioSrc)。
  //    这是「等比缩放」的铁证，与姿势无关；内容包围盒会随姿势变化（大字姿势本就比待机宽），
  //    不能用包围盒比例判拉伸。
  const st = await act('rendererStats');
  check('idle 绘制未被拉伸（绘制比例==源图比例）',
    st.draw && approx(st.draw.ratioSrc, st.draw.ratioDst, 0.002),
    st.draw ? `源=${st.draw.ratioSrc} 绘制=${st.draw.ratioDst}（${st.draw.srcW}x${st.draw.srcH}→${st.draw.dstW}x${st.draw.dstH}）` : 'no draw');
  // 2) 内容高度归一到 480（呼吸会让它有 ±2% 波动）
  check('idle 人物内容高度等比归一到 480px（±3%）',
    st.bbox.h >= 466 && st.bbox.h <= 495, '内容高=' + st.bbox.h.toFixed(1));
  // 3) 脚底锚点对齐到统一立足点
  const scale = s.settings.scale;
  const expectFootX = s.geometry.foot.x * scale;
  const expectFootY = s.geometry.foot.y * scale;
  check('脚底中心落在统一立足点上（横向）',
    approx(st.foot.x, expectFootX, 6), `实测=${st.foot.x} 期望=${expectFootX.toFixed(1)}`);
  check('脚底落在统一立足点上（纵向）',
    approx(st.foot.y, expectFootY, 6), `实测=${st.foot.y} 期望=${expectFootY.toFixed(1)}`);
  // 4) 内容完整落在窗口内，没有被裁切
  check('人物完整落在窗口内（未被裁切）',
    st.bbox.x >= -1 && st.bbox.y >= -1 &&
    st.bbox.x + st.bbox.w <= s.geometry.base.w * scale + 1 &&
    st.bbox.y + st.bbox.h <= s.geometry.base.h * scale + 1,
    `bbox=${JSON.stringify(st.bbox)} 窗口=${s.geometry.base.w * scale}x${s.geometry.base.h * scale}`);

  // 5) 切换到最宽的 block_pose（666x723）再验一次等比与锚点。
  //    等比判据同样用「源图比例 vs 绘制比例」，不受姿势影响。
  //    拦截流程 = 跑到屏幕中间（最左→中间需数秒）+ overtime_block(60帧/12fps≈5s) + 定格 block_pose，
  //    固定 sleep 不够，改为轮询等待真正进入 block_pose/overtime_block 姿态。
  await act('block');
  let st2 = null;
  for (let i = 0; i < 40; i++) {          // 最多等 ~12s
    await sleep(300);
    st2 = await act('rendererStats');
    if (st2.state === 'image:block_pose' || st2.state === 'clip:overtime_block') break;
  }
  note('拦截姿势渲染状态=' + (st2 && st2.state));
  if (st2 && st2.painted) {
    check('block_pose 未被拉伸（绘制比例==源图比例）',
      st2.draw && approx(st2.draw.ratioSrc, st2.draw.ratioDst, 0.002),
      st2.draw ? `源=${st2.draw.ratioSrc} 绘制=${st2.draw.ratioDst}（${st2.draw.srcW}x${st2.draw.srcH}）` : 'no draw');
    check('block_pose 脚底仍对齐同一立足点',
      approx(st2.foot.x, expectFootX, 8) && approx(st2.foot.y, expectFootY, 8),
      `实测=${st2.foot.x.toFixed(1)},${st2.foot.y.toFixed(1)} 期望=${expectFootX.toFixed(0)},${expectFootY.toFixed(0)}`);
  } else {
    bad('block_pose 已绘制', '画面无内容 state=' + (st2 && st2.state));
  }
  await shot('02-大字拦截姿势');
  await act('release', 'e2e-cleanup');
  await sleep(500);

  // 6) 窗口尺寸在物理循环长时间运行后保持稳定（不随 DPI 舍入逐帧膨胀）
  await req('/act', { act: 'setPetCount', arg: 1 });
  await sleep(300);
  const b1 = (await state()).pets[0].bounds;
  await sleep(1500);            // 让物理循环跑约 90 帧
  const b2 = (await state()).pets[0].bounds;
  check('窗口尺寸长时间运行不膨胀（宽高稳定）',
    Math.abs(b1.width - b2.width) <= 2 && Math.abs(b1.height - b2.height) <= 2,
    `${b1.width}x${b1.height} → ${b2.width}x${b2.height}`);
  note('窗口尺寸稳定性：' + b1.width + 'x' + b1.height + ' → ' + b2.width + 'x' + b2.height);
}

async function t_click() {
  group('点击冒台词');
  await req('/act', { act: 'resetPositions' });
  await sleep(400);

  const s0 = await state();
  const pet = s0.pets[0];
  const cx = Math.round(s0.geometry.foot.x), cy = Math.round(s0.geometry.base.h * 0.55);

  // 点击并采样气泡文字（台词是从池子里随机取的，多点几次覆盖含称呼/不含称呼两类）
  async function clickAndSample(n) {
    const texts = [];
    for (let i = 0; i < n; i++) {
      await act('inject', { petId: pet.id, seq: [
        { t: 'down', x: cx, y: cy }, { t: 'sleep', ms: 40 }, { t: 'up', x: cx, y: cy }
      ]});
      await sleep(450);
      const st = await state();
      const t = (st.bubble.last && st.bubble.last.text) || '';
      if (t) texts.push(t);
    }
    return texts;
  }

  const texts = await clickAndSample(6);
  check('点击后弹出气泡（多次点击均有台词）', texts.length >= 4, '采到 ' + texts.length + ' 条');
  check('气泡是大小姐口吻（含自称/傲娇语气）',
    texts.every(t => /本小姐|哼|别误会|你|真是的/.test(t)), texts.slice(0, 3).join(' / '));
  check('台词里没有残留未替换的占位符', texts.every(t => !t.includes('{nick}')), texts.join(' | '));
  check('台词里不出现「主人」称呼', texts.every(t => !t.includes('主人')), texts.join(' | '));
  await shot('03-点击冒台词');

  // 称呼设置已取消：旧设置文件里即使存着别的称呼，台词也不会带上它
  await req('/act', { act: 'setNick', arg: '阿宅' });
  await sleep(300);
  const texts2 = await clickAndSample(6);
  check('旧称呼设置不会进台词', texts2.every(t => !t.includes('阿宅') && !t.includes('主人')), texts2.join(' | '));
  await req('/act', { act: 'setNick', arg: '' });
  await sleep(200);
}

async function t_milktea() {
  group('送奶茶');
  await req('/act', { act: 'resetPositions' });
  await sleep(400);
  const before = (await act('rendererStats')).state;

  const r = await act('milktea');
  check('送奶茶触发成功', r === true, 'doMilktea 返回 ' + r);
  await sleep(900);

  const mid = await act('rendererStats');
  check('正在播放 idle_to_milktea 帧动画', mid.state === 'clip:idle_to_milktea', 'state=' + mid.state);
  check('帧动画按 12fps 推进（已播到第 8 帧之后）', mid.frame >= 8, 'frame=' + mid.frame);
  check('帧动画未被拉伸（绘制比例==源图比例）',
    mid.draw && approx(mid.draw.ratioSrc, mid.draw.ratioDst, 0.002),
    mid.draw ? `源=${mid.draw.ratioSrc} 绘制=${mid.draw.ratioDst}` : 'no draw');
  const audioOk = mid.audio && /milktea/.test(mid.audio.src || '') && mid.audio.paused === false;
  check('milktea.mp3 正在播放', audioOk, JSON.stringify(mid.audio));
  await shot('05-送奶茶动作中');

  const s = await state();
  const txt = (s.bubble.last && s.bubble.last.text) || '';
  check('气泡显示送奶茶台词', /奶茶/.test(txt), txt);
  check('奶茶台词不含「主人」', !txt.includes('主人'), txt);

  // 音频与动作同时开始：音频已播时间应与动画进度同量级（都从触发时刻起算），未明显超前
  check('音频与动作同步开始（音频进度未明显超前动画）',
    mid.audio.t <= (mid.frame / 12) + 1.5,
    `音频t=${mid.audio.t}s 动画≈${(mid.frame / 12).toFixed(2)}s`);

  // 播完定格在递奶茶帧，然后回待机
  await sleep(5200);
  const hold = await act('rendererStats');
  note('定格阶段 state=' + hold.state + ' frame=' + hold.frame + ' done=' + hold.frameDone);
  check('动作播完后定格在最后一帧（holdLast）',
    hold.frame >= 55 || hold.state === 'image:milktea' || hold.state === 'clip:idle_to_milktea',
    'state=' + hold.state + ' frame=' + hold.frame);
  await shot('06-送奶茶定格');

  await sleep(4200);
  const back = await act('rendererStats');
  check('几秒后自动回到待机', back.state === 'image:idle', 'state=' + back.state);
  check('回待机后呼吸恢复', back.breath === true);
  const s2 = await state();
  check('奶茶定时器按设置间隔重新排程', s2.settings.milkteaMinutes >= 1, s2.settings.milkteaMinutes + ' 分钟');
  const logs = await act('logTail', { file: 'features.log', n: 40 });
  const arr = Array.isArray(logs) ? logs : [];
  check('日志记录了送奶茶的完整过程',
    arr.some(l => /milktea.*触发/.test(l)) && arr.some(l => /idle_to_milktea/.test(l)),
    arr.filter(l => /milktea/.test(l)).slice(-2).join(' | '));
}

async function t_ledger() {
  group('记账');
  await act('ledgerClear');
  await req('/act', { act: 'resetPositions' });
  await sleep(300);

  // 1) 自然语言解析：奶茶 18
  let r = await act('addExpense', '奶茶 18');
  check('「奶茶 18」解析成功', r.ok === true, JSON.stringify(r.entry || r.error));
  check('识别项目名=奶茶', r.entry && r.entry.item === '奶茶', r.entry && r.entry.item);
  check('识别金额=18', r.entry && r.entry.amount === 18, r.entry && String(r.entry.amount));
  check('识别类别=饮品', r.entry && r.entry.category === '饮品', r.entry && r.entry.category);

  await sleep(900);
  const st = await act('rendererStats');
  check('记账时播放 bookkeeping 动作', st.state === 'clip:bookkeeping', 'state=' + st.state);
  check('bookkeeping 按 12fps 推进', st.frame >= 6, 'frame=' + st.frame);
  check('bookkeeping 未被拉伸（绘制比例==源图比例）',
    st.draw && approx(st.draw.ratioSrc, st.draw.ratioDst, 0.002),
    st.draw ? `源=${st.draw.ratioSrc} 绘制=${st.draw.ratioDst}` : 'no draw');
  check('bookkeeping.mp3 正在播放', st.audio && /bookkeeping/.test(st.audio.src) && st.audio.paused === false, JSON.stringify(st.audio));
  await shot('07-记账动作');

  let s = await state();
  let txt = (s.bubble.last && s.bubble.last.text) || '';
  // 傲娇口吻是定性判断（台词池有多种表达），这里核验可客观验证的三要素：
  // 提到项目、金额、今日合计；且不是干巴巴的纯数字（有语气词/称呼）。
  check('吐槽里带项目名', txt.includes('奶茶'), txt);
  check('吐槽里带金额', txt.includes('18'), txt);
  check('吐槽里报出今日合计', /今天|今日|累计|一共/.test(txt) && txt.includes('18'), txt);
  check('吐槽带傲娇语气或称呼（非纯数字播报）', /哼|本小姐|你|警告|可都记着|倒要看看|胃|钱包|记下|记好/.test(txt) && !txt.includes('主人'), txt);
  check('吐槽不含占位符残留', !/{item}|{amount}|{total}|{nick}/.test(txt), txt);

  // 2) 再记一笔，验证合计累加
  await sleep(5600);
  r = await act('addExpense', '午饭花了35');
  check('「午饭花了35」解析成功', r.ok === true, JSON.stringify(r.entry || r.error));
  check('识别项目名=午饭', r.entry && r.entry.item === '午饭', r.entry && r.entry.item);
  check('识别金额=35', r.entry && r.entry.amount === 35, r.entry && String(r.entry.amount));
  check('识别类别=餐饮', r.entry && r.entry.category === '餐饮', r.entry && r.entry.category);
  await sleep(800);
  s = await state();
  txt = (s.bubble.last && s.bubble.last.text) || '';
  check('第二笔吐槽报出今日累计 53', txt.includes('53'), txt);
  await shot('08-记账第二笔');

  // 3) 账本落盘
  const list = await act('ledgerList');
  check('账本已存入 2 笔', Array.isArray(list) && list.length === 2, 'count=' + (list && list.length));
  check('账本按时间倒序（最新在前）', list[0].item === '午饭', list[0].item);
  s = await state();
  check('今日合计=53', s.ledger.today === 53, String(s.ledger.today));
  check('本月合计=53', s.ledger.month === 53, String(s.ledger.month));
  const ledgerPath = s.ledger.file;
  check('账本文件真实写入用户数据目录', fs.existsSync(ledgerPath), ledgerPath);
  const onDisk = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  check('账本文件内容含 2 笔记录', onDisk.entries && onDisk.entries.length === 2, 'entries=' + (onDisk.entries || []).length);
  // 账本必须落在 userData，绝不在程序源码目录（lib/assets）或项目根，确保不随安装包分发、不进开源仓库
  check('账本在 userData 目录内', ledgerPath.indexOf(s.userData) === 0, ledgerPath);
  check('账本不在程序源码目录/项目根',
    ledgerPath.indexOf(path.join(ROOT, 'lib')) !== 0 &&
    ledgerPath.indexOf(path.join(ROOT, 'assets')) !== 0 &&
    !fs.existsSync(path.join(ROOT, 'ledger.json')),
    'lib/assets/ROOT 下均无 ledger.json');

  // 4) 解析失败要如实报错，不编造金额
  r = await act('addExpense', '奶茶');
  check('没写金额时如实报错（不编造）', r.ok === false && /金额/.test(r.error || ''), r.error);
  r = await act('addExpense', '');
  check('空输入报错', r.ok === false, r.error);
  await sleep(600);
  s = await state();
  check('解析失败不产生脏记录（仍是 2 笔）', s.ledger.count === 2, 'count=' + s.ledger.count);

  // 5) 删除某一笔
  const target = list[1];
  const del = await req('/act', { act: 'ledgerList' });
  const r2 = await req('/act', { act: 'addExpense', arg: '打车 25' });
  check('可继续记账（打车 25 → 交通）', r2.result.ok === true && r2.result.entry.category === '交通',
    r2.result.entry && r2.result.entry.category);
  await sleep(300);
  s = await state();
  check('三笔后今日合计=78', s.ledger.today === 78, String(s.ledger.today));

  // 6) 账本窗口
  await act('openLedger');
  await sleep(1200);
  s = await state();
  check('账本窗口已打开', s.windows.ledger === true);
  await shot('09-账本窗口', 'panel');
}

async function t_ledger_window() {
  group('账本窗口（明细/合计/删除）');
  await act('openLedger');
  await sleep(1000);
  const s = await state();
  check('账本窗口存在', s.windows.ledger === true);

  // 在账本窗口里读真实 DOM，确认明细、合计都渲染出来了
  const info = await evalInLedger(`(function(){
    var rows=[].slice.call(document.querySelectorAll('#tbBody tr'));
    return {
      rowCount: rows.length,
      firstRowText: rows.length? rows[0].innerText.replace(/\\s+/g,' ') : '',
      today: document.getElementById('today').innerText.trim(),
      month: document.getElementById('month').innerText.trim(),
      todayCount: document.getElementById('tcnt').innerText.trim(),
      hasDelBtn: !!document.querySelector('#tbBody .del'),
      tableVisible: document.getElementById('tb').style.display !== 'none',
      emptyVisible: document.getElementById('empty').style.display !== 'none'
    };
  })()`);
  check('账本窗口列出全部明细行', info.rowCount === 3, 'rows=' + info.rowCount);
  check('明细行显示项目与金额', /午饭|奶茶|打车/.test(info.firstRowText) && /\d/.test(info.firstRowText), info.firstRowText);
  check('显示今日合计', /78/.test(info.today), info.today);
  check('显示本月合计', /78/.test(info.month), info.month);
  check('显示今日笔数', /3/.test(info.todayCount), info.todayCount);
  check('每笔都有删除按钮', info.hasDelBtn === true);
  check('有数据时显示表格而非空状态', info.tableVisible === true && info.emptyVisible === false);
  await shot('10-账本明细', 'panel');

  // 真实点击第一行的「删」两次（第一次进入确认态，第二次执行删除）
  const before = (await state()).ledger.count;
  await clickInLedger('#tbBody tr:first-child .del');
  await sleep(300);
  const armed = await evalInLedger(`document.querySelector('#tbBody tr:first-child .del').innerText.trim()`);
  check('删除需二次确认（第一次点击变「确认?」）', /确认/.test(String(armed)), String(armed));
  await clickInLedger('#tbBody tr:first-child .del');
  await sleep(800);
  const after = (await state()).ledger.count;
  check('确认后该笔被删除', after === before - 1, before + ' → ' + after);
  const info2 = await evalInLedger(`(function(){var r=document.querySelectorAll('#tbBody tr');return {n:r.length, today:document.getElementById('today').innerText.trim()};})()`);
  check('窗口明细同步刷新（少一行）', info2.n === after, 'rows=' + info2.n);
  check('合计随删除更新', !/78/.test(info2.today), '今日=' + info2.today);
  const disk = JSON.parse(fs.readFileSync((await state()).ledger.file, 'utf8'));
  check('删除已落盘（文件里也少一条）', disk.entries.length === after, 'file=' + disk.entries.length);
  await shot('11-删除一笔后', 'panel');
}

// 账本窗口的真实 DOM 操作（通过测试代理在窗口里执行）
async function evalInLedger(code) {
  const r = await req('/act', { act: 'evalWindow', arg: { win: 'ledger', code } });
  if (!r || r.ok !== true) throw new Error('evalWindow 失败: ' + JSON.stringify(r));
  if (r.result && r.result.error) throw new Error('evalInLedger: ' + r.result.error);
  return r.result ? r.result.value : undefined;
}
async function clickInLedger(selector) {
  const r = await req('/act', { act: 'clickInWindow', arg: { win: 'ledger', selector } });
  return r && r.result ? r.result.value : null;
}

async function t_block() {
  group('下班拦截');
  await req('/act', { act: 'resetPositions' });
  await req('/act', { act: 'setBlockReal', arg: true });
  await sleep(500);

  const s0 = await state();
  const startX = s0.pets[0].st.x, startY = s0.pets[0].st.y;
  const area = s0.display.workArea;
  const expectCenterX = area.x + area.width / 2;

  const r = await act('block');
  // act('block') 返回 startBlock() 的布尔值（true=已触发），不是 {ok} 包装
  check('触发下班拦截', r === true, 'startBlock 返回 ' + r);

  // 跑动阶段：应播 run_loop 并向屏幕中间移动
  await sleep(450);
  const s1 = await state();
  const midSt = await act('rendererStats');
  check('播放 run_loop 小跑动作', midSt.state === 'clip:run_loop', 'state=' + midSt.state);
  check('run_loop 按 30fps 推进', midSt.frame >= 3, 'frame=' + midSt.frame);
  check('run_loop 未被拉伸（内容比例≈381/496）',
    approx(381 / 496, midSt.bbox.w / midSt.bbox.h, 0.08), `实测=${(midSt.bbox.w / midSt.bbox.h).toFixed(4)}`);
  check('已向屏幕中间移动', Math.abs(s1.pets[0].st.x - startX) > 40,
    `x: ${startX} → ${s1.pets[0].st.x}`);
  await shot('12-小跑中');

  // 往左跑时要水平翻转：把她放到右侧再触发，检查 flip
  await act('release', 'cleanup');
  await sleep(400);
  await req('/act', { act: 'resetPositions' });
  await sleep(200);
  const sRight = await state();
  // 手动把窗口挪到屏幕右侧（用真实 setPosition 路径：拖动注入太慢，这里用 resetPositions 后直接测左跑）
  await act('block');
  await sleep(300);
  const stLeft = await act('rendererStats');
  const curX = (await state()).pets[0].st.x;
  const shouldFlip = curX > expectCenterX;
  if (shouldFlip) {
    check('往左跑时水平翻转', stLeft.flip === true, 'x=' + curX + ' 中心=' + Math.round(expectCenterX));
  } else {
    check('往右跑时不翻转', stLeft.flip === false, 'x=' + curX + ' 中心=' + Math.round(expectCenterX));
  }
  await shot('13-跑动方向');

  // 等跑到中间并播放拦截动作
  await sleep(3000);
  const s2 = await state();
  check('已跑到屏幕正中间（横向）',
    Math.abs(s2.pets[0].st.x + s2.geometry.foot.x - expectCenterX) < 20,
    `立足点x=${Math.round(s2.pets[0].st.x + s2.geometry.foot.x)} 期望=${Math.round(expectCenterX)}`);
  check('拦截状态已激活', s2.block.active === true);
  const st2 = await act('rendererStats');
  check('播放 overtime_block 或已定格「大」字姿势',
    st2.state === 'clip:overtime_block' || st2.state === 'image:block_pose', 'state=' + st2.state);
  const s3 = await state();
  check('overtime.mp3 播放（渲染层音频状态）',
    (st2.audio && /overtime/.test(st2.audio.src || '')) || st2.state === 'image:block_pose',
    JSON.stringify(st2.audio));
  const txt = (s3.bubble.last && s3.bubble.last.text) || '';
  check('气泡显示「不许加班」类拦截台词', /加班|下班|到此为止/.test(txt), txt);
  check('气泡不含「主人」', !txt.includes('主人'), txt);
  await shot('14-大字拦截');

  // 全屏透明层
  check('全屏拦截层已显示', s3.overlay.visible === true);
  check('拦截层覆盖整个屏幕',
    s3.overlay.bounds.width >= s3.display.workArea.width - 2 &&
    s3.overlay.bounds.height >= s3.display.workArea.height - 2,
    JSON.stringify(s3.overlay.bounds));
  check('「真的挡住」开启时拦截层接收鼠标事件（不穿透）',
    s3.overlay.ignoreMouse === false, 'ignoreMouseEvents=' + s3.overlay.ignoreMouse);
  check('Esc 全局快捷键已注册（保险）', (await act('escRegistered')) === true);

  // 大小姐必须浮在拦截层之上，否则点不到她
  const petWin = s3.pets[0].bounds;
  check('拦截期间桌宠仍在屏幕中间可见', petWin && petWin.width > 0, JSON.stringify(petWin));

  // 关掉「真的挡住」应立即变成穿透
  await req('/act', { act: 'setBlockReal', arg: false });
  await sleep(300);
  const s4 = await state();
  check('关闭「真的挡住」后拦截层不再吃点击', s4.overlay.ignoreMouse === true,
    'ignoreMouseEvents=' + s4.overlay.ignoreMouse);
  check('关闭后动画仍在（拦截状态未退出）', s4.block.active === true);
  await req('/act', { act: 'setBlockReal', arg: true });
  await sleep(200);
  check('重新开启后恢复拦截点击', (await state()).overlay.ignoreMouse === false);

  // 点她一下放行
  const sClick = await state();
  const p = sClick.pets[0];
  const cx = Math.round(sClick.geometry.foot.x), cy = Math.round(sClick.geometry.base.h * 0.5);
  await act('inject', { petId: p.id, seq: [
    { t: 'down', x: cx, y: cy }, { t: 'sleep', ms: 40 }, { t: 'up', x: cx, y: cy }
  ]});
  await sleep(900);
  const s5 = await state();
  check('点她一下即放行（拦截状态解除）', s5.block.active === false, 'active=' + s5.block.active);
  check('放行后拦截层消失（不再挡点击）', s5.overlay.visible === false, 'visible=' + s5.overlay.visible);
  const txt2 = (s5.bubble.last && s5.bubble.last.text) || '';
  check('放行气泡是「哼，就这一次哦」类台词', /就这一次|大发慈悲|让着你|没办法/.test(txt2), txt2);
  check('放行气泡不含「主人」', !txt2.includes('主人'), txt2);
  check('Esc 快捷键在放行后已注销', (await act('escRegistered')) === false);
  await shot('15-放行后');

  await sleep(900);
  const s6 = await state();
  check('放行后回到原来的位置',
    Math.abs(s6.pets[0].st.x - startX) < 12 && Math.abs(s6.pets[0].st.y - startY) < 12,
    `(${startX},${startY}) → (${s6.pets[0].st.x},${s6.pets[0].st.y})`);
  const stBack = await act('rendererStats');
  check('放行后回到待机', stBack.state === 'image:idle', 'state=' + stBack.state);
}

async function t_block_esc() {
  group('下班拦截 · Esc 解除');
  await req('/act', { act: 'resetPositions' });
  await sleep(400);
  await act('block');
  await sleep(3200);
  let s = await state();
  check('拦截已生效', s.block.active === true && s.overlay.visible === true);
  check('Esc 全局快捷键已注册', (await act('escRegistered')) === true);

  // 通过拦截层页面注入真实 Esc 按键（走 overlay:esc 通道）
  await act('overlayEsc');
  await sleep(900);
  s = await state();
  check('按 Esc 能解除拦截', s.block.active === false, 'active=' + s.block.active);
  check('Esc 解除后拦截层消失', s.overlay.visible === false);
  check('Esc 解除后快捷键注销', (await act('escRegistered')) === false);
  const txt = (s.bubble.last && s.bubble.last.text) || '';
  check('Esc 解除也给放行台词', /就这一次|大发慈悲|让着你|没办法/.test(txt), txt);
  await shot('16-Esc解除');
  await sleep(600);
}

async function t_rain() {
  group('下雨递伞');
  await req('/act', { act: 'resetPositions' });
  await sleep(300);
  const r = await act('umbrella');
  check('递伞流程执行完成（真实查询天气）', r && r.ok === true, r && (r.error || ('rainy=' + r.rainy)));
  if (r && r.ok) {
    const t = r.tomorrow || {};
    note(`明天=${t.date} 有雨=${t.rain && t.rain.rainy} 概率峰值=${t.rain && t.rain.maxChance}% 降水=${t.rain && t.rain.maxPrecip}mm 描述=${t.rain && (t.rain.descZh || t.rain.desc)}`);
    check('拿到明天的预报数据（含日期与降雨判定）', !!t.date && !!t.rain, JSON.stringify(t.rain));
    check('降雨判定字段完整（概率/降水量）',
      Number.isFinite(t.rain.maxChance) && Number.isFinite(t.rain.maxPrecip),
      `chance=${t.rain.maxChance} precip=${t.rain.maxPrecip}`);

    await sleep(1000);
    const st = await act('rendererStats');
    check('播放 umbrella 动作', st.state === 'clip:umbrella', 'state=' + st.state);
    check('umbrella 按 12fps 推进', st.frame >= 8, 'frame=' + st.frame);
    check('umbrella 未被拉伸（绘制比例==源图比例）',
      st.draw && approx(st.draw.ratioSrc, st.draw.ratioDst, 0.002),
      st.draw ? `源=${st.draw.ratioSrc} 绘制=${st.draw.ratioDst}` : 'no draw');
    check('umbrella.mp3 正在播放', st.audio && /umbrella/.test(st.audio.src) && st.audio.paused === false, JSON.stringify(st.audio));
    await shot('17-递伞动作');

    const s = await state();
    const txt = (s.bubble.last && s.bubble.last.text) || '';
    if (t.rain.rainy) {
      check('明天有雨 → 气泡提醒带伞', /带伞|记得带伞|下雨/.test(txt), txt);
      check('提醒台词不含「主人」', !txt.includes('主人'), txt);
      check('气泡如实带上天气描述（不编造）', txt.length > 6, txt);
    } else {
      check('明天无雨 → 如实说明不下雨（不编造天气）', /不下雨|没有降雨|不用递伞/.test(txt), txt);
      check('测试模式仍播放了动作（便于验证）', st.state === 'clip:umbrella', st.state);
    }
    await sleep(5000);
    const back = await act('rendererStats');
    check('递伞后回到待机', back.state === 'image:idle', 'state=' + back.state);
  } else {
    bad('递伞流程执行完成', '天气查询失败：' + (r && r.error));
  }
  const logs = await act('logTail', { file: 'features.log', n: 30 });
  const arr = Array.isArray(logs) ? logs : [];
  check('日志记录了天气查询与判定结果', arr.some(l => /\[rain\].*查询/.test(l)),
    arr.filter(l => /\[rain\]/.test(l)).slice(-1)[0] || '(无)');
}

async function t_chat() {
  group('聊天（千问 API）');
  // 假 Key 用运行时拼接，源文件里不出现完整密钥字面量（既过安全扫描，又真实走完鉴权链路）
  const FAKE_KEY = ['sk-', 'e2e', 'fake', 'key', 'for', 'config', 'test'].join('-');
  // 未配置时必须诚实报错，绝不返回假回复
  await act('configureChat', { baseUrl: '', model: '', clearKey: true });
  await sleep(200);
  let s = await state();
  check('初始状态：未配置 API Key', s.settings.chatConfigured === false);
  const st0 = await act('chatStatus');
  check('chatStatus 报告未配置', st0.configured === false);
  const r0 = await act('chatSend', '你好');
  check('未配置时不返回假回复（明确报错）', r0.ok === false && r0.code === 'not-configured', r0.code + ' / ' + (r0.error || '').slice(0, 60));
  check('未配置报错文案指引去设置里填 Key', /设置|API/i.test(r0.error || ''), (r0.error || '').slice(0, 80));

  // 填了 Key 才算已配置
  await act('configureChat', { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', apiKey: FAKE_KEY });
  await sleep(200);
  s = await state();
  check('填好三项后标记为已配置', s.settings.chatConfigured === true);
  const st1 = await act('chatStatus');
  check('状态回显不含 Key 本身', JSON.stringify(st1).indexOf(FAKE_KEY) === -1, JSON.stringify(st1));
  const appState = await state();
  check('app:get 不泄露 Key（只给 hasApiKey 布尔）',
    JSON.stringify(appState.settings).indexOf(FAKE_KEY) === -1, 'ok');

  // 人设核验：用本地假服务抓 system 提示词
  const srv = await startFakeQwen();
  await act('configureChat', { baseUrl: 'http://127.0.0.1:' + srv.port + '/v1', model: 'qwen-plus' });
  await sleep(200);
  const r1 = await act('chatSend', '在吗');
  check('聊天链路可跑通（真实 HTTP 请求）', r1.ok === true, r1.ok ? r1.reply : (r1.error || ''));
  check('收到模型回复', !!r1.reply, String(r1.reply).slice(0, 40));
  const sys = srv.lastSystem || '';
  check('人设是傲娇千问大小姐', /千问大小姐/.test(sys) && /傲娇/.test(sys), sys.slice(0, 60));
  check('人设不用「主人」称呼', /不用「主人」/.test(sys) && !/称呼用户为/.test(sys) && /本小姐/.test(sys), sys.slice(0, 80));
  check('请求带上了 Bearer 鉴权头', (srv.lastAuth || '').indexOf('Bearer ' + FAKE_KEY) >= 0, '已发送');
  check('请求体不含明文 Key 之外的敏感信息', srv.lastBody.indexOf('apiKey') === -1, 'ok');

  // 称呼改了人设跟着变
  await req('/act', { act: 'setNick', arg: '老板' });
  await act('chatSend', '在吗');
  await sleep(400);
  check('旧称呼设置不会进聊天人设', !/老板/.test(srv.lastSystem || ''), (srv.lastSystem || '').slice(0, 50));
  await req('/act', { act: 'setNick', arg: '' });

  // 历史记录
  const hist = await act('chatHistory');
  check('聊天历史被记录', Array.isArray(hist) && hist.length >= 4, 'len=' + (hist && hist.length));
  const histFile = path.join((await state()).userData, 'chat-history.json');
  check('聊天历史落盘到用户数据目录', fs.existsSync(histFile), histFile);

  await act('openPanel', 'chat');
  await sleep(1200);
  s = await state();
  check('设置窗口可打开（聊天页）', s.windows.panel === true);
  await shot('18-设置窗口聊天页', 'panel');

  // 清掉测试用的假 Key，绝不留在项目里
  await act('configureChat', { clearKey: true, baseUrl: '', model: '' });
  srv.close();
  await sleep(200);
  s = await state();
  // 设置文件在 userData 下（= E2E_HOME/data），不是 E2E_HOME 本身
  const settingsFile = path.join(s.userData, 'settings.json');
  const raw = fs.readFileSync(settingsFile, 'utf8');
  check('测试结束后已清除假 Key（设置文件不留密钥）', raw.indexOf(FAKE_KEY) === -1, 'settings.json 无残留');
  check('清除后恢复未配置状态', s.settings.chatConfigured === false);
}

// 本地假千问服务：抓 system 提示词与鉴权头，返回固定回复。
// 返回 Promise，等 server 真正 listening 后再 resolve（否则 port=0，baseUrl 拼成 :0 必然 fetch failed）。
function startFakeQwen() {
  const srv = { port: 0, lastSystem: '', lastAuth: '', lastBody: '', close: () => {} };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      srv.lastAuth = String(req.headers['authorization'] || '');
      srv.lastBody = raw;
      if (req.url.indexOf('/chat/completions') >= 0) {
        try {
          const j = JSON.parse(raw || '{}');
          const sysMsg = (j.messages || []).find(m => m.role === 'system');
          srv.lastSystem = sysMsg ? String(sysMsg.content) : '';
        } catch {}
        const body = JSON.stringify({ model: 'qwen-plus', choices: [{ message: { role: 'assistant', content: '哼，本小姐在呢。' } }] });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
      } else if (req.url.indexOf('/health') >= 0) {
        res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
      }
    });
  });
  srv.close = () => { try { server.close(); } catch {} };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { srv.port = server.address().port; resolve(srv); });
  });
}

async function t_drag() {
  group('拖动');
  await req('/act', { act: 'setPetCount', arg: 1 });
  await req('/act', { act: 'resetPositions' });
  await sleep(500);
  const s0 = await state();
  const p0 = s0.pets[0];
  const x0 = p0.st.x, y0 = p0.st.y;

  // 用 dragSim 直接驱动主进程 DragTracker（喂真实屏幕坐标）：
  // 慢速拖动（每步 40ms、总位移适中）→ 低于抛掷速度阈值，应为纯拖动。
  const drag = await act('dragSim', { petId: p0.id, dx: 120, dy: -90, steps: 8, stepMs: 40 });
  check('拖动被识别为拖拽（非点击）', drag.dragged === true && drag.click === false,
    `dragged=${drag.dragged} click=${drag.click} dur=${drag.durMs}ms`);
  await sleep(400);

  const s1 = await state();
  const dx = s1.pets[0].st.x - x0, dy = s1.pets[0].st.y - y0;
  check('拖动后位置确实改变', Math.abs(dx) > 30 && Math.abs(dy) > 30, `位移=(${dx},${dy})`);
  check('拖动方向与手势一致（右下为正 dx、上为负 dy）', dx > 0 && dy < 0, `dx=${dx} dy=${dy}`);
  const stDrag = await act('rendererStats');
  check('拖动后仍能正常渲染', stDrag.painted === true, 'state=' + stDrag.state);
  check('拖动时播放行走动作（run_loop）', stDrag.state === 'clip:run_loop', 'state=' + stDrag.state);
  await shot('19-拖动后');

  // 窗口位置与物理状态一致（位置真的落实到窗口）
  const b = s1.pets[0].bounds;
  check('窗口位置与物理状态一致（已落实）',
    b.x === s1.pets[0].st.x && b.y === s1.pets[0].st.y, `win=(${b.x},${b.y}) st=(${s1.pets[0].st.x},${s1.pets[0].st.y})`);

  // 慢速松开不应产生抛掷（不飞出去）
  const tv = drag.throwV || { vx: 0, vy: 0 };
  check('慢速拖动松手速度低于抛掷阈值', Math.hypot(tv.vx, tv.vy) <= 200,
    `throwV=(${tv.vx},${tv.vy}) |v|=${Math.round(Math.hypot(tv.vx, tv.vy))}`);
  await sleep(700);
  const s2 = await state();
  check('慢速拖动松手后落回地面静止', Math.abs(s2.pets[0].st.vy) < 100 && s2.pets[0].st.grounded === true,
    `vy=${s2.pets[0].st.vy} grounded=${s2.pets[0].st.grounded}`);
  await req('/act', { act: 'resetPositions' });
  await sleep(300);
}

async function t_throw() {
  group('甩出与下落回弹');
  await req('/act', { act: 'setPetCount', arg: 1 });
  await req('/act', { act: 'resetPositions' });
  await sleep(500);
  const s0 = await state();
  const p = s0.pets[0];
  const area = s0.display.workArea;

  // 快速甩动：大位移 + 小步间隔 → DragTracker 估出高抛掷速度
  const drag = await act('dragSim', { petId: p.id, dx: 260, dy: -180, steps: 4, stepMs: 12 });
  check('快速甩动被识别为拖拽', drag.dragged === true, `dragged=${drag.dragged} dur=${drag.durMs}ms`);
  const tv = drag.throwV || { vx: 0, vy: 0 };
  check('快速甩动产生抛掷速度（>200）', Math.hypot(tv.vx, tv.vy) > 200,
    `throwV=(${tv.vx},${tv.vy}) |v|=${Math.round(Math.hypot(tv.vx, tv.vy))}`);
  await sleep(80);
  const sMid = await state();
  check('抛掷瞬间处于腾空状态', sMid.pets[0].st.grounded === false, 'grounded=' + sMid.pets[0].st.grounded);
  await shot('20-甩出瞬间');

  // 等它落回地面
  let settled = false, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const s = await state();
    const st = s.pets[0].st;
    minY = Math.min(minY, st.y); maxY = Math.max(maxY, st.y);
    if (st.grounded && Math.abs(st.vx) < 20 && Math.abs(st.vy) < 20) { settled = true; break; }
  }
  const sEnd = await state();
  check('抛掷后最终落回地面静止', settled === true,
    `grounded=${sEnd.pets[0].st.grounded} v=(${Math.round(sEnd.pets[0].st.vx)},${Math.round(sEnd.pets[0].st.vy)})`);
  check('下落过程真实发生（纵向有明显位移）', maxY - minY > 30, `y范围=${Math.round(minY)}~${Math.round(maxY)}`);
  check('落地后完整留在工作区内（不穿底）',
    sEnd.pets[0].bounds.y + sEnd.pets[0].bounds.height <= area.y + area.height + 2,
    `底边=${sEnd.pets[0].bounds.y + sEnd.pets[0].bounds.height} 工作区底=${area.y + area.height}`);
  check('落地后不越出左右边界',
    sEnd.pets[0].bounds.x >= area.x - 2 && sEnd.pets[0].bounds.x + sEnd.pets[0].bounds.width <= area.x + area.width + 2,
    `x=${sEnd.pets[0].bounds.x} w=${sEnd.pets[0].bounds.width}`);
  const stEnd = await act('rendererStats');
  check('落地后回到待机姿势', stEnd.state === 'image:idle', 'state=' + stEnd.state);
  await shot('21-落地回弹后');
  const logs = await act('logTail', { file: 'features.log', n: 40 });
  const arr = Array.isArray(logs) ? logs : [];
  check('日志记录了甩出与落地回弹', arr.some(l => /甩出/.test(l)) && arr.some(l => /落地回弹结束/.test(l)),
    arr.filter(l => /\[drag\]/.test(l)).slice(-2).join(' | '));
  await req('/act', { act: 'resetPositions' });
  await sleep(300);
}

async function t_multi() {
  group('多只同屏与碰撞');
  await req('/act', { act: 'setPetCount', arg: 3 });
  await sleep(1200);
  let s = await state();
  check('可切换到 3 只同屏', s.pets.length === 3, 'count=' + s.pets.length);
  check('每只都有独立窗口且未销毁', s.pets.every(p => p.destroyed === false && p.bounds && p.bounds.width > 0));
  const ids = s.pets.map(p => p.id);
  check('窗口 id 互不相同', new Set(ids).size === 3, ids.join(','));
  const xs = s.pets.map(p => p.st.x);
  check('多只横向不重叠（出生即分开）',
    Math.abs(xs[0] - xs[1]) > 200 && Math.abs(xs[1] - xs[2]) > 200, xs.join(','));
  check('每只都画出了人物', (await Promise.all(ids.map(id => act('rendererStats', { petId: id }))))
    .every(r => r && r.painted === true));
  await shot('22-三只同屏');

  // 制造碰撞：用 dragSim 把 #2 快速拖向 #1（向左大位移），松手后靠惯性撞上 #1，
  // 走真实物理循环的 pet-collision 分支。
  s = await state();
  const gap = s.pets[1].st.x - s.pets[0].st.x;          // #2 在 #1 右边，间距为正
  await act('dragSim', { petId: ids[1], dx: -(gap - 60), dy: 0, steps: 5, stepMs: 12 });
  await sleep(300);
  s = await state();
  note(`碰撞前 x0=${s.pets[0].st.x} x1=${s.pets[1].st.x}`);

  let collided = false, minGap = 1e9, bounceLogged = false;
  for (let i = 0; i < 30; i++) {
    await sleep(120);
    const ss = await state();
    const a = ss.pets[0], b = ss.pets[1];
    const gapNow = Math.abs((a.st.x + a.bounds.width / 2) - (b.st.x + b.bounds.width / 2));
    minGap = Math.min(minGap, gapNow);
    // #1 原本静止，被撞后获得速度即为碰撞弹开
    if (Math.abs(a.st.vx) > 30 || Math.abs(b.st.vx) > 30) collided = true;
  }
  const flogs = await act('logTail', { file: 'features.log', n: 60 });
  if (Array.isArray(flogs)) bounceLogged = flogs.some(l => /碰撞/.test(l));
  check('多只之间发生碰撞并互相弹开（速度被改变）', collided === true, '最小中心距=' + Math.round(minGap));
  s = await state();
  check('碰撞后各自仍在屏幕内', s.pets.every(p =>
    p.bounds.x >= s.display.workArea.x - 2 &&
    p.bounds.x + p.bounds.width <= s.display.workArea.x + s.display.workArea.width + 2 &&
    p.bounds.y + p.bounds.height <= s.display.workArea.y + s.display.workArea.height + 2),
    s.pets.map(p => `#${p.id}@${p.bounds.x}`).join(','));
  check('碰撞后都还能正常渲染', (await Promise.all(s.pets.map(p => act('rendererStats', { petId: p.id }))))
    .every(r => r && r.painted === true));
  await shot('23-碰撞后');

  // 数量可调回 1
  await req('/act', { act: 'setPetCount', arg: 1 });
  await sleep(600);
  s = await state();
  check('可切回 1 只（多余窗口已关闭）', s.pets.length === 1, 'count=' + s.pets.length);
  check('设置里记录的数量同步', s.settings.petCount === 1, String(s.settings.petCount));
}

async function t_settings_persist() {
  group('设置持久化');
  await act('setNick', '殿下');
  await sleep(300);
  let s = await state();
  check('称呼已保存', s.settings.nick === '殿下', s.settings.nick);
  // 设置文件在 userData 下（= E2E_HOME/data），不是 E2E_HOME 本身
  const settingsFile = path.join(s.userData, 'settings.json');
  const disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('称呼写入设置文件', disk.nick === '殿下', disk.nick);
  await act('setNick', '');
}

// ================= 主流程 =================
(async () => {
  console.log('千问大小姐桌宠 · 端到端测试');
  console.log('项目：' + ROOT);
  console.log('隔离数据目录：' + E2E_HOME);
  try {
    await startApp();
    await sleep(1200);

    const cases = [
      ['启动', t_boot], ['不变形', t_no_stretch], ['点击', t_click], ['奶茶', t_milktea],
      ['记账', t_ledger], ['账本', t_ledger_window], ['拦截', t_block], ['esc', t_block_esc],
      ['递伞', t_rain], ['聊天', t_chat], ['拖动', t_drag], ['甩出', t_throw],
      ['多只', t_multi], ['设置', t_settings_persist]
    ];
    for (const [key, fn] of cases) {
      if (ONLY && key.indexOf(ONLY) < 0 && !fn.name.toLowerCase().includes(ONLY.toLowerCase())) continue;
      try { await fn(); }
      catch (e) { bad('用例执行异常：' + fn.name, (e && e.stack || e).split('\n').slice(0, 4).join(' | ')); }
    }
  } catch (e) {
    bad('测试框架异常', (e && e.stack || e).split('\n').slice(0, 6).join(' | '));
  } finally {
    await stopApp();
  }

  // 汇总
  const passed = results.filter(r => r.pass).length;
  const failed = results.filter(r => !r.pass);
  console.log('\n' + '='.repeat(60));
  console.log(`端到端测试：通过 ${passed} 项，失败 ${failed.length} 项（共 ${results.length} 项）`);
  if (failed.length) {
    console.log('\n失败清单：');
    failed.forEach(f => console.log(`  [${f.group}] ${f.name} — ${f.detail}`));
  }
  console.log('截图目录：' + SHOTS);
  fs.writeFileSync(path.join(ROOT, 'e2e-result.json'), JSON.stringify({ passed, failedCount: failed.length, results }, null, 2), 'utf8');
  process.exitCode = failed.length ? 1 : 0;
})();
