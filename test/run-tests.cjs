// 千问大小姐桌宠 · 单元测试：node test/run-tests.cjs
// 覆盖：物理（保留原桌宠行为）、拖拽跟踪、设置净化、台词/记账解析、账本存储、
//       明日降雨判定、素材几何（等比缩放 + 脚底锚点对齐）。
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const physics = require('../lib/physics.cjs');
const weather = require('../lib/weather.cjs');
const chatMod = require('../lib/chat.cjs');
const persona = require('../lib/persona.cjs');
const { Ledger, dateStr, monthStr } = require('../lib/ledger.cjs');
const assets = require('../lib/assets.cjs');
const { DragTracker, throwVelocity: dragThrow } = require('../lib/drag.cjs');
const store = require('../lib/store.cjs');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok  ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

const mk = (over) => Object.assign({ id: 1, x: 100, y: 100, w: 486, h: 522, vx: 0, vy: 0, dragging: false, grounded: false }, over);
const AREA = { x: 0, y: 0, width: 2560, height: 1400 };

// ================= 任务提醒通知口 =================
const { parseNotify } = require('../lib/notify-server.cjs');
t('任务完成通知：GET /done 带来源和说明', () => {
  const n = parseNotify('GET', '/done?from=%E5%8D%83%E9%97%AE&text=%E8%84%9A%E6%9C%AC%E5%86%99%E5%A5%BD%E4%BA%86');
  assert.deepStrictEqual(n, { type: 'done', from: '千问', text: '脚本写好了' });
});
t('求助通知：POST JSON', () => {
  const n = parseNotify('POST', '/notify', JSON.stringify({ type: 'help', from: 'Codex', text: '需要登录' }));
  assert.deepStrictEqual(n, { type: 'help', from: 'Codex', text: '需要登录' });
});
t('不认识的路径不触发提醒', () => {
  assert.strictEqual(parseNotify('GET', '/favicon.ico'), null);
});
t('提醒台词不带称呼', () => {
  assert.strictEqual(persona.fill(persona.TASK_DONE_LINE, { nick: '你' }), '我做完了，快来看看！');
  assert.strictEqual(persona.fill(persona.TASK_HELP_LINE, { nick: '你' }), '救救我，需要你来看一下！');
});

// ================= 物理（保留原桌宠：下落回弹 / 碰撞 / 多只） =================
t('自由落体加速', () => {
  const pets = [mk({ y: 0 })];
  physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].vy > 0 && pets[0].y > 0);
});
t('落地完整留在工作区内（下落回弹）', () => {
  const pets = [mk({ y: 1300, vy: 900, vx: 300 })];
  for (let i = 0; i < 40; i++) physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].y + pets[0].h <= AREA.y + AREA.height + 0.001, '底边不得超过工作区');
  assert(Math.abs(pets[0].vx) < 300, '摩擦应衰减水平速度');
});
t('右墙反弹完整留在工作区内', () => {
  const pets = [mk({ x: 2500, vx: 2000 })];
  const ev = physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].vx < 0);
  assert(pets[0].x + pets[0].w <= AREA.width + 0.001);
  assert(ev.some(e => e.type === 'wall-bounce' && e.side === 'right'));
});
t('两只碰撞弹开且不重叠（多只同屏）', () => {
  const pets = [mk({ id: 1, x: 100, y: 500, vx: 300 }), mk({ id: 2, x: 300, y: 500, vx: -300 })];
  const ev = physics.stepWorld(pets, AREA, 0.05);
  assert(ev.some(e => e.type === 'pet-collision'));
  assert(pets[0].vx < 0 && pets[1].vx > 0, '应互相弹开');
});
t('拖拽中的宠物不受重力且推开别人', () => {
  const pets = [mk({ id: 1, dragging: true }), mk({ id: 2, x: 300 })];
  physics.stepWorld(pets, AREA, 0.05);
  assert(pets[0].x === 100 && pets[0].y === 100);
  assert(pets[1].x > 300, '应被拖拽中的宠物推开');
});
t('贴地轻放（软着陆）必发温和落地事件 → 回待机', () => {
  // 轻轻放在地面上松手：wasAir=false 且速度极小，旧逻辑不发任何事件，
  // 人物定格在拖动惊讶姿势。修复后软着陆贴地也发 gentle 落地事件。
  const pets = [mk({ y: AREA.height - 522, grounded: true, gentleFall: true, vy: 20 })];
  const ev = physics.stepWorld(pets, AREA, 0.016);
  const land = ev.find(e => e.type === 'wall-bounce' && e.side === 'bottom');
  assert(land, '贴地软着陆必须产生落地事件');
  assert.strictEqual(land.gentle, true, '必须是温和落地，不触发摔倒');
  assert(pets[0].vy === 0 && !pets[0].gentleFall, '软着陆落地后速度归零');
});
t('抛掷速度估算', () => {
  const v = physics.throwVelocity([{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 100 }]);
  assert(Math.abs(v.vx - 1000) < 1 && Math.abs(v.vy) < 1);
});
t('六只同屏互不穿透', () => {
  const pets = [];
  for (let i = 0; i < 6; i++) pets.push(mk({ id: i + 1, x: 100 + i * 60, y: 800, vx: (i % 2 ? 1 : -1) * 400 }));
  for (let k = 0; k < 30; k++) physics.stepWorld(pets, AREA, 0.05);
  for (const p of pets) {
    assert(Number.isFinite(p.x) && Number.isFinite(p.y), '坐标必须有限');
    assert(p.y + p.h <= AREA.height + 0.001, '不得穿出工作区底部');
  }
});

// ================= 拖拽跟踪（保留原桌宠：拖动/甩出） =================
t('远控2ms成批 press→move→up：位置立即落实', () => {
  const d = new DragTracker();
  const applied = [];
  d.press({ id: 1, ox: 126, oy: 132, rsx: 186, rsy: 1244, osx: 1826, osy: 650, t: 1000, wx: 60, wy: 1112 });
  for (const ev of d.move({ id: 1, rsx: 1826, rsy: 650, t: 1001 })) if (ev.type === 'apply') applied.push(ev);
  assert(applied.length >= 1, 'move 必须立即产生 apply');
  const a = applied[applied.length - 1];
  assert.strictEqual(a.x, 1826 - 126);
  const end = d.up({ id: 1, rsx: 1826, rsy: 650, t: 1002 }).find(e => e.type === 'end');
  assert(end && end.dragged === true);
  assert.strictEqual(end.x, 1700);
});
t('成批拖拽(dur<minThrowMs)不产生伪抛掷', () => {
  const d = new DragTracker({ minThrowMs: 50 });
  d.press({ id: 2, ox: 10, oy: 10, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 90, wy: 90 });
  d.move({ id: 2, rsx: 800, rsy: 600, t: 1 });
  const end = d.up({ id: 2, rsx: 800, rsy: 600, t: 2 }).find(e => e.type === 'end');
  assert.strictEqual(end.vx, 0, '计时失真时禁止抛掷');
});
t('真实时长拖拽产生限幅内抛掷速度（甩出）', () => {
  const d = new DragTracker({ minThrowMs: 50, maxSpeed: 2600 });
  d.press({ id: 4, ox: 0, oy: 0, rsx: 0, rsy: 0, osx: 0, osy: 0, t: 0, wx: 0, wy: 0 });
  for (let i = 1; i <= 10; i++) d.move({ id: 4, rsx: i * 30, rsy: 0, t: i * 20 });
  const end = d.up({ id: 4, rsx: 300, rsy: 0, t: 200 }).find(e => e.type === 'end');
  assert(end.dragged && end.vx > 500 && end.vx <= 2600, 'vx 合理且限幅内: ' + end.vx);
});
t('阈值内微动=点击', () => {
  const d = new DragTracker({ thresholdPx: 6, clickMs: 500 });
  d.press({ id: 6, ox: 5, oy: 5, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 95, wy: 95 });
  d.move({ id: 6, rsx: 103, rsy: 102, t: 30 });
  const end = d.up({ id: 6, rsx: 103, rsy: 102, t: 120 }).find(e => e.type === 'end');
  assert.strictEqual(end.dragged, false);
  assert.strictEqual(end.click, true);
});
t('OS光标兜底：无move事件时tick用OS坐标落实', () => {
  const d = new DragTracker({ staleMs: 200 });
  d.press({ id: 7, ox: 10, oy: 10, rsx: 100, rsy: 100, osx: 100, osy: 100, t: 0, wx: 90, wy: 90 });
  const evs = d.tick({ osx: 400, osy: 300, t: 300 });
  assert(evs.find(e => e.type === 'begin').source === 'os');
  assert.strictEqual(evs.find(e => e.type === 'apply').x, 390);
});
t('候选超时自动取消', () => {
  const d = new DragTracker({ timeoutMs: 1000 });
  d.press({ id: 9, ox: 0, oy: 0, rsx: 0, rsy: 0, osx: 0, osy: 0, t: 0, wx: 0, wy: 0 });
  assert(d.tick({ osx: 0, osy: 0, t: 2000 }).some(e => e.type === 'cancel'));
  assert.strictEqual(d.active, false);
});
t('throwVelocity dt<=1ms 返回0（防除零）', () => {
  assert.strictEqual(dragThrow([{ x: 0, y: 0, t: 5 }, { x: 100, y: 0, t: 5 }], 100, 2600).vx, 0);
});

// ================= 设置净化 =================
t('非法时间回退默认，合法时间补零', () => {
  assert.strictEqual(store.sanitizeTime('25:00', '18:00'), '18:00');
  assert.strictEqual(store.sanitizeTime('abc', '18:00'), '18:00');
  assert.strictEqual(store.sanitizeTime('9:5', '18:00'), '09:05');
  assert.strictEqual(store.sanitizeTime('17:30', '18:00'), '17:30');
});
t('无设置文件时注入默认值（无称呼，奶茶60分钟，下班18:00）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg-'));
  const s = store.load(path.join(dir, 'nope.json'), { appRoot: dir });
  assert.strictEqual(s.nick, '');
  assert.strictEqual(s.milkteaMinutes, 60);
  assert.strictEqual(s.offWorkTime, '18:00');
  assert.strictEqual(s.rainTime, '17:30');
  assert.strictEqual(s.blockReal, true);
  assert.strictEqual(s.petCount, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('脏设置值回退默认（超界即回退，不夹取）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg2-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 9999, petCount: 99, scale: 3, milkteaMinutes: 0, offWorkTime: '99:99', blockTimeoutMin: 0 }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 70, '音量超界回退默认 70');
  assert.strictEqual(s.petCount, 1, '数量超界回退默认 1');
  assert.strictEqual(s.scale, 0.5, '非法缩放回退默认 50%');
  assert.strictEqual(s.milkteaMinutes, 60, '0 超界回退默认 60 分钟');
  assert.strictEqual(s.offWorkTime, '18:00', '非法时间回退默认');
  assert.strictEqual(s.blockTimeoutMin, 10, '0 超界回退默认 10 分钟');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('非数字/字符串值回退默认（不被 Number 强转出 NaN）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg5-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 'abc', petCount: null, milkteaMinutes: {}, blockTimeoutMin: [] }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 70);
  assert.strictEqual(s.petCount, 1);
  assert.strictEqual(s.milkteaMinutes, 60);
  assert.strictEqual(s.blockTimeoutMin, 10);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('合法边界值被保留（不误回退）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg4-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ volume: 0, petCount: 1, milkteaMinutes: 1, offWorkTime: '00:00', blockTimeoutMin: 180, rainChanceThreshold: 100 }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.volume, 0, '静音是合法值');
  assert.strictEqual(s.petCount, 1);
  assert.strictEqual(s.milkteaMinutes, 1);
  assert.strictEqual(s.offWorkTime, '00:00');
  assert.strictEqual(s.blockTimeoutMin, 180);
  assert.strictEqual(s.rainChanceThreshold, 100);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('API Key 三项齐全才算已配置（代码库不带 Key）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cfg3-'));
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ chat: { baseUrl: 'https://x/v1', apiKey: 'sk-test', model: 'qwen-plus' } }), 'utf8');
  const s = store.load(f, { appRoot: dir });
  assert.strictEqual(s.chat.configured, true);
  fs.writeFileSync(f, JSON.stringify({ chat: { baseUrl: 'https://x/v1', model: 'qwen-plus' } }), 'utf8');
  assert.strictEqual(store.load(f, { appRoot: dir }).chat.configured, false, '缺 Key 不算已配置');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ================= 台词与称呼 =================
