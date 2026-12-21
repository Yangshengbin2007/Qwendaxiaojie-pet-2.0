// lib/voice.cjs —— 实时语音：DashScope 声音复刻 + 合成缓存（Key 只落本机）
// 设计：
//   1) 说话出口 synthesize(text)：先查 data/voice-cache/ 缓存（同文本秒回），
//      未命中调云端合成，wav 落缓存后返回绝对路径。
//   2) 音色优先级：用户复刻的音色（voice.json 里登记的 voiceId+model）→ 失败自动
//      降级到系统音色（qwen3-tts-flash + Cherry），并把克隆链路标记为不可用，不再
//      反复撞墙浪费请求。
//   3) enrollXinhai()：用 data/voice-ref.wav（心海参考音频）向复刻接口逐个尝试
//      目标模型；成功只说明"音色存上了"，能否合成以第一次真实调用为准。
// 费用：复刻 ¥0.01/次；合成按字符计费，一句约 0.1~1 分钱；缓存命中免费。
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = 'https://dashscope.aliyuncs.com/api/v1';
// Token Plan 套餐专属网关：sk-sp 套餐 Key 只认这个地址（2026-12-20 实测）
const TP_API = 'https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1';
// 新一代合成走 SpeechSynthesizer 专用路径；旧 multimodal 路径只服务旧模型
const SYNTH_PATH = '/services/audio/tts/SpeechSynthesizer';
const LEGACY_SYNTH_PATH = '/services/aigc/multimodal-generation/generation';
const ENROLL_PATH = '/services/audio/tts/customization';
const ENROLL_EP = API + ENROLL_PATH;
// 复刻目标模型候选：套餐内新模型优先，旧 vc 模型兜底
const VC_TARGETS = ['qwen-audio-3.0-tts-plus', 'qwen3-tts-vc-2026-01-22', 'qwen3-tts-vc-realtime-2025-11-27'];
// 保底：套餐内实测可用的温暖女声；旧 Key 场景再降一级到 qwen3-tts-flash/Cherry
const FALLBACK_MODEL = 'qwen-audio-3.0-tts-plus';
const FALLBACK_VOICE = 'longanlingxin';
const LEGACY_MODEL = 'qwen3-tts-flash';
const LEGACY_VOICE = 'Cherry';
const ENROLLED_NAME = '珊瑚宫心海';

function sha1(s) { return crypto.createHash('sha1').update(String(s)).digest('hex'); }

