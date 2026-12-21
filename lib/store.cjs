// 设置存储：JSON 文件，原子写。
// 用户数据目录：开发/便携模式为包根 data\，安装版为 %APPDATA%\千问大小姐桌宠。
// 敏感项（chat.apiKey）只落在本机用户数据目录，绝不写入代码库或安装包。
'use strict';
/** 桌宠大小可自由调节的范围（相对 480 像素高的原始尺寸） */
const SCALE_MIN = 0.2, SCALE_MAX = 1.5;
function clampScale(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < SCALE_MIN || n > SCALE_MAX) return fallback;
  return Math.round(n * 100) / 100;
}
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  nick: '',                // 旧版称呼设置，已不再使用
  volume: 70,              // 0-100，素材音频音量
  petCount: 1,             // 同屏数量（大小姐本体，可多开）
  scale: 0.5,              // 桌宠大小（默认 50%，约 240 像素高），严格等比
  city: '成都',             // 天气城市（下雨递伞用）
  milkteaMinutes: 60,      // 送奶茶间隔（分钟）
  offWorkTime: '18:00',    // 下班拦截时间 HH:mm
  blockReal: true,         // 真的挡住：false 时只播动画不挡点击
  blockTimeoutMin: 10,     // 拦截自动解除分钟数（保险）
  rainEnabled: true,       // 下雨递伞开关
  rainTime: '17:30',       // 每天检查明天天气的时刻 HH:mm
  notifyEnabled: true,     // 接收「任务做完 / 需要帮忙」通知
  notifyPort: 18620,       // 本机通知端口（只监听 127.0.0.1，不对外）
  rainChanceThreshold: 50, // 降雨概率阈值（%），达到即视为「有雨」
  chat: { configured: false, baseUrl: '', apiKey: '', model: '' },
  // 看屏解说：默认关闭，需用户在设置里主动开启；interval 为自动讲解间隔（秒），model 留空表示沿用聊天模型
  comment: { enabled: false, interval: 30, model: '' },
  // 随机温柔闲聊：默认关闭，intervalMin 为平均间隔（分钟），实际会 ±40% 抖动避免机械化
  gentle: { enabled: false, intervalMin: 25, idleOnly: true },
  // 陪伴编排（阶段4）：早安每天一次、久坐提醒喝水、随机撒娇；默认开，频率有上限
  companion: { enabled: true, morning: true, waterMin: 90, coquetMin: 25 },
  // 总在最前：默认开启。开启时由主进程周期重申置顶并抬到档首，
  // 避免被别的置顶窗口/最大化窗口压住后点不动、拖不动。
  pin: true,
  // 记事提醒安静模式：true=到点不冒泡打扰（系统通知照发），默认关
  remindPaused: false,
  // 实时语音：默认关闭。apiKey 留空即沿用聊天配置里的 Key；
  // voice/model 留空表示用复刻登记的音色（voice.json），都拿不到时用系统音色。
  voice: { enabled: false, apiKey: '', voice: '', model: '' },
  // 开机自启：默认开启，注册到系统登录项，设置里可关
  autostart: true,
  // 性格三档：gentle 温柔（默认）/ tsundere 傲娇 / sharp 毒舌，全部守四条底线
  personality: 'gentle',
  hidden: false
};

/** 校验 HH:mm（允许 1~2 位，统一补零），非法则回退默认值 */
function sanitizeTime(v, fallback) {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(v || '').trim());
  if (!m) return fallback;
  const h = Number(m[1]), mi = Number(m[2]);
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return fallback;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}

/**
 * 数值夹取：只接受「有限数字」，非法（NaN/字符串/超界）才回退默认值。
 * 不用 `v || fallback`——那样会把合法的下界 0（如静音音量）误判为非法。
 * @param {*} v 原始值
 * @param {number} min 合法下界（含）
 * @param {number} max 合法上界（含）
 * @param {number} fallback 非法时的回退值
 * @param {boolean} [intOnly] 是否只接受整数（默认 true）
 */
function num(v, min, max, fallback, intOnly) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  if (n < min || n > max) return fallback;
  return (intOnly === false) ? n : Math.round(n);
}