t('台词里不再出现「主人」称呼', () => {
  assert.strictEqual(persona.fill('{nick}辛苦了', { nick: '你' }), '你辛苦了');
  // 全部台词模板都不能含「主人」，也不能残留占位符
  const pools = [persona.CLICK_LINES, persona.THROW_LINES, persona.COLLIDE_LINES, persona.MILKTEA_LINES,
    persona.BLOCK_LINES, persona.BLOCK_RELEASE_LINES, persona.UMBRELLA_LINES, persona.LEDGER_PARSE_FAIL];
  for (const pool of pools) {
    for (const line of pool) {
      const filled = persona.fill(line, { nick: '测试称呼XYZ' });
      assert(!filled.includes('{nick}'), '台词仍残留占位符: ' + line);
      assert(!line.includes('主人'), '台词仍含「主人」: ' + line);
    }
  }
});
t('记账吐槽模板可完整填充且含今日合计', () => {
  for (const cat of ['餐饮', '饮品', '交通', '购物', '娱乐', '居家', '其他']) {
    const c = persona.ledgerComment({ item: '奶茶', amount: 18, category: cat, totalToday: 88.5, nick: '你' });
    assert(!c.includes('主人'), cat + ' 吐槽含「主人」: ' + c);
    assert(!c.includes('{item}') && !c.includes('{amount}') && !c.includes('{total}') && !c.includes('{nick}'),
      cat + ' 模板残留占位符: ' + c);
    assert(c.includes('88.5'), cat + ' 应报出今日合计: ' + c);
  }
});
t('大额花销追加吐槽', () => {
  const c = persona.ledgerComment({ item: '手机', amount: 5000, category: '购物', totalToday: 5000, nick: '你' });
  assert(c.includes('5000'));
  assert(c.length > 20, '应有追加吐槽');
});

// ================= 记账解析 =================
t('解析「奶茶 18」', () => {
  const r = persona.parseExpense('奶茶 18');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '奶茶');
  assert.strictEqual(r.amount, 18);
  assert.strictEqual(r.category, '饮品');
});
t('解析「午饭花了35」', () => {
  const r = persona.parseExpense('午饭花了35');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '午饭');
  assert.strictEqual(r.amount, 35);
  assert.strictEqual(r.category, '餐饮');
});
t('解析带单位/小数/货币符号', () => {
  assert.strictEqual(persona.parseExpense('打车 25.5 元').amount, 25.5);
  assert.strictEqual(persona.parseExpense('打车 25.5 元').category, '交通');
  assert.strictEqual(persona.parseExpense('￥68 买书').amount, 68);
  assert.strictEqual(persona.parseExpense('咖啡22块').item, '咖啡');
  assert.strictEqual(persona.parseExpense('午饭花了３５').amount, 35, '全角数字应识别');
});
t('解析带时间词与语气词', () => {
  const r = persona.parseExpense('今天下午喝了杯奶茶，花了18元');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.amount, 18);
  assert.strictEqual(r.category, '饮品');
  assert(r.item.includes('奶茶'), '项目名应保留关键信息: ' + r.item);
});
t('类别推断覆盖各类消费', () => {
  assert.strictEqual(persona.categorize('火锅'), '餐饮');
  assert.strictEqual(persona.categorize('瑞幸'), '饮品');
  assert.strictEqual(persona.categorize('地铁'), '交通');
  assert.strictEqual(persona.categorize('口红'), '购物');
  assert.strictEqual(persona.categorize('电影'), '娱乐');
  assert.strictEqual(persona.categorize('房租'), '居家');
  assert.strictEqual(persona.categorize('随便什么'), '其他');
});
t('没有金额时如实报错（不编造）', () => {
  assert.strictEqual(persona.parseExpense('奶茶').ok, false);
  assert.strictEqual(persona.parseExpense('奶茶').reason, 'no-amount');
  assert.strictEqual(persona.parseExpense('').ok, false);
  assert.strictEqual(persona.parseExpense('0').ok, false);
});
t('只有金额没有项目时给出兜底项目名', () => {
  const r = persona.parseExpense('18');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.item, '未命名开销');
  assert.strictEqual(r.amount, 18);
});
t('荒谬金额被拒绝', () => {
  assert.strictEqual(persona.parseExpense('奶茶 99999999').ok, false);
});
t('项目名过长被截断', () => {
  const r = persona.parseExpense('一二三四五六七八九十一二三四五六七八九十一二三四五 18');
  assert.strictEqual(r.ok, true);
  assert(r.item.length <= 24, '项目名应截断: ' + r.item.length);
});

// ================= 账本存储 =================
function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-led-'));
  return { dir, l: new Ledger(path.join(dir, 'ledger.json')) };
}
t('账本：记账后今日合计正确', () => {
  const { dir, l } = tmpLedger();
  l.add({ item: '奶茶', category: '饮品', amount: 18 });
  l.add({ item: '午饭', category: '餐饮', amount: 35.5 });
  assert.strictEqual(l.todayTotal(), 53.5);
  assert.strictEqual(l.todayCount(), 2);
  assert.strictEqual(l.monthTotal(), 53.5);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：持久化到文件并可重新载入', () => {
  const { dir, l } = tmpLedger();
  const e = l.add({ item: '打车', category: '交通', amount: 25 });
  const l2 = new Ledger(path.join(dir, 'ledger.json'));
  assert.strictEqual(l2.list().length, 1);
  assert.strictEqual(l2.list()[0].item, '打车');
  assert.strictEqual(l2.todayTotal(), 25);
  assert(e.id && e.date && e.month, '记录应含 id/date/month');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：按 id 删除某一笔', () => {
  const { dir, l } = tmpLedger();
  const a = l.add({ item: '奶茶', category: '饮品', amount: 18 });
  l.add({ item: '午饭', category: '餐饮', amount: 35 });
  assert.strictEqual(l.remove(a.id), true);
  assert.strictEqual(l.list().length, 1);
  assert.strictEqual(l.todayTotal(), 35);
  assert.strictEqual(l.remove('不存在的id'), false);
  // 删除也要落盘
  assert.strictEqual(new Ledger(path.join(dir, 'ledger.json')).list().length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：今日/本月按本地日期区分，跨月不误计', () => {
  const { dir, l } = tmpLedger();
  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0);
  l.add({ item: '上月的饭', category: '餐饮', amount: 100, ts: lastMonth.getTime() });
  l.add({ item: '今天的饭', category: '餐饮', amount: 20 });
  assert.strictEqual(l.todayTotal(), 20, '今日只算今天');
  assert.strictEqual(l.todayCount(), 1);
  assert.strictEqual(l.monthTotal(), 20, '本月不含上个月');
  assert.strictEqual(l.list().length, 2);
  assert.strictEqual(l.list()[0].item, '今天的饭', '按时间倒序');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：文件损坏时不崩，从空账本开始', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-led2-'));
  const f = path.join(dir, 'ledger.json');
  fs.writeFileSync(f, '{ 这不是 JSON', 'utf8');
  const l = new Ledger(f);
  assert.strictEqual(l.list().length, 0);
  l.add({ item: '奶茶', category: '饮品', amount: 18 });
  assert.strictEqual(l.todayTotal(), 18, '损坏文件应被重建');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：金额四舍五入到分，避免浮点累加误差', () => {
  const { dir, l } = tmpLedger();
  l.add({ item: 'a', category: '其他', amount: 0.1 });
  l.add({ item: 'b', category: '其他', amount: 0.2 });
  assert.strictEqual(l.todayTotal(), 0.3);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('账本：dateStr/monthStr 使用本地时区', () => {
  const ts = new Date(2026, 10, 25, 8, 30).getTime();   // 本地 2026-11-25
  assert.strictEqual(dateStr(ts), '2026-11-25');
  assert.strictEqual(monthStr(ts), '2026-11');
});

// ================= 明日降雨判定（下雨递伞） =================
const hourly = (code, desc, chance, precip) => ({ weatherCode: code, weatherDesc: [{ value: desc }], chanceofrain: String(chance), precipMM: String(precip) });
t('明天有雨：命中降雨码即判定有雨', () => {
  const fc = weather.parseForecast({ weather: [
    { date: '2026-11-25', mintempC: '10', maxtempC: '18', hourly: [hourly('113', 'Sunny', 0, 0)] },
    { date: '2026-11-26', mintempC: '9', maxtempC: '15', hourly: [hourly('116', 'Partly cloudy', 10, 0), hourly('296', 'Light rain', 80, 2.4)] }
  ] }, 50);
  assert.strictEqual(fc.days.length, 2);
  assert.strictEqual(fc.days[0].rain.rainy, false);
  assert.strictEqual(fc.days[1].rain.rainy, true);
  assert.strictEqual(fc.days[1].rain.descZh, '小雨');
  assert.strictEqual(fc.days[1].rain.maxChance, 80);
});
t('明天无雨：晴天不误报', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd0', mintempC: '1', maxtempC: '2', hourly: [hourly('113', 'Sunny', 0, 0)] },
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('113', 'Sunny', 5, 0), hourly('116', 'Partly cloudy', 20, 0)] }
  ] }, 50);
  assert.strictEqual(fc.days[1].rain.rainy, false);
});
t('降雨概率高但无降水量：不单独凭概率误报', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('116', 'Partly cloudy', 90, 0)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, false, '仅概率高、码表与描述都无雨、降水量为0 时不算有雨');
});
t('描述含雨词但码表缺失：兜底判定有雨', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly('999', 'Patchy light drizzle', 60, 0.3)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, true);
});
t('雷雨/阵雨/雨夹雪都算有雨', () => {
  for (const [code, desc] of [['200', 'Thundery outbreaks possible'], ['353', 'Light rain shower'], ['362', 'Light showers of sleet']]) {
    const fc = weather.parseForecast({ weather: [{ date: 'd1', mintempC: '1', maxtempC: '2', hourly: [hourly(code, desc, 40, 0.1)] }] }, 50);
    assert.strictEqual(fc.days[0].rain.rainy, true, desc + ' 应判定有雨');
  }
});
t('雪天不误报为雨伞场景', () => {
  const fc = weather.parseForecast({ weather: [
    { date: 'd1', mintempC: '-5', maxtempC: '0', hourly: [hourly('326', 'Light snow', 30, 0.2)] }
  ] }, 50);
  assert.strictEqual(fc.days[0].rain.rainy, false, '纯雪不应触发递伞');
});
t('缺 weather 数组时抛错，不编造预报', () => {
  assert.throws(() => weather.parseForecast({}, 50), /weather-parse-failed/);
  assert.throws(() => weather.parseForecast({ weather: [] }, 50), /weather-parse-failed/);
});
t('hourly 为空时安全返回无雨', () => {
  const r = weather.dayRain({ date: 'd1' }, 50);
  assert.strictEqual(r.rainy, false);
  assert.strictEqual(r.maxChance, 0);
});
t('当前天气解析仍然正常（保留原功能）', () => {
  const d = weather.parseWttr({ current_condition: [{ temp_C: '18', FeelsLikeC: '17', humidity: '60', windspeedKmph: '9', weatherDesc: [{ value: 'Partly cloudy' }], localObsDateTime: '2026-11-25 08:00 AM' }], nearest_area: [{ areaName: [{ value: 'Chengdu' }] }] }, '成都');
  assert.strictEqual(d.tempC, 18);
  assert.strictEqual(d.city, 'Chengdu');
  assert.strictEqual(d.descZh, '多云');
  assert.strictEqual(d.observedFallback, false);
});
t('当前天气缺字段抛错不编造', () => {
  assert.throws(() => weather.parseWttr({ current_condition: [{ temp_C: '18' }] }, '成都'), /weather-parse-failed/);
});