/** 台词清洗：去舞台提示/ markdown 符号，限长 300（synthesize 与切段共用同一口径） */
function cleanText(text) {
  return String(text || '').replace(/【.*?】/g, '').replace(/[*_`#>]/g, '').trim().slice(0, 300);
}

/** 按句读切段：首段先合成先播，长句不再整句等云端。短段（<6字）并入相邻段避免碎音。 */
function splitSegments(text) {
  const t = cleanText(text);
  if (!t) return [];
  const parts = t.split(/(?<=[。！？；!?;])/).map(x => x.trim()).filter(Boolean);
  const segs = [];
  for (const p of parts) {
    if (segs.length && segs[segs.length - 1].length < 6) segs[segs.length - 1] += p;
    else segs.push(p);
  }
  if (segs.length > 1 && segs[segs.length - 1].length < 6) segs[segs.length - 2] += segs.pop();
  return segs.length ? segs : [t];
}

function createVoice(opts) {
  const dataDir = opts.dataDir;                     // .../data
  const getSettings = opts.getSettings;             // () => settings
  const log = opts.log || (() => {});               // (msg) => void
  const voiceFile = path.join(dataDir, 'voice.json');
  const cacheDir = path.join(dataDir, 'voice-cache');
  const refFile = path.join(dataDir, 'voice-ref.wav');
  fs.mkdirSync(cacheDir, { recursive: true });

  // 复刻登记信息：{ voiceId, model, name, enrolledAt, vcBroken }
  let info = { voiceId: '', model: '', name: ENROLLED_NAME, enrolledAt: 0, vcBroken: false };
  try { Object.assign(info, JSON.parse(fs.readFileSync(voiceFile, 'utf8')) || {}); } catch (_) {}
  function saveInfo() {
    // 原子写：先写临时文件再改名，避免写一半损坏登记信息
    try {
      const tmp = voiceFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(info, null, 2), 'utf8');
      fs.renameSync(tmp, voiceFile);
    } catch (e) { log('voice.json 保存失败: ' + e.message); }
  }

  function key() {
    const s = getSettings() || {};
    const v = (s.voice || {}).apiKey || (s.chat || {}).apiKey || '';
    return String(v || '').trim();
  }

  async function post(url, body, timeoutMs) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs || 60000)
    });
    return res.json().catch(() => ({}));
  }

  // 一次合成请求：成功返回 wav 的 Buffer
  // qwen-audio-* 新模型走 SpeechSynthesizer 专用路径；套餐 Key 走套餐网关，其余走公共地址
  async function synthOnce(model, voice, text) {
    const isNew = /^qwen-audio-/.test(model);
    const base = key().startsWith('sk-sp-') ? TP_API : API;
    const ep = base + (isNew ? SYNTH_PATH : LEGACY_SYNTH_PATH);
    const input = isNew ? { text, voice, format: 'wav', sample_rate: 24000 }
                        : { text, voice, language_type: 'Chinese' };
    const j = await post(ep, { model, input }, 90000);
    const a = j.output && j.output.audio;
    if (a && a.url) {
      const r = await fetch(a.url, { signal: AbortSignal.timeout(60000) });
      return Buffer.from(await r.arrayBuffer());
    }
    if (a && a.data) return Buffer.from(a.data, 'base64');
    const msg = String((j && (j.message || j.code)) || '无音频返回');
    const err = new Error(msg);
    err.retryable = /Model not exist|not licensed|Invalid voice|url error|invalid_api_key|InvalidApiKey/i.test(msg); // 换下一条链路重试
    throw err;
  }

  const inflight = new Map(); // hash -> Promise，防同一句并发重复合成

  /** 当前生效音色（与 synthesize 的缓存键口径一致） */
  function primaryVoiceNow() {
    const s = getSettings() || {};
    const override = (s.voice || {});
    return (override.voice && override.model) ? override.voice
      : (!info.vcBroken && info.voiceId ? info.voiceId : FALLBACK_VOICE);
  }
  /** 该句在当前音色下是否已有可用缓存（预热跳过用） */
  function isCached(text) {
    const t = cleanText(text);
    if (!t) return false;
    const f = path.join(cacheDir, sha1(primaryVoiceNow() + '|' + t) + '.wav');
    try { return fs.existsSync(f) && fs.statSync(f).size > 1000; } catch (_) { return false; }
  }

  /**
   * 长句提速：首段立即合成（命中缓存则秒回），其余段并行合成、按原顺序返回。
   * @returns {{segs:string[], first:Promise<object>, rest:Promise<object[]>}}
   */
  function synthesizeFirst(text) {
    const segs = splitSegments(text);
    if (!segs.length) return { segs: [], first: Promise.resolve({ ok: false, code: 'empty' }), rest: Promise.resolve([]) };
    const first = synthesize(segs[0]);
    const rest = Promise.all(segs.slice(1).map(s => synthesize(s)));
    return { segs, first, rest };
  }

  /**
   * 批量预热：串行合成入缓存（句间隔 350ms 防限流），已缓存的直接跳过。
   * 只在语音开关开启且有 Key 时干活；失败不重试（下次真实说话仍会按需合成）。
   */
  async function prewarm(lines) {
    const list = [...new Set((lines || []).map(cleanText).filter(Boolean))];
    const vs = (getSettings() || {}).voice || {};
    if (!vs.enabled || !key()) return { total: list.length, cached: 0, done: 0, failed: 0, skipped: true };
    let cached = 0, done = 0, failed = 0;
    for (const t of list) {
      if (isCached(t)) { cached++; continue; }
      const r = await synthesize(t).catch(() => ({ ok: false }));
      if (r && r.ok) done++; else failed++;
      await new Promise(res => setTimeout(res, 350));
    }
    log('voice 预热完成：共' + list.length + '句 缓存' + cached + ' 新合成' + done + ' 失败' + failed);
    return { total: list.length, cached, done, failed };
  }

  /**
   * 把一句话合成成 wav 文件。
   * @returns {Promise<{ok:boolean, file?:string, voice?:string, error?:string, code?:string}>}
   */
  async function synthesize(text) {
    const t = cleanText(text);
    if (!t) return { ok: false, code: 'empty' };
    const s = getSettings() || {};
    const override = (s.voice || {}); 
    // 缓存键必须带"当前生效音色"，否则换音色后仍会复用旧嗓音的录音
    const primaryVoice = (override.voice && override.model) ? override.voice
      : (!info.vcBroken && info.voiceId ? info.voiceId : FALLBACK_VOICE);
    const cacheKey = sha1(primaryVoice + '|' + t);
    const cached = path.join(cacheDir, cacheKey + '.wav');
    if (isCached(t)) {
      return { ok: true, file: cached, voice: primaryVoice === info.voiceId ? ENROLLED_NAME : primaryVoice };
    }
    // 缓存命中免费；只有真要联网合成才需要 Key
    if (!key()) return { ok: false, code: 'nokey', error: '未配置 API Key' };
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);

    const p = (async () => {
      try {
        // 候选音色序列：设置里手填的 > 复刻登记的（未标记坏） > 系统保底
        const cands = [];
        if (override.voice && override.model) cands.push({ model: override.model, voice: override.voice });
        if (!info.vcBroken && info.voiceId && info.model && !(override.voice && override.model)) cands.push({ model: info.model, voice: info.voiceId });
        if (override.voice && override.model) cands.push({ model: FALLBACK_MODEL, voice: FALLBACK_VOICE });
        else cands.push({ model: FALLBACK_MODEL, voice: override.voice === ENROLLED_NAME ? FALLBACK_VOICE : (override.voice || FALLBACK_VOICE) });
        cands.push({ model: LEGACY_MODEL, voice: LEGACY_VOICE }); // 旧 Key 场景的最终兜底
        let lastErr = null;
        for (const c of cands) {
          try {
            const buf = await synthOnce(c.model, c.voice, t);
            if (info.voiceId && c.voice === info.voiceId && info.vcBroken) { info.vcBroken = false; saveInfo(); }
            fs.writeFileSync(cached, buf);
            log('voice 合成 ok model=' + c.model + ' bytes=' + buf.length);
            return { ok: true, file: cached, voice: c.voice === info.voiceId ? ENROLLED_NAME : c.voice };
          } catch (e) {
            lastErr = e;
            if (!e.retryable) break;
            if (info.voiceId && c.voice === info.voiceId) { info.vcBroken = true; saveInfo(); log('voice 克隆链路不可用（' + e.message.slice(0, 60) + '），降级系统音色'); }
          }
        }
        return { ok: false, code: 'synth', error: (lastErr && lastErr.message || '合成失败').slice(0, 120) };
      } finally { inflight.delete(cacheKey); }
    })();
    inflight.set(cacheKey, p);
    return p;
  }

  /** 用本机参考音频复刻心海音色。
   *  复刻服务只在按量付费通道开通（套餐网关不含），故 chat Key 也作候选；
   *  新目标模型用新版 voice-enrollment/create_voice 参数，旧 vc 目标用旧版参数。 */
  async function enrollXinhai() {
    if (!key()) return { ok: false, code: 'nokey', error: '未配置 API Key' };
    if (!fs.existsSync(refFile)) return { ok: false, code: 'noref', error: '缺少参考音频 voice-ref.wav' };
    const dataUrl = 'data:audio/wav;base64,' + fs.readFileSync(refFile).toString('base64');
    const s = getSettings() || {};
    const keys = [...new Set([key(), String((s.chat || {}).apiKey || '').trim()].filter(Boolean))];
    const bases = [...new Set([API, TP_API])];
    const tried = [];
    for (const tm of VC_TARGETS) {
      const isNew = /^qwen-audio-/.test(tm);
      for (const ep of bases) {
        for (const k of keys) {
          try {
            const body = isNew
              ? { model: 'voice-enrollment', input: { action: 'create_voice', target_model: tm, prefix: 'xinhai', audio: dataUrl, language_hints: ['zh'], max_prompt_audio_length: 30, enable_preprocess: true } }
              : { model: 'qwen-voice-enrollment', input: { action: 'create', target_model: tm, preferred_name: 'xinhai', audio: { data: dataUrl } } };
            const res = await fetch(ep + ENROLL_PATH, {
              method: 'POST',
              headers: { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(120000)
            });
            const j = await res.json().catch(() => ({}));
            const vid = (j.output && (j.output.voice_id || j.output.voice)) || '';
            if (vid) {
              info = { voiceId: vid, model: tm, name: ENROLLED_NAME, enrolledAt: Date.now(), vcBroken: false };
              // 立刻拿一句真实合成验证克隆链路是否可用；不通就当场标记降级
              let v = false;
              try { await synthOnce(tm, vid, '本小姐试音。'); v = true; }
              catch (e) { info.vcBroken = true; log('voice 克隆合成验证失败: ' + String(e.message).slice(0, 80)); }
              saveInfo();
              log('voice 复刻成功 target=' + tm + ' 合成验证=' + (v ? 'OK' : '失败(降级系统音色)'));
              return { ok: true, voiceId: vid, model: tm, usable: v, note: v ? '心海音色已就绪' : '音色已登记，但合成模型未开通，说话暂用系统音色' };
            }
            tried.push(tm + ': ' + String(j.message || j.code || '失败').slice(0, 50));
          } catch (e) { tried.push(tm + ': ' + e.message.slice(0, 50)); }
        }
      }
    }
    return { ok: false, code: 'enroll', error: '复刻均未成功（' + tried.slice(0, 4).join('；') + '）。多为该 Key 未开通声音复刻模型。' };
  }

  function status() {
    return {
      hasKey: !!key(),
      hasRef: fs.existsSync(refFile),
      voiceId: info.voiceId, model: info.model, vcBroken: info.vcBroken,
      name: info.voiceId ? info.name : '',
      fallback: FALLBACK_MODEL + '/' + FALLBACK_VOICE
    };
  }

  return { synthesize, synthesizeFirst, prewarm, splitSegments, enrollXinhai, status, FALLBACK_MODEL, FALLBACK_VOICE };
}

module.exports = { createVoice };