function load(file, overrides) {
  let s;
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    s = Object.assign({}, DEFAULTS, overrides || {}, obj, {
      chat: Object.assign({}, DEFAULTS.chat, obj.chat || {}),
      comment: Object.assign({}, DEFAULTS.comment, obj.comment || {}),
      gentle: Object.assign({}, DEFAULTS.gentle, obj.gentle || {}),
      companion: Object.assign({}, DEFAULTS.companion, obj.companion || {}),
      voice: Object.assign({}, DEFAULTS.voice, obj.voice || {})
    });
  } catch {
    // 读取/解析失败也不能复用 DEFAULTS 里的子对象引用，否则净化时会写脏默认值
    s = Object.assign({}, DEFAULTS, overrides || {}, {
      chat: Object.assign({}, DEFAULTS.chat),
      comment: Object.assign({}, DEFAULTS.comment),
      gentle: Object.assign({}, DEFAULTS.gentle),
      companion: Object.assign({}, DEFAULTS.companion),
      voice: Object.assign({}, DEFAULTS.voice)
    });
  }
  // 逐项净化：防止手改设置文件导致主循环拿到非法值。
  // 统一规则：非有限数 / 超出合法区间 → 回退默认值（不用 `||`，以免合法的 0 被误判）。
  s.nick = String(s.nick || DEFAULTS.nick).slice(0, 12) || DEFAULTS.nick;
  s.volume = num(s.volume, 0, 100, DEFAULTS.volume);          // 0=静音，是合法值
  s.petCount = num(s.petCount, 1, 6, DEFAULTS.petCount);
  s.scale = clampScale(s.scale, DEFAULTS.scale);
  s.city = String(s.city || DEFAULTS.city).trim() || DEFAULTS.city;
  s.milkteaMinutes = num(s.milkteaMinutes, 1, 1440, DEFAULTS.milkteaMinutes);
  s.offWorkTime = sanitizeTime(s.offWorkTime, DEFAULTS.offWorkTime);
  s.rainTime = sanitizeTime(s.rainTime, DEFAULTS.rainTime);
  s.notifyEnabled = s.notifyEnabled !== false;
  s.notifyPort = num(s.notifyPort, 1024, 65535, DEFAULTS.notifyPort);
  s.blockReal = s.blockReal !== false;
  s.pin = s.pin !== false;              // 总在最前：默认开，只有显式 false 才关
  s.autostart = s.autostart !== false;  // 开机自启：默认开，只有显式 false 才关
  s.remindPaused = s.remindPaused === true; // 记事安静模式：默认不安静，只有显式 true 才静音
  s.personality = ['gentle', 'tsundere', 'sharp'].includes(s.personality) ? s.personality : 'gentle';
  s.rainEnabled = s.rainEnabled !== false;
  s.blockTimeoutMin = num(s.blockTimeoutMin, 1, 180, DEFAULTS.blockTimeoutMin);
  s.rainChanceThreshold = num(s.rainChanceThreshold, 1, 100, DEFAULTS.rainChanceThreshold);
  // API Key 只做类型收敛，不打印、不外发
  s.chat.baseUrl = String(s.chat.baseUrl || '').trim();
  s.chat.apiKey = String(s.chat.apiKey || '').trim();
  s.chat.model = String(s.chat.model || '').trim();
  s.chat.configured = !!(s.chat.baseUrl && s.chat.apiKey && s.chat.model);
  // 看屏解说配置净化：开关只认真假，间隔限 5~3600 秒，视觉模型名可空（空=沿用聊天模型）
  s.comment.enabled = s.comment.enabled === true;
  s.comment.interval = num(s.comment.interval, 5, 3600, DEFAULTS.comment.interval);
  s.comment.model = String(s.comment.model || '').trim();
  // 随机闲聊配置净化
  s.gentle.enabled = s.gentle.enabled === true;
  s.gentle.intervalMin = num(s.gentle.intervalMin, 5, 720, DEFAULTS.gentle.intervalMin);
  s.gentle.idleOnly = s.gentle.idleOnly !== false;
  // 陪伴编排配置净化：默认开，只有显式 false 才关；间隔夹取防刷屏
  s.companion.enabled = s.companion.enabled !== false;
  s.companion.morning = s.companion.morning !== false;
  s.companion.waterMin = num(s.companion.waterMin, 30, 240, DEFAULTS.companion.waterMin);
  s.companion.coquetMin = num(s.companion.coquetMin, 15, 240, DEFAULTS.companion.coquetMin);
  // 实时语音配置净化：开关只认真假；Key/音色/模型仅做类型收敛，不打印不外发
  s.voice.enabled = s.voice.enabled === true;
  s.voice.apiKey = String(s.voice.apiKey || '').trim();
  s.voice.voice = String(s.voice.voice || '').trim();
  s.voice.model = String(s.voice.model || '').trim();
  return s;
}

function save(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

module.exports = { DEFAULTS, load, save, sanitizeTime, clampScale, SCALE_MIN, SCALE_MAX };