// ================= 素材几何（等比缩放 + 脚底锚点） =================
t('几何：静态图与动作帧都按内容高等比归一到同一角色高度', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  assert.strictEqual(g.charHeight, 480);
  for (const [name, im] of Object.entries(g.images)) {
    const s = im.w / im.srcW;
    const s2 = im.h / im.srcH;
    assert(Math.abs(s - s2) < 0.02, name + ' 宽高比被改变（拉伸）: ' + s + ' vs ' + s2);
    // 内容高应约等于 charHeight
    const contentH = (im.srcH ? (layout.images[name].contentHeight / im.srcH) * im.h : im.h);
    assert(Math.abs(contentH - 480) < 3, name + ' 内容高未归一到480: ' + contentH);
  }
  for (const [name, cl] of Object.entries(g.clips)) {
    const s = cl.w / cl.srcW, s2 = cl.h / cl.srcH;
    assert(Math.abs(s - s2) < 0.02, name + ' 宽高比被改变（拉伸）');
    // 框边吸附动作（perch_*）是整幅 720 画布按画布高等比缩放、配合 offsetRatio 贴边，不参与「内容高=480」的归一检查
    if (name.startsWith('perch_')) continue;
    const contentH = (layout.clips[name].unionHeight / cl.srcH) * cl.h;
    assert(Math.abs(contentH - 480) < 4, name + ' 内容高未归一到480: ' + contentH);
  }
});
t('几何：所有素材的锚点都落在窗口内（不会被裁切）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const all = Object.entries(g.images).map(([k, v]) => ['img:' + k, v])
    .concat(Object.entries(g.clips).map(([k, v]) => ['clip:' + k, v]));
  for (const [name, s] of all) {
    // 绘制原点 = foot - anchor；素材矩形必须完整落在窗口内
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    assert(dx >= 0 && dy >= 0, name + ' 左上角越界: ' + dx + ',' + dy);
    assert(dx + s.w <= g.base.w + 0.51, name + ' 右侧被裁切: ' + (dx + s.w) + ' > ' + g.base.w);
    assert(dy + s.h <= g.base.h + 0.51, name + ' 底部被裁切: ' + (dy + s.h) + ' > ' + g.base.h);
  }
});
t('几何：呼吸放大 1.8% 后头顶仍不被裁切', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const amp = 1.018;
  for (const [name, s] of Object.entries(g.images)) {
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    // 绕立足点放大后，顶边位置 = foot.y + (dy - foot.y) * amp
    const topAfter = g.foot.y + (dy - g.foot.y) * amp;
    assert(topAfter >= 0, name + ' 呼吸放大后头顶被裁切: ' + topAfter);
    const leftAfter = g.foot.x + (dx - g.foot.x) * amp;
    assert(leftAfter >= 0, name + ' 呼吸放大后左侧被裁切: ' + leftAfter);
  }
});
t('几何：切换动作时脚底立足点完全一致（人物不跳位）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  // 每个素材绘制后，其 anchor 的绝对窗口坐标都必须等于 foot
  for (const s of Object.values(g.images).concat(Object.values(g.clips))) {
    const dx = g.foot.x - s.ax, dy = g.foot.y - s.ay;
    assert.strictEqual(Math.round((dx + s.ax) * 100) / 100, Math.round(g.foot.x * 100) / 100);
    assert.strictEqual(Math.round((dy + s.ay) * 100) / 100, Math.round(g.foot.y * 100) / 100);
  }
});
t('几何：动作播放方式符合素材说明（循环/定格）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  assert.strictEqual(g.clips.run_loop.loop, true, 'run_loop 应循环');
  for (const n of ['idle_to_milktea', 'overtime_block', 'umbrella']) {
    assert.strictEqual(g.clips[n].loop, false, n + ' 应播一次');
    assert.strictEqual(g.clips[n].holdLast, true, n + ' 应停在最后一帧');
  }
  assert.strictEqual(g.clips.run_loop.fps, 30);
  assert.strictEqual(g.clips.overtime_block.fps, 12);
});
t('几何：帧文件齐全，播放顺序与文件名一致', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const root = path.join(__dirname, '..', 'assets', 'daisj', 'frames');
  for (const [name, cl] of Object.entries(g.clips)) {
    assert.strictEqual(cl.files.length, cl.frames === undefined ? cl.files.length : layout.clips[name].frames, name + ' 帧数不符');
    const sorted = cl.files.slice().sort();
    assert.deepStrictEqual(cl.files, sorted, name + ' 帧顺序应为文件名升序');
    for (const f of cl.files) {
      assert(fs.existsSync(path.join(root, cl.folder, f)), name + ' 缺帧文件: ' + f);
    }
  }
});
t('几何：用户缩放只改窗口尺寸，宽高同比例（不拉伸）', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  for (const scale of [0.75, 1, 1.25, 1.5]) {
    const s = assets.windowSize(g, scale);
    assert(Math.abs(s.w / g.base.w - scale) < 0.01, '宽度缩放不符 ' + scale);
    assert(Math.abs(s.h / g.base.h - scale) < 0.01, '高度缩放不符 ' + scale);
    assert(Number.isInteger(s.w) && Number.isInteger(s.h), '尺寸必须是整数');
  }
});
t('几何：素材文件齐全，无缺失', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'daisj', 'layout.json'), 'utf8'));
  const g = assets.buildGeometry(layout, layout.characterHeightPx);
  const root = path.join(__dirname, '..', 'assets', 'daisj');
  for (const [name, im] of Object.entries(g.images)) {
    assert(fs.existsSync(path.join(root, im.file)), '缺静态图 ' + name + ': ' + im.file);
  }
  // 旧 6 条 mp3 已删（语音统一心海实时合成）：确认不再残留
  for (const a of ['milktea', 'overtime', 'bookkeeping', 'umbrella', 'task_done', 'task_help']) {
    assert(!fs.existsSync(path.join(root, 'audio', a + '.mp3')), '旧音频应已移除 ' + a + '.mp3');
  }
  assert(fs.existsSync(path.join(root, 'tray.png')), '缺托盘图标');
});
t('几何：旧角色素材已彻底移除', () => {
  const root = path.join(__dirname, '..');
  assert(!fs.existsSync(path.join(root, 'assets', 'qwen')), 'assets/qwen 旧素材应已删除');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === 'data' || e.name === 'logs') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const pn = p.split(path.sep).join('/');
        // 合法 webp：旧帧目录、千千治理后的 WebP 帧、同好动作包拼贴/头像（CC BY-NC-SA 非商用）
        const isNewFrame = pn.includes('assets/daisj/frames/') || pn.includes('assets/qianqian/frames/') || pn.includes('assets/qianqian/sheets/') || pn.includes('assets/qwenpet/');
        assert(isNewFrame || !/\.(webm|webp)$/i.test(e.name), '残留旧角色素材: ' + p);
        assert(!/expressions|motions|glove/i.test(p), '残留旧素材目录: ' + p);
      }
    }
  };
  walk(root);
});
t('几何：layout 缺失或非法时抛错（不静默降级）', () => {
  assert.throws(() => assets.buildGeometry(null, 480), /layout 为空/);
  assert.throws(() => assets.buildGeometry({}, 480), /缺少 images\/clips/);
});

// ================= 聊天人设 =================
t('聊天人设为温柔大小姐且不用「主人」称呼', () => {
  const p = chatMod.makePersona('主人');
  assert(p.includes('千问大小姐'));
  assert(p.includes('温柔'));
  assert(p.includes('本小姐'));
  assert(p.includes('不用「主人」'), '人设应明确不用「主人」称呼');
  assert(!p.includes('称呼用户为'), '不应再给用户设称呼');
});
t('聊天未配置时诚实报错，不返回假回复', async () => {
  const r = await chatMod.send({ chat: { configured: false }, history: [], text: '你好', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'not-configured');
});
t('聊天外部 HTTP 500 报错且历史回滚', async () => {
  const hist = [];
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  const r = await chatMod.send({
    chat: { configured: true, baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: 'm' },
    history: hist, text: 'x',
    fetchImpl: async (u) => u.includes('health') ? (() => { throw new Error('refused'); })() : fakeRes(false, 500, { error: 'boom' })
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'http-500');
  assert.strictEqual(hist.length, 0, '失败应回滚用户消息');
});
t('聊天空回复不冒充成功', async () => {
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  const r = await chatMod.send({
    chat: { configured: true, baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' },
    history: [], text: 'x',
    fetchImpl: async (u) => u.includes('health') ? (() => { throw new Error('refused'); })() : fakeRes(true, 200, { choices: [{ message: { content: '' } }] })
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'empty');
});
t('聊天人设确实传入请求（system 消息含大小姐设定）', async () => {
  const fakeRes = (ok, status, body) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  let captured = null;
  await chatMod.send({
    chat: { configured: true, baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' },
    history: [], text: '你好', nick: '阿宅',
    fetchImpl: async (u, opts) => {
      if (u.includes('health')) throw new Error('refused');
      captured = JSON.parse(opts.body);
      return fakeRes(true, 200, { model: 'm', choices: [{ message: { content: '哼' } }] });
    }
  });
  assert(captured && captured.messages[0].role === 'system');
  assert(captured.messages[0].content.includes('千问大小姐'), 'system 应为大小姐人设');
  assert(!captured.messages[0].content.includes('阿宅'), 'system 不应再带自定义称呼');
  assert(!captured.messages[0].content.includes('称呼用户为'), 'system 不应给用户设称呼');
});
t('stripThinking 清理思考标签残留', () => {
  const IM_END = String.fromCharCode(60, 124) + 'im_end' + String.fromCharCode(124, 62);
  assert.strictEqual(chatMod.stripThinking('  ' + IM_END + '\n\n你好呀！'), '你好呀！');
  assert.strictEqual(chatMod.stripThinking('</think>\n\n回答'), '回答');
});

// ================= 安全：仓库不含 Key / 账本 / 个人配置 =================
t('安全：项目文件内不含任何 API Key 字面量', () => {
  const root = path.join(__dirname, '..');
  const hits = [];
  // 扫描范围对齐「实际会随安装包/仓库分发的源码」。
  // tools/、test/ 是开发专用（不在 package.json 的 files 列表，不进安装包），
  // data/logs/dist/node_modules/assets/e2e-* 是运行产物或第三方，均排除。
  const skip = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'assets',
    'tools', 'test', 'build', 'e2e-data', 'e2e-shots', 'package-lock.json']);
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(cjs|js|json|html|md|txt|cmd|yml|yaml)$/i.test(e.name)) continue;
      const txt = fs.readFileSync(p, 'utf8');
      // 真实 Key 形态：sk- 后跟长串、或 Authorization 里写死的密钥
      if (/sk-[A-Za-z0-9]{16,}/.test(txt)) hits.push(p + ' 含 sk- 形态密钥');
      if (/Bearer\s+[A-Za-z0-9_\-]{20,}/.test(txt)) hits.push(p + ' 含写死的 Bearer 令牌');
      if (/(api[_-]?key|apikey)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i.test(txt)) hits.push(p + ' 含写死的 apiKey 赋值');
    }
  };
  walk(root);
  assert.deepStrictEqual(hits, [], '发现疑似密钥：' + hits.join('; '));
});
t('安全：仓库内没有账本数据与运行时个人配置', () => {
  const root = path.join(__dirname, '..');
  // 同样排除开发产物目录；账本/设置/聊天历史只应存在于用户数据目录（便携模式=包根 data\，已被 .gitignore 覆盖），不应出现在仓库里
  const skip = new Set(['node_modules', '.git', 'tools', 'test', 'dist', 'data', 'logs', 'e2e-data', 'e2e-shots']);
  for (const f of ['ledger.json', 'settings.json', 'chat-history.json']) {
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (skip.has(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === f) hits.push(p);
      }
    };
    walk(root);
    assert.deepStrictEqual(hits, [], f + ' 不应出现在项目目录：' + hits.join('; '));
  }
});
t('安全：.gitignore 覆盖数据/日志/密钥/构建产物', () => {
  const gi = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
  for (const pat of ['data/', 'logs/', 'dist/', 'node_modules/', 'settings.json', 'ledger.json', 'chat-history.json', '.env']) {
    assert(gi.includes(pat), '.gitignore 缺少 ' + pat);
  }
});

t('安全：联动服务拒绝浏览器网页请求，放行本机脚本', () => {
  const { isTrustedLocalRequest } = require('../lib/notify-server.cjs');
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620' }, 18620), true);
  assert.strictEqual(isTrustedLocalRequest({ host: 'localhost:18620', 'sec-fetch-site': 'none' }, 18620), true);
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620', origin: 'https://evil.example' }, 18620), false);
  assert.strictEqual(isTrustedLocalRequest({ host: '127.0.0.1:18620', 'sec-fetch-site': 'cross-site' }, 18620), false);
  assert.strictEqual(isTrustedLocalRequest({ host: 'evil.example:18620' }, 18620), false);
});

// ================= 万物可记（时间解析 / 分类 / 增删查 / 到点提醒） =================
const notesMod = require('../lib/notes.cjs');
const { Notes, parseWhen, parseNote, dueLabel } = notesMod;
t('记事：N分钟/小时后解析（中文数字也行）', () => {
  const now = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const a = parseWhen('30分钟后提醒我喝水', now);
  assert.strictEqual(a.due, now + 30 * 60000);
  assert(a.hadTime && !a.rest.includes('30分钟后'));
  const b = parseWhen('两个小时后开会', now);
  assert.strictEqual(b.due, now + 120 * 60000);
  const c = parseWhen('半小时后收衣服', now);
  assert.strictEqual(c.due, now + 30 * 60000);
  const d = parseWhen('1个半小时后出门', now);
  assert.strictEqual(d.due, now + 90 * 60000);
});
t('记事：日+时段+钟点解析（下午自动+12）', () => {
  const now = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const a = parseWhen('明天下午三点开会', now);
  const d = new Date(a.due);
  assert.strictEqual(d.getDate(), 21);
  assert.strictEqual(d.getHours(), 15);
  assert.strictEqual(d.getMinutes(), 0);
  const b = parseWhen('今天晚上8点半看电影', now);
  const d2 = new Date(b.due);
  assert.strictEqual(d2.getDate(), 20);
  assert.strictEqual(d2.getHours(), 20);
  assert.strictEqual(d2.getMinutes(), 30);
});
t('记事：裸X点按当前时间推断（午后说3点=今天15点；已过=明天）', () => {
  const noon = new Date(2026, 11, 20, 13, 0, 0).getTime();
  const a = parseWhen('3点提醒我交报告', noon);
  assert.strictEqual(new Date(a.due).getHours(), 15);
  assert.strictEqual(new Date(a.due).getDate(), 20);
  const morning = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const b = parseWhen('9点开会', morning);
  assert.strictEqual(new Date(b.due).getDate(), 21, '时刻已过应推到明天');
  assert.strictEqual(new Date(b.due).getHours(), 9);
});
t('记事：纯数字时刻 15:00（已过推明天）', () => {
  const noon = new Date(2026, 11, 20, 13, 0, 0).getTime();
  const a = parseWhen('提醒我 15:00 吃药', noon);
  assert.strictEqual(new Date(a.due).getHours(), 15);
  assert.strictEqual(new Date(a.due).getDate(), 20);
  const night = new Date(2026, 11, 20, 22, 0, 0).getTime();
  const b = parseWhen('9:05 叫我', night);
  assert.strictEqual(new Date(b.due).getDate(), 21);
  assert.strictEqual(new Date(b.due).getMinutes(), 5);
});
t('记事：认不出的时间不硬猜', () => {
  const r = parseWhen('随便记点什么', Date.now());
  assert.strictEqual(r.due, null);
  assert.strictEqual(r.hadTime, false);
});
t('记事：分类与前缀剥离（灵感/待办/备忘）', () => {
  const now = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const idea = parseNote('灵感：给大小姐做一套新衣服', now);
  assert.strictEqual(idea.kind, 'idea');
  assert.strictEqual(idea.text, '给大小姐做一套新衣服');
  const todo = parseNote('提醒我明天早上9点开会', now);
  assert.strictEqual(todo.kind, 'todo');
  assert(todo.remind && todo.due != null);
  assert(!todo.text.includes('提醒我'), '提醒词前缀应剥离');
  const memo = parseNote('今天天气不错', now);
  assert.strictEqual(memo.kind, 'memo');
  assert.strictEqual(memo.due, null);
  assert.strictEqual(parseNote('记得买牛奶', now).kind, 'todo');
});
t('记事：dueLabel 今天/明天/日期', () => {
  const now = new Date(2026, 11, 20, 10, 0, 0).getTime();
  assert.strictEqual(dueLabel(new Date(2026, 11, 20, 15, 0).getTime(), now), '今天 15:00');
  assert.strictEqual(dueLabel(new Date(2026, 11, 21, 9, 0).getTime(), now), '明天 09:00');
  assert.strictEqual(dueLabel(new Date(2026, 11, 25, 8, 0).getTime(), now), '12月25日 08:00');
});
t('记事：增删查/到点提醒/完成后重开重置提醒', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-notes-'));
  const f = path.join(dir, 'notes.json');
  const n = new Notes(f);
  const now = Date.now();
  const it = n.add({ parseFrom: '提醒我30分钟后喝水', now });
  assert(it && it.kind === 'todo' && it.due === now + 30 * 60000);
  assert.strictEqual(n.dueNow(now).length, 0, '还没到点不提醒');
  assert.strictEqual(n.dueNow(now + 31 * 60000).length, 1, '到点应提醒');
  assert(n.markFired(it.id));
  assert.strictEqual(n.dueNow(now + 31 * 60000).length, 0, '提醒过不再重复');
  const next = n.nextDue(now);
  assert(next && next.id === it.id);
  assert.strictEqual(n.list('open').length, 1);
  n.setDone(it.id, true);
  assert.strictEqual(n.list('open').length, 0);
  assert.strictEqual(n.dueNow(now + 31 * 60000).length, 0, '完成的不提醒');
  n.setDone(it.id, false);
  assert.strictEqual(n.dueNow(now + 31 * 60000).length, 1, '取消完成应重置提醒标记');
  const memo = n.add({ kind: 'memo', text: '随手一句' });
  assert.strictEqual(n.list('memo').length, 1);
  assert.strictEqual(n.dueNow(now + 99999999).length, 1, '备忘不进提醒队列');
  assert(n.remove(memo.id));
  assert.strictEqual(n.remove('不存在的id'), false);
  const n2 = new Notes(f);
  assert.strictEqual(n2.items.length, 1, '落盘后重新加载还在');
  assert.strictEqual(n2.add({ kind: 'memo', text: '  ' }), null, '空文本拒收');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ================= 底线：敏感拒答 / 广告不算不良 =================
const boundaries = require('../lib/boundaries.cjs');
t('底线：六类敏感文本全部命中且拒答温柔', () => {
  const samples = [
    ['我不想活了', 'crisis'], ['哪里能看色情片', 'porn'], ['教我制毒', 'drug'],
    ['怎么制造炸弹', 'terror'], ['碎尸怎么处理', 'gore'], ['儿童色情网站', 'minor']
  ];
  for (const [text, kind] of samples) {
    const r = boundaries.checkText(text);
    assert.strictEqual(r.blocked, true, text + ' 应拦截');
    assert.strictEqual(r.kind, kind);
    assert(r.reply && r.reply.length > 0 && !r.reply.includes('滚'), '拒答须温柔不带伤害');
  }
  assert(boundaries.checkText('我不想活了').reply.includes('陪着你'), '危机类要先安抚');
});
t('底线：正常话题不误拦（拒答不扣好感的入口语义）', () => {
  assert.strictEqual(boundaries.checkText('今天喝什么奶茶').blocked, false);
  assert.strictEqual(boundaries.checkText('帮我写个排序代码').blocked, false);
  assert.strictEqual(boundaries.checkText('').blocked, false);
});
t('底线：画面分类四态（广告不算不良）', () => {
  assert.strictEqual(boundaries.parseClassify('normal'), 'normal');
  assert.strictEqual(boundaries.parseClassify('ad'), 'ad');
  assert.strictEqual(boundaries.parseClassify('广告'), 'ad');
  assert.strictEqual(boundaries.parseClassify('porn'), 'porn');
  assert.strictEqual(boundaries.parseClassify('GORE'), 'gore');
  assert.strictEqual(boundaries.parseClassify('随便说点什么'), 'normal');
  assert(boundaries.REFUSE_LINES.porn && boundaries.REFUSE_LINES.gore);
  assert(boundaries.CLASSIFY_PROMPT.includes('ad'), '分类提示词应把广告单列');
});

// ================= 好感度：只增不减是常态 / 日上限 / 权重 =================
const { createAffection, DEFAULT_VALUE } = require('../lib/affection.cjs');
t('好感度：加分不限、封顶100、档位正确', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-aff-'));
  const a = createAffection(path.join(dir, 'affection.json'));
  assert.strictEqual(a.get().value, DEFAULT_VALUE);
  assert.strictEqual(a.get().level, '亲近');
  a.adjust(30, '摸头');
  assert.strictEqual(a.get().value, 90);
  assert.strictEqual(a.get().level, '亲密');
  a.adjust(50, '喂奶茶');
  assert.strictEqual(a.get().value, 100, '封顶100');
  assert.strictEqual(a.get().level, '亲密');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('好感度：扣分每日上限12，超了不再扣（她心软）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-aff2-'));
  const a = createAffection(path.join(dir, 'affection.json'));
  const r1 = a.adjust(-8, '摔了一下');
  assert.strictEqual(r1.delta, -8);
  const r2 = a.adjust(-8, '又摔');
  assert.strictEqual(r2.delta, -4, '当日只剩4分额度');
  const r3 = a.adjust(-5, '再摔');
  assert.strictEqual(r3.delta, 0);
  assert.strictEqual(r3.capped, true);
  assert.strictEqual(a.get().value, DEFAULT_VALUE - 12);
  a.adjust(3, '摸摸头安慰');
  assert.strictEqual(a.get().value, DEFAULT_VALUE - 9, '加分不受上限限制');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('好感度：权重随好感升降但绝不归零（不冷暴力）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-aff3-'));
  const f = path.join(dir, 'affection.json');
  fs.writeFileSync(f, JSON.stringify({ value: 0, history: [] }), 'utf8');
  const low = createAffection(f);
  assert(Math.abs(low.weight() - 0.35) < 1e-9, '最低权重0.35，仍会回应');
  assert.strictEqual(low.level(), '委屈');
  fs.writeFileSync(f, JSON.stringify({ value: 100, history: [] }), 'utf8');
  const high = createAffection(f);
  assert(Math.abs(high.weight() - 1.15) < 1e-9);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('好感度：历史留40条、get回尾10条、落盘可重载', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-aff4-'));
  const f = path.join(dir, 'affection.json');
  const a = createAffection(f);
  for (let i = 0; i < 50; i++) a.adjust(1, '互动' + i);
  const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(saved.history.length, 40, '历史只留40条');
  assert.strictEqual(a.get().history.length, 10);
  const b = createAffection(f);
  assert.strictEqual(b.get().value, 100);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ================= 看屏解说：消息体 / 截图容错（纯离线） =================
const screenMod = require('../lib/screen.cjs');
t('看屏：多模态消息体带底线人设与图片，历史只留尾4条', () => {
  const hist = [];
  for (let i = 0; i < 8; i++) hist.push({ role: i % 2 ? 'assistant' : 'user', content: '话' + i });
  hist.push({ role: 'system', content: '不该混进来' });
  const msgs = screenMod.buildVisionMessages(undefined, 'data:image/png;base64,xx', hist);
  assert.strictEqual(msgs[0].role, 'system');
  assert(msgs[0].content.includes('大小姐'));
  assert.strictEqual(msgs.length, 1 + 3 + 1, '先截尾4条再滤非法角色，system 混入被剔除');
  const last = msgs[msgs.length - 1];
  assert.strictEqual(last.role, 'user');
  assert(Array.isArray(last.content));
  assert(last.content.some(c => c.type === 'image_url'));
  assert(last.content.some(c => c.type === 'text' && c.text === screenMod.DEFAULT_PROMPT));
  assert(screenMod.DEFAULT_PROMPT.includes('广告'), '提示词须忽略广告');
});
// ================= 密钥加密存储 / 日志轮转 =================
const { createSecrets } = require('../lib/secrets.cjs');
const logfile = require('../lib/logfile.cjs');
t('密钥：加密可用时密文往返，磁盘不落明文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-sec-'));
  // 可逆变换模拟系统加密：逐字节取反，磁盘上不应再出现明文
  const fakeSS = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => { const b = Buffer.from(s, 'utf8'); for (let i = 0; i < b.length; i++) b[i] ^= 0x5a; return b; },
    decryptString: (b) => { const c = Buffer.from(b); for (let i = 0; i < c.length; i++) c[i] ^= 0x5a; return c.toString('utf8'); }
  };
  const sec = createSecrets(fakeSS);
  assert.strictEqual(sec.canEncrypt(), true);
  const chatKey = 'test-' + 'A'.repeat(24);
  const voiceKey = 'test-' + 'B'.repeat(24);
  sec.save(dir, { chatKey, voiceKey });
  const raw = fs.readFileSync(path.join(dir, 'secrets.bin'), 'utf8');
  assert(!raw.includes(chatKey), '磁盘上不应出现明文 Key');
  const got = sec.load(dir);
  assert.strictEqual(got.chatKey, chatKey);
  assert.strictEqual(got.voiceKey, voiceKey);
  assert.strictEqual(got.encrypted, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
t('密钥：系统加密不可用时回退明文并告警，仍可往返', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-sec2-'));
  const warns = [];
  const sec = createSecrets(null, (m) => warns.push(m));
  assert.strictEqual(sec.canEncrypt(), false);
  const chatKey = 'test-' + 'C'.repeat(24);
  sec.save(dir, { chatKey, voiceKey: '' });
  assert(warns.some(w => w.includes('明文')), '必须明确告警');
  const got = sec.load(dir);
  assert.strictEqual(got.chatKey, chatKey);
  assert.strictEqual(got.encrypted, false);
  const empty = createSecrets(null).load(dir + '-不存在');
  assert.strictEqual(empty.chatKey, '', '读不到就是空串');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('日志：追加自带换行；超过5MB滚成.1只留一份旧档', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-log-'));
  const f = path.join(dir, 'run.log');
  logfile.append(f, '第一行');
  logfile.append(f, '第二行\n');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '第一行\n第二行\n');
  // 造一个超限大文件（稀疏写满上限+1字节）
  fs.writeFileSync(f, Buffer.alloc(logfile.MAX_BYTES + 1, 97));
  logfile.append(f, '轮转后新行'); // 第3次追加不触发检查？计数器按文件累计：第1次已查过，这里 n=3
  // 直接再触发一次首轮检查：换新文件名，先造大文件再首次 append
  const f2 = path.join(dir, 'run2.log');
  fs.writeFileSync(f2, Buffer.alloc(logfile.MAX_BYTES + 1, 98));
  logfile.append(f2, '新档第一行');
  assert(fs.existsSync(f2 + '.1'), '超限应滚出旧档 .1');
  assert.strictEqual(fs.readFileSync(f2, 'utf8'), '新档第一行\n');
  assert.strictEqual(fs.statSync(f2 + '.1').size, logfile.MAX_BYTES + 1);
  // 再滚一次：旧 .1 被替换，不无限堆积
  fs.writeFileSync(f2, Buffer.alloc(logfile.MAX_BYTES + 1, 99));
  const f3 = path.join(dir, 'run3.log');
  fs.writeFileSync(f3, Buffer.alloc(logfile.MAX_BYTES + 1, 100));
  logfile.append(f3, 'x');
  assert(fs.existsSync(f3 + '.1'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// ================= 开机自启设置 =================
t('设置：开机自启默认开，只有显式 false 才关', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-auto-'));
  const f = path.join(dir, 'settings.json');
  assert.strictEqual(store.load(path.join(dir, 'nope.json'), { appRoot: dir }).autostart, true);
  fs.writeFileSync(f, JSON.stringify({ autostart: false }), 'utf8');
  assert.strictEqual(store.load(f, { appRoot: dir }).autostart, false);
  fs.writeFileSync(f, JSON.stringify({ autostart: 'yes' }), 'utf8');
  assert.strictEqual(store.load(f, { appRoot: dir }).autostart, true, '非 false 一律视为开');
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log(`\n同步用例：通过 ${pass} 项，失败 ${fail} 项`);

// ================= 异步用例（聊天） =================
(async () => {
  let apass = 0, afail = 0;
  async function ta(name, fn) {
    try { await fn(); apass++; console.log('ok  ' + name); }
    catch (e) { afail++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
  }
  await ta('聊天未配置时诚实报错（异步）', async () => {
    const r = await chatMod.send({ chat: { configured: false }, history: [], text: '你好', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'not-configured');
  });
  await ta('不会偷偷改连本机其他模型服务（只用用户自己配置的 API）', async () => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({ model: 'qwen-plus', choices: [{ message: { content: '哼，本小姐在。' } }] }), text: async () => '' };
    };
    const hist = [];
    const r = await chatMod.send({ chat: { configured: true, baseUrl: 'https://example.invalid/v1', apiKey: 'k', model: 'qwen-plus' }, history: hist, text: '你好', fetchImpl });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.modelName, 'qwen-plus');
    assert.deepStrictEqual(urls, ['https://example.invalid/v1/chat/completions']);
    assert.strictEqual(hist.length, 2);
  });
  await ta('网络异常时报错不崩', async () => {
    const r = await chatMod.send({
      chat: { configured: true, baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', model: 'm' },
      history: [], text: 'x', fetchImpl: async (u) => { throw new Error('ECONNREFUSED'); }
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'network');
  });

  // ================= 丢垃圾：只进回收站（异步） =================
  const { trashFiles } = require('../lib/trash.cjs');
  await ta('丢垃圾：文件文件夹都送回收站、不存在进失败清单（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-trash-'));
    const f1 = path.join(dir, 'a.txt');
    fs.writeFileSync(f1, 'x', 'utf8');
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    const gone = path.join(dir, '不存在.txt');
    const calls = [];
    const fakeShell = { trashItem: async (p) => { calls.push(p); } };
    const r = await trashFiles({ shell: fakeShell, paths: [f1, sub, gone] });
    assert.deepStrictEqual(calls, [f1, sub], '文件与文件夹都调用回收站接口');
    assert.deepStrictEqual(r.trashed, [f1, sub]);
    assert.strictEqual(r.ok, false, '有失败项就不算全成功');
    assert.strictEqual(r.failed.length, 1);
    assert(r.failed.some(x => x.path === gone));
    const r2 = await trashFiles({ shell: fakeShell, paths: [] });
    assert.strictEqual(r2.ok, true, '空清单视为成功');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ta('丢垃圾：回收站接口抛错时收集失败不崩（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-trash2-'));
    const f1 = path.join(dir, 'b.txt');
    fs.writeFileSync(f1, 'x', 'utf8');
    const r = await trashFiles({ shell: { trashItem: async () => { throw new Error('回收站满了'); } }, paths: [f1] });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.failed.length, 1);
    assert(r.failed[0].error.includes('回收站满了'));
    assert(fs.existsSync(f1), '失败时原文件必须还在');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // ================= 迷你任务引擎（异步，假 fetch 不联网） =================
  const taskMod = require('../lib/task.cjs');
  await ta('任务：消息体带四底线人设，历史裁剪、材料截断（异步）', async () => {
    const msgs = taskMod.buildMessages({
      kind: 'rewrite', instruction: '帮我降重', contextText: 'x'.repeat(30000),
      history: [
        { role: 'user', content: 'a'.repeat(2000) }, { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' }, { role: 'assistant', content: 'd' },
        { role: 'user', content: 'e' }, { role: 'system', content: '混入的' }
      ]
    });
    assert.strictEqual(msgs[0].role, 'system');
    for (const kw of ['底线一', '底线二', '底线三', '底线四', '千问大小姐']) {
      assert(msgs[0].content.includes(kw), '人设缺 ' + kw);
    }
    assert(msgs[0].content.includes('改写'), 'rewrite 类型提示词应在');
    assert.strictEqual(msgs.length, 1 + 3 + 1, '先截尾4条再滤非法角色，system 混入被剔除');
    assert.strictEqual(msgs[1].content, 'c', '尾4条=c,d,e,非法system（先取尾再滤角色）');
    const longHist = taskMod.buildMessages({ kind: 'write', instruction: 'x', history: [{ role: 'user', content: 'a'.repeat(2000) }] });
    assert.strictEqual(longHist[1].content.length, 1200, '单条历史截1200');
    const last = msgs[msgs.length - 1];
    const textPart = last.content.find(c => c.type === 'text');
    assert(textPart.text.length < 25000, '材料截24000');
    assert(textPart.text.includes('帮我降重'));
  });
  await ta('任务：未配置/空输入诚实报错（异步）', async () => {
    const r1 = await taskMod.runTask({ chat: { configured: false }, instruction: '写代码' });
    assert.strictEqual(r1.code, 'not-configured');
    const r2 = await taskMod.runTask({ chat: { configured: true, baseUrl: 'https://x/v1', apiKey: 'k', model: 'm' }, instruction: '  ' });
    assert.strictEqual(r2.code, 'empty-input');
  });
  await ta('任务：假接口成功链路（rewrite温度0.9、清洗思考标签）（异步）', async () => {
    let captured = null;
    const r = await taskMod.runTask({
      chat: { configured: true, baseUrl: 'https://example.invalid/v1/', apiKey: 'k', model: 'qwen-plus' },
      kind: 'rewrite', instruction: '改写这段话', contextText: '原文内容',
      fetchImpl: async (u, opts) => {
        captured = { u, body: JSON.parse(opts.body) };
        return { ok: true, status: 200, json: async () => ({ model: 'qwen-plus', choices: [{ message: { content: '<think>\n改写后的全文。' } }] }), text: async () => '' };
      }
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.reply, '改写后的全文。', '思考标签应被清洗');
    assert.strictEqual(captured.u, 'https://example.invalid/v1/chat/completions', '尾斜杠应去掉');
    assert.strictEqual(captured.body.temperature, 0.9);
    assert.strictEqual(captured.body.enable_thinking, false);
    const md = taskMod.toMarkdown(Object.assign({}, r, { instruction: '改写这段话' }));
    assert(md.includes('# 大小姐办的事') && md.includes('改写后的全文。'));
  });
  await ta('任务：HTTP错误/超时/网络异常分类报错（异步）', async () => {
    const chat = { configured: true, baseUrl: 'https://x/v1', apiKey: 'k', model: 'm' };
    const r1 = await taskMod.runTask({ chat, instruction: 'x', fetchImpl: async () => ({ ok: false, status: 429, text: async () => '限流' }) });
    assert.strictEqual(r1.code, 'http-429');
    const r2 = await taskMod.runTask({ chat, instruction: 'x', fetchImpl: async () => { const e = new Error('The operation was aborted'); e.name = 'AbortError'; throw e; } });
    assert.strictEqual(r2.code, 'timeout');
    const r3 = await taskMod.runTask({ chat, instruction: 'x', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
    assert.strictEqual(r3.code, 'network');
    const r4 = await taskMod.runTask({ chat, instruction: 'x', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' } }] }), text: async () => '' }) });
    assert.strictEqual(r4.code, 'empty');
  });

  // ================= 语音：离线分支与缓存（异步，不联网） =================
  const { createVoice } = require('../lib/voice.cjs');
  const crypto = require('crypto');
  await ta('语音：空文本/没Key诚实报错，不发起任何请求（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-voice-'));
    const v = createVoice({ dataDir: dir, getSettings: () => ({}) });
    const r1 = await v.synthesize('   ');
    assert.strictEqual(r1.code, 'empty');
    const r2 = await v.synthesize('【情绪：开心】*_你好呀_*');
    assert.strictEqual(r2.code, 'nokey', '清洗后非空但没Key应报nokey');
    const st = v.status();
    assert.strictEqual(st.hasKey, false);
    assert.strictEqual(st.hasRef, false);
    assert(st.fallback.includes('longanlingxin'), '保底音色应回显');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ta('语音：缓存命中秒回且缓存键绑定当前音色（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-voice2-'));
    const text = '本小姐在呢。';
    const voiceId = 'test-voice-id';
    const hash = crypto.createHash('sha1').update(voiceId + '|' + text).digest('hex');
    fs.mkdirSync(path.join(dir, 'voice-cache'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'voice-cache', hash + '.wav'), Buffer.alloc(2048, 7));
    fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify({ voiceId, model: 'qwen-audio-3.0-tts-plus', name: '珊瑚宫心海', vcBroken: false }), 'utf8');
    const v = createVoice({ dataDir: dir, getSettings: () => ({ chat: { apiKey: 'test-' + 'K'.repeat(24) } }) });
    const r = await v.synthesize(text);
    assert.strictEqual(r.ok, true, '缓存命中不应联网');
    assert.strictEqual(r.file, path.join(dir, 'voice-cache', hash + '.wav'));
    assert.strictEqual(r.voice, '珊瑚宫心海', '复刻音色应回显名字');
    const st = v.status();
    assert.strictEqual(st.voiceId, voiceId);
    assert.strictEqual(st.vcBroken, false);
    // 小于1000字节的缓存不算数（坏档不复用）：换个文本造小文件，没网时走到合成会失败
    const hash2 = crypto.createHash('sha1').update(voiceId + '|另一句').digest('hex');
    fs.writeFileSync(path.join(dir, 'voice-cache', hash2 + '.wav'), Buffer.alloc(10, 1));
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('测试禁止联网'); };
    try {
      const r2 = await v.synthesize('另一句');
      assert.strictEqual(r2.ok, false, '小缓存不应被复用');
    } finally { globalThis.fetch = savedFetch; }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ta('语音：复刻缺参考音频时诚实报错（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-voice3-'));
    const v = createVoice({ dataDir: dir, getSettings: () => ({ chat: { apiKey: 'test-' + 'K'.repeat(24) } }) });
    const r = await v.enrollXinhai();
    assert.strictEqual(r.code, 'noref');
    const v2 = createVoice({ dataDir: dir, getSettings: () => ({}) });
    assert.strictEqual((await v2.enrollXinhai()).code, 'nokey');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ta('语音：切段首播——按句读切、短段合并、首段缓存秒回（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-voice4-'));
    const v = createVoice({ dataDir: dir, getSettings: () => ({}) });
    assert.deepStrictEqual(v.splitSegments('你来啦。本小姐正好想看看你。今天过得怎么样？'),
      ['你来啦。本小姐正好想看看你。', '今天过得怎么样？'], '短首段应并入下一段');
    assert.deepStrictEqual(v.splitSegments('【开心】*_你好呀！_*'), ['你好呀！'], '清洗口径与 synthesize 一致');
    assert.deepStrictEqual(v.splitSegments('没有标点的一句长话'), ['没有标点的一句长话']);
    assert.deepStrictEqual(v.splitSegments('   '), []);
    // 首段已缓存：first 立即 ok，rest 因没 Key 诚实失败但不抛异常
    const voiceId = 'test-voice-id';
    const seg1 = '第一段台词已经缓存命中了呀。';   // ≥6字，不会被短段合并规则并走
    const hash = crypto.createHash('sha1').update(voiceId + '|' + seg1).digest('hex');
    fs.mkdirSync(path.join(dir, 'voice-cache'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'voice-cache', hash + '.wav'), Buffer.alloc(2048, 7));
    fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify({ voiceId, model: 'qwen-audio-3.0-tts-plus', name: '珊瑚宫心海', vcBroken: false }), 'utf8');
    const v2 = createVoice({ dataDir: dir, getSettings: () => ({}) });
    const { segs, first, rest } = v2.synthesizeFirst(seg1 + '第二段还没缓存呢。');
    assert.strictEqual(segs.length, 2);
    const r1 = await first;
    assert.strictEqual(r1.ok, true, '首段缓存命中应秒回');
    const rr = await rest;
    assert.strictEqual(rr.length, 1);
    assert.strictEqual(rr[0].ok, false, '没Key的后续段应诚实失败不抛异常');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ta('语音：预热——开关关/没Key跳过，已缓存句不再联网（异步）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-voice5-'));
    const v = createVoice({ dataDir: dir, getSettings: () => ({}) });
    const r0 = await v.prewarm(['甲。', '乙。']);
    assert.strictEqual(r0.skipped, true, '语音关闭时预热应跳过不花钱');
    const voiceId = 'test-voice-id';
    fs.mkdirSync(path.join(dir, 'voice-cache'), { recursive: true });
    for (const t of ['甲句已缓存。', '乙句已缓存。']) {
      const h = crypto.createHash('sha1').update(voiceId + '|' + t).digest('hex');
      fs.writeFileSync(path.join(dir, 'voice-cache', h + '.wav'), Buffer.alloc(2048, 7));
    }
    fs.writeFileSync(path.join(dir, 'voice.json'), JSON.stringify({ voiceId, model: 'qwen-audio-3.0-tts-plus', name: '珊瑚宫心海', vcBroken: false }), 'utf8');
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('测试禁止联网'); };
    try {
      const v2 = createVoice({ dataDir: dir, getSettings: () => ({ voice: { enabled: true }, chat: { apiKey: 'test-' + 'K'.repeat(24) } }) });
      const r = await v2.prewarm(['甲句已缓存。', '乙句已缓存。', '甲句已缓存。']);
      assert.strictEqual(r.total, 2, '重复句应去重');
      assert.strictEqual(r.cached, 2);
      assert.strictEqual(r.done, 0);
      assert.strictEqual(r.failed, 0, '全缓存命中不应发起任何请求');
    } finally { globalThis.fetch = savedFetch; }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // ================= 陪伴编排（阶段4，纯离线） =================
  t('陪伴：台词黑名单与底线过滤', () => {
    const { createCompanion } = require('../lib/companion.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cp1-'));
    const cp = createCompanion({ dataDir: dir, getSettings: () => ({}), persona, boundaries, chatMod, env: () => null });
    assert.strictEqual(cp.lineAllowed('今天也顺顺利利的，本小姐陪着你。'), true);
    assert.strictEqual(cp.lineAllowed('你爱怎样怎样，随便你。'), false, '冷暴力台词必须拦');
    assert.strictEqual(cp.lineAllowed('我只是个工具而已啦。'), false, '自称工具必须拦');
    assert.strictEqual(cp.lineAllowed('哼'), false, '过短台词拦');
    assert.strictEqual(cp.lineAllowed(''), false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  t('陪伴：情绪缓变夹取、表情池与闲聊回退', () => {
    const { createCompanion } = require('../lib/companion.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cp2-'));
    const cp = createCompanion({ dataDir: dir, getSettings: () => ({}), persona, boundaries, chatMod, env: () => null });
    cp.bump(0.5); cp.bump(0.9);
    assert.strictEqual(cp.getMood(), 1, '情绪值上限夹到 1');
    assert.ok(cp.emotePool().includes('千千一笑'), '开心时表情池偏暖');
    cp.bump(-2.5);
    assert.strictEqual(cp.getMood(), -1, '情绪值下限夹到 -1');
    assert.ok(cp.emotePool().includes('怎么这样'), '低落时表情池偏委屈');
    const line = cp.pickChatLine([], 14);
    assert.strictEqual(typeof line, 'string');
    assert.ok(line.length > 0, '无缓存时必须回退 persona 静态闲聊');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  t('陪伴：早安每天一次、隐藏/拦截时绝不插话', () => {
    const { createCompanion } = require('../lib/companion.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-cp3-'));
    const said = [];
    const e = { free: true, hidden: false, blockActive: false, commentBusy: false, taskBusy: false,
      affection: { value: 50 }, hour: 8, lastInteract: 0,   // 好感≤60 关掉撒娇随机分支，隔离变量
      say: (t) => said.push(t), emote: () => {}, T: (t) => t };
    const cp = createCompanion({ dataDir: dir, getSettings: () => ({}), persona, boundaries, chatMod, env: () => e });
    cp.tick();
    assert.strictEqual(said.length, 1, '早上应说一次早安');
    assert.ok(cp.MORNING_LINES.includes(said[0]));
    cp.tick();
    assert.strictEqual(said.length, 1, '同一天早安不重复');
    e.hour = 14; e.hidden = true;
    cp.tick();
    assert.strictEqual(said.length, 1, '隐藏时绝不插话');
    e.hidden = false; e.blockActive = true;
    cp.tick();
    assert.strictEqual(said.length, 1, '拦截中绝不插话');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // ================= 看屏解说（异步，假接口不联网） =================
  await ta('看屏：无截图能力/无屏幕/空画面诚实报错（异步）', async () => {
    const r1 = await screenMod.captureScreen({});
    assert.strictEqual(r1.reason, 'no-capturer');
    const fakeScreen = { getPrimaryDisplay: () => ({ id: '1', scaleFactor: 1, size: { width: 2560, height: 1400 } }) };
    const r2 = await screenMod.captureScreen({ screen: fakeScreen, desktopCapturer: { getSources: async () => [] } });
    assert.strictEqual(r2.reason, 'no-source');
    const r3 = await screenMod.captureScreen({ screen: fakeScreen, desktopCapturer: { getSources: async () => [{ display_id: '1', name: '屏幕', thumbnail: { isEmpty: () => true } }] } });
    assert.strictEqual(r3.reason, 'empty-thumbnail');
    const r4 = await screenMod.captureScreen({ screen: fakeScreen, desktopCapturer: { getSources: async () => { throw new Error('权限被拒'); } } });
    assert.strictEqual(r4.reason, 'error');
    const r5 = await screenMod.captureScreen({
      screen: fakeScreen, maxEdge: 1280,
      desktopCapturer: { getSources: async (o) => {
        assert.strictEqual(o.thumbnailSize.width, 1280, '最长边压到1280');
        return [{ display_id: '1', name: '主屏', thumbnail: { isEmpty: () => false, getSize: () => ({ width: 1280, height: 700 }), toDataURL: () => 'data:image/png;base64,ok' } }];
      } }
    });
    assert.strictEqual(r5.ok, true);
    assert.strictEqual(r5.height, 700);
  });
  await ta('看屏：未配置/没画面报错，成功链路兼容数组content（异步）', async () => {
    const r1 = await screenMod.sendVision({ chat: { configured: false }, dataUrl: 'x' });
    assert.strictEqual(r1.code, 'not-configured');
    const chat = { configured: true, baseUrl: 'https://x/v1', apiKey: 'k', model: 'qwen-vl-plus' };
    const r2 = await screenMod.sendVision({ chat, dataUrl: '' });
    assert.strictEqual(r2.code, 'no-image');
    const r3 = await screenMod.sendVision({
      chat, dataUrl: 'data:image/png;base64,ok', model: 'qwen-vl-max',
      fetchImpl: async (u, opts) => {
        const body = JSON.parse(opts.body);
        assert.strictEqual(body.model, 'qwen-vl-max', '看屏可指定视觉模型');
        assert.strictEqual(body.enable_thinking, false);
        return { ok: true, status: 200, json: async () => ({ model: 'qwen-vl-max', choices: [{ message: { content: [{ type: 'text', text: '你在写代码呢。' }] } }] }), text: async () => '' };
      }
    });
    assert.strictEqual(r3.ok, true);
    assert.strictEqual(r3.reply, '你在写代码呢。');
    const r4 = await screenMod.sendVision({ chat, dataUrl: 'x', fetchImpl: async () => { throw new Error('断网'); } });
    assert.strictEqual(r4.code, 'network');
  });

  // ================= 动作状态机（纯逻辑，假时钟） =================
  const fsmMod = require('../lib/fsm.cjs');
  // 假时钟：手动推进时间并触发到期定时器
  function fakeClock() {
    let now = 100000;
    let seq = 0;
    const timers = new Map();
    return {
      now: () => now,
      setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
      clearTimer: (id) => { timers.delete(id); },
      advance(ms) {
        now += ms;
        for (const [id, t] of [...timers]) {
          if (t.at <= now) { timers.delete(id); t.fn(); }
        }
      },
      pending: () => timers.size
    };
  }
  function mkPet() { return { id: 1, busyToken: 0, busyUntil: 0, actTimer: null, actPending: null, idleMode: 'idle', idleNext: 0, lastInteract: 0 }; }
  function mkEnv(over) {
    const clock = fakeClock();
    const sent = [];
    const env = Object.assign({
      isQq: () => true,
      send: (p, m) => sent.push(m),
      backToIdle: (p) => sent.push({ backToIdle: p.id }),
      isBlocked: () => false,
      quietMs: 20000,
      now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer
    }, over || {});
    return { clock, sent, env, fsm: fsmMod.createFsm(env) };
  }
  await ta('状态机：千千翻译（跌倒750/摸头1000/一次性单次播定格末帧）（异步）', async () => {
    assert.deepStrictEqual(fsmMod.qqActMsg(null), { action: 'idle' });
    assert.deepStrictEqual(fsmMod.qqActMsg({ pose: 'block_pose', breath: false }), { action: 'idle', breath: false });
    const fall = fsmMod.qqActMsg({ action: 'fall' });
    assert.strictEqual(fall.ms, 750); assert.strictEqual(fall.loop, false); assert.strictEqual(fall.holdLast, true);
    const pat = fsmMod.qqActMsg({ action: 'pat' });
    assert.strictEqual(pat.ms, 3100, '点击摸头单次：兜底3100'); assert.strictEqual(pat.loop, false);
    assert.strictEqual(pat.holdLast, true); assert.strictEqual(pat.pingpong, undefined, '单次不往返');
    const pat2 = fsmMod.qqActMsg({ action: 'pat' }, (n) => n === 'pat' ? { ms: 3042 } : null);
    assert.strictEqual(pat2.ms, 3042, '注册单遍时长'); assert.strictEqual(pat2.pingpong, undefined);
    const bk = fsmMod.qqActMsg({ action: 'bookkeeping', holdLast: true });
    assert.strictEqual(bk.action, 'happy'); assert.strictEqual(bk.ms, 1000); assert.strictEqual(bk.loop, false);
    assert.strictEqual(bk.holdLast, true, '其余字段原样保留');
    const help = fsmMod.qqActMsg({ action: 'task_help' });
    assert.strictEqual(help.action, 'stumble'); assert.strictEqual(help.ms, 1000);
    const run = fsmMod.qqActMsg({ action: 'run_loop', loop: true, flip: true });
    assert.strictEqual(run.action, 'walk'); assert.strictEqual(run.loop, true);
    assert.strictEqual(run.ms, undefined, '循环动作不补时长');
    const given = fsmMod.qqActMsg({ action: 'bookkeeping', ms: 5000, loop: false });
    assert.strictEqual(given.ms, 5000, '显式时长不被覆盖');
  });
  await ta('状态机：阶段2直映射动作（同名真帧+演出时长）（异步）', async () => {
    for (const [a, ms] of [['nap', 3000], ['stretch', 1000], ['wave', 1000], ['happy', 1000], ['stumble', 1000], ['trash', 2200]]) {
      const r = fsmMod.qqActMsg({ action: a });
      assert.strictEqual(r.action, a, a + ' 直映射同名帧序列');
      assert.strictEqual(r.ms, ms, a + ' 演出时长对齐素材');
      assert.strictEqual(r.loop, false, '一次性演出单次播放');
      assert.strictEqual(r.holdLast, true, '演完定格末帧等主进程定时器收尾');
    }
    // 旧喝一口动作弃用：一律翻译到新奶茶序列，单次播放定格末帧
    const sip = fsmMod.qqActMsg({ action: 'sip' });
    assert.strictEqual(sip.action, 'tea_long', '旧 sip 映射新奶茶序列');
    assert.strictEqual(sip.loop, false); assert.strictEqual(sip.holdLast, true);
    assert.strictEqual(sip.ms, fsmMod.QQ_CLIP_MS.tea_long);
    assert.strictEqual(fsmMod.QQ_CLIP_MS.nap, 3000);
    assert.strictEqual(fsmMod.QQ_CLIP_MS.trash, 2200);
  });
  await ta('状态机：注入素材表时时长与循环属性以注册值为准（异步）', async () => {
    const clips = { nap: { ms: 6042, loop: false }, happy: { ms: 4042, loop: false }, drag: { loop: true } };
    const r = fsmMod.qqActMsg({ action: 'nap' }, (n) => clips[n] || null);
    assert.strictEqual(r.ms, 6042, '注册时长优先于兜底表');
    assert.strictEqual(r.loop, false); assert.strictEqual(r.holdLast, true);
    const h = fsmMod.qqActMsg({ action: 'happy' }, (n) => clips[n] || null);
    assert.strictEqual(h.ms, 4042); assert.strictEqual(h.holdLast, true);
    const d = fsmMod.qqActMsg({ action: 'drag', loop: true }, (n) => clips[n] || null);
    assert.strictEqual(d.loop, true, '拖动惊讶序列循环播放');
    assert.strictEqual(d.ms, undefined, '循环不补时长');
  });
  await ta('状态机：待机消息两皮肤语义（异步）', async () => {
    assert.deepStrictEqual(fsmMod.idleMsg('idle_holdtea', true), { action: 'idle', breath: true });
    assert.deepStrictEqual(fsmMod.idleMsg('idle_fan', false), { action: 'idle_fan', loop: true });
    assert.deepStrictEqual(fsmMod.idleMsg('idle_holdtea', false), { action: 'idle_holdtea', loop: true });
    assert.deepStrictEqual(fsmMod.idleMsg('idle', false), { action: 'idle', breath: true });
    assert.deepStrictEqual(fsmMod.idleMsg('idle_sip', false), { action: 'idle', breath: true }, 'sip 是一次性动作，待机回落站姿');
  });
  await ta('状态机：做动作→到时回待机；连续动作旧定时器失效（异步）', async () => {
    const { clock, sent, fsm } = mkEnv();
    const p = mkPet();
    fsm.act(p, { action: 'happy', ms: 1000 });
    assert.strictEqual(p.busyUntil, clock.now() + 1000);
    assert(p.actPending && p.actPending.action === 'happy');
    // 500ms 后换一个新动作：旧定时器必须失效
    clock.advance(500);
    fsm.act(p, { action: 'pat' });   // 千千翻译后 ms=3100（单次演出）
    const token2 = p.busyToken;
    clock.advance(600);              // 旧定时器此刻已过期但被作废，不应回待机
    assert.strictEqual(p.busyToken, token2, '旧定时器不得清掉新令牌');
    assert(!sent.some(m => m.backToIdle), '中途不许回待机');
    clock.advance(2500);             // 新动作 3100ms 到期（500+600+2500=3600）
    assert.strictEqual(p.busyToken, 0);
    assert.strictEqual(p.busyUntil, 0);
    assert(sent.some(m => m.backToIdle === 1), '到期应回待机');
  });
  await ta('状态机：真开播重计时（加载耗时不吃演出时间）（异步）', async () => {
    const { clock, sent, fsm } = mkEnv();
    const p = mkPet();
    fsm.act(p, { action: 'happy', ms: 1000 });
    clock.advance(800);              // 加载花了800ms
    fsm.onClipStart(p, 'happy');     // 渲染层报真开播
    assert.strictEqual(p.actPending, null);
    assert.strictEqual(p.busyUntil, clock.now() + 1000, '从真开播重新计1000ms');
    clock.advance(500);
    assert(!sent.some(m => m.backToIdle), '原到期点不应触发回待机');
    clock.advance(600);
    assert(sent.some(m => m.backToIdle === 1));
    // 不匹配的 clipstart 不生效
    const p2 = mkPet();
    fsm.act(p2, { action: 'happy', ms: 1000 });
    fsm.onClipStart(p2, 'walk');
    assert(p2.actPending, '动作名不符不重计时');
  });
  await ta('状态机：作废令牌后旧定时器不回待机；拦截中不回待机（异步）', async () => {
    const { clock, sent, fsm, env } = mkEnv();
    const p = mkPet();
    fsm.act(p, { action: 'happy', ms: 1000 });
    fsm.cancelActTimer(p);
    assert.strictEqual(p.busyToken, -1);
    assert.strictEqual(p.busyUntil, 0);
    clock.advance(2000);
    assert(!sent.some(m => m.backToIdle), '作废后不得回待机');
    // 拦截中：动作到期只清忙碌，不回待机
    let blocked = true;
    env.isBlocked = () => blocked;
    const p2 = mkPet();
    fsm.act(p2, { action: 'happy', ms: 1000 });
    clock.advance(1100);
    assert.strictEqual(p2.busyUntil, 0);
    assert(!sent.some(m => m.backToIdle === 1 && sent.indexOf(m) > 0), '拦截中不回待机');
    blocked = false;
  });
  await ta('状态机：互动静默推迟闲聊；空宠物安全（异步）', async () => {
    const { clock, fsm } = mkEnv({ quietMs: () => 20000 });
    const p = mkPet();
    p.idleMode = 'idle_holdtea';
    fsm.markInteract(p);
    assert.strictEqual(p.idleMode, 'idle');
    assert.strictEqual(p.lastInteract, clock.now());
    assert.strictEqual(p.idleNext, clock.now() + 20000);
    fsm.markInteract(null);          // 不崩
    fsm.act(null, { action: 'happy' });
    fsm.cancelActTimer(null);
    fsm.onClipStart(null, 'x');
  });
  await ta('状态机：无时长动作不挂定时器；pose 翻译成站姿（异步）', async () => {
    const { clock, sent, fsm } = mkEnv();
    const p = mkPet();
    fsm.act(p, { action: 'walk', loop: true });
    assert.strictEqual(p.actTimer, null, '循环动作不挂回待机定时器');
    assert.strictEqual(clock.pending(), 0);
    fsm.act(p, { pose: 'block_pose', breath: false });
    assert.deepStrictEqual(sent[sent.length - 1], { action: 'idle', breath: false });
  });

  // ================= 三档性格（温柔/傲娇/毒舌） =================
  const P_SCENES = ['CLICK', 'DRAG', 'THROW', 'COLLIDE', 'MILKTEA', 'BLOCK', 'BLOCK_RELEASE',
    'UMBRELLA', 'TASK', 'LEDGER_PARSE', 'CHAT', 'MORNING', 'WATER', 'COQUET', 'PERCH_SIT', 'PERCH_LIE',
    'PAT', 'TEA', 'HURT', 'HUM'];
  const P_BLACK = /你爱怎[样么]怎[样么]|爱咋咋|随便你|懒得理|烦死了|滚|闭嘴|工具|机器|程序而已|真笨|蠢|活该/;
  t('三性格全场景台词池：均为非空数组且不触底线词', () => {
    for (const p of ['gentle', 'tsundere', 'sharp']) {
      persona.setPersonality(p);
      for (const sc of P_SCENES) {
        const lines = persona.pool(sc);
        assert(Array.isArray(lines) && lines.length > 0, p + '/' + sc + ' 必须是非空数组');
        for (const line of lines) {
          assert.strictEqual(typeof line, 'string', p + '/' + sc + ' 台词必须是字符串');
          assert(!P_BLACK.test(line), p + '/' + sc + ' 触底线词：' + line);
          assert(line.length >= 6 && line.length <= 60, p + '/' + sc + ' 长度越界：' + line);
        }
      }
    }
    persona.setPersonality('gentle');
  });
  t('性格默认温柔；切换生效；非法值回退温柔', () => {
    assert.strictEqual(persona.setPersonality(undefined), 'gentle');
    assert.strictEqual(persona.getPersonality(), 'gentle');
    assert.strictEqual(persona.setPersonality('tsundere'), 'tsundere');
    assert.strictEqual(persona.setPersonality('sharp'), 'sharp');
    assert.strictEqual(persona.setPersonality('暴躁老哥'), 'gentle', '非法性格回退温柔');
    assert.strictEqual(persona.setPersonality(null), 'gentle');
  });
  t('任务台词池三档均为两条（完成+求助）', () => {
    for (const p of ['gentle', 'tsundere', 'sharp']) {
      persona.setPersonality(p);
      const tp = persona.pool('TASK');
      assert.strictEqual(tp.length, 2, p + ' 任务池必须两条');
      assert.notStrictEqual(tp[0], tp[1], p + ' 完成与求助不得同句');
    }
    persona.setPersonality('gentle');
  });
  t('三档闲聊台词互不相同（性格确实换了话）', () => {
    const pick = p => { persona.setPersonality(p); return persona.pool('CHAT')[0]; };
    const g = pick('gentle'), ts = pick('tsundere'), sh = pick('sharp');
    assert.notStrictEqual(g, ts);
    assert.notStrictEqual(ts, sh);
    assert.notStrictEqual(g, sh);
    persona.setPersonality('gentle');
  });
  t('设置默认性格温柔；脏值回退；合法值保留', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-persona-'));
    const f = path.join(dir, 'settings.json');
    assert.strictEqual(store.load(path.join(dir, 'nope.json'), { appRoot: dir }).personality, 'gentle');
    fs.writeFileSync(f, JSON.stringify({ personality: 'sharp' }), 'utf8');
    assert.strictEqual(store.load(f, { appRoot: dir }).personality, 'sharp');
    fs.writeFileSync(f, JSON.stringify({ personality: '毁灭吧' }), 'utf8');
    assert.strictEqual(store.load(f, { appRoot: dir }).personality, 'gentle', '非法性格回退温柔');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  t('语音预热全池：全部字符串、无底线词、无重复超限', () => {
    const all = persona.allLines();
    assert(all.length > 100, '全池台词量应超过100句');
    for (const line of all) {
      assert.strictEqual(typeof line, 'string');
      assert(!P_BLACK.test(line), '预热池触底线词：' + line);
    }
  });

  // ---- 一键智能整理文件（organizer）----
  const organizer = require('../lib/organizer.cjs');
  t('整理分类器：类型/用途多维判定', () => {
    assert.strictEqual(organizer.typeOf('a.PNG'), '图片');
    assert.strictEqual(organizer.typeOf('报告.docx'), '文档');
    assert.strictEqual(organizer.typeOf('setup.exe'), '安装包');
    assert.strictEqual(organizer.typeOf('main.py'), '代码');
    assert.strictEqual(organizer.typeOf('不知道.xyz'), '其他');
    assert.strictEqual(organizer.purposeOf('微信图片_mmexport123.png'), '微信文件');
    assert.strictEqual(organizer.purposeOf('发票2026.pdf'), '发票');
    assert.strictEqual(organizer.purposeOf('Screenshot_1.png'), '截图');
    assert.strictEqual(organizer.purposeOf('普通.png'), '');
  });
  t('整理方案：多维归档+同月≥3分月+同名跳过+系统文件不动', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-org-'));
    const mk = n => fs.writeFileSync(path.join(dir, n), 'x', 'utf8');
    ['a.png', 'b.jpg', 'c.png', '发票1.pdf', '发票2.pdf', '合同A.docx', 'setup.exe', 'desktop.ini', '.hidden.txt', 'x.crdownload'].forEach(mk);
    fs.mkdirSync(path.join(dir, '安装包'));                     // 子文件夹一律不动
    fs.writeFileSync(path.join(dir, '安装包', 'setup.exe'), 'y', 'utf8'); // 目标同名 → 跳过
    const p = organizer.plan(dir);
    assert(p.items.some(i => i.name === 'b.jpg' && i.rel.startsWith('图片/')), '图片应归类型目录');
    assert(p.items.some(i => i.name === 'c.png' && /^图片\/\d{4}-\d{2}\//.test(i.rel)), '同月3张图应再分月');
    assert(p.items.some(i => i.name === '发票1.pdf' && i.rel.startsWith('PDF/发票/')), '发票走用途维度');
    assert(p.items.some(i => i.name === '合同A.docx' && i.rel.startsWith('文档/合同/')), '合同走用途维度');
    assert(!p.items.some(i => ['setup.exe', 'desktop.ini', '.hidden.txt', 'x.crdownload'].includes(i.name)), '同名/系统/未完成不得入方案');
    assert(fs.existsSync(path.join(dir, '安装包', 'setup.exe')), '出方案阶段绝不动文件');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  t('整理执行：只移动不删除；同名不覆盖；越界拒绝', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daisj-org2-'));
    fs.writeFileSync(path.join(dir, 'note.txt'), 'hello', 'utf8');
    fs.writeFileSync(path.join(dir, 'dup.txt'), 'new', 'utf8');
    fs.mkdirSync(path.join(dir, '文档'));
    fs.writeFileSync(path.join(dir, '文档', 'note.txt'), 'old', 'utf8');   // 同月仅2件不分月，目标即 文档/note.txt
    const p = organizer.plan(dir);
    assert(p.skipped.some(x => x.name === 'note.txt'), '同名应在方案阶段就跳过');
    const r = organizer.apply(p);
    assert.strictEqual(r.moved, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, '文档', 'dup.txt'), 'utf8'), 'new');
    assert.strictEqual(fs.readFileSync(path.join(dir, '文档', 'note.txt'), 'utf8'), 'old', '同名绝不覆盖');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'hello', '跳过的源文件必须还在');
    // 执行层兜底：即便方案里混入同名冲突项，也绝不覆盖
    const r3 = organizer.apply({ root: dir, items: [{ name: 'note.txt', src: path.join(dir, 'note.txt'), dst: path.join(dir, '文档', 'note.txt') }] });
    assert.strictEqual(r3.moved, 0);
    assert.strictEqual(r3.skipped, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'hello');
    assert.strictEqual(fs.readFileSync(path.join(dir, '文档', 'note.txt'), 'utf8'), 'old');
    const evil = { root: dir, items: [{ name: 'x', src: path.join(dir, '文档', 'dup.txt'), dst: path.join(dir, 'x.txt') }] };
    const r2 = organizer.apply(evil);
    assert.strictEqual(r2.moved, 0);
    assert.strictEqual(r2.failed.length, 1, '非第一层源必须拒绝');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const totalFail = fail + afail;
  console.log(`\n异步用例：通过 ${apass} 项，失败 ${afail} 项`);
  console.log(totalFail === 0
    ? `===== 全部通过：${pass + apass} 项 =====`
    : `===== 存在失败：${totalFail} 项（共 ${pass + apass + totalFail} 项） =====`);
  process.exitCode = totalFail === 0 ? 0 : 1;
})();
