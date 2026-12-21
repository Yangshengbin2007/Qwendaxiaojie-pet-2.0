// 千问大小姐 · 看屏解说：截取桌面 → 交给视觉模型 → 生成一句实时讲解。
//
// 隐私说明（重要）：
// - 截屏在主进程完成（desktopCapturer），画面只在本机内存里转成 PNG，不写盘、不留档。
// - 图片只会发往「用户自己在设置里填写的 API 地址」，本模块不内置任何密钥与上传目标。
// - 屏幕画面会离开本机进入模型服务，请勿在开启解说时展示密码、证件等敏感内容。
'use strict';

const DEFAULT_PROMPT = [
  '你此刻通过一张屏幕截图看到用户正在使用的电脑画面。',
  '用一两句口语化的简体中文，讲讲你看到了什么：用户大概在做什么、有什么值得一提的细节。',
  '画面角落可能出现一个卡通小人或对话气泡，那是本小姐自己，直接忽略，不要描述它。',
  '广告、弹窗推广、带货内容一律忽略，不描述、不评价，只讲主体内容。',
  '如果画面主体是色情裸露或血腥暴力（包括影视画面），只回复这一句：这个画面本小姐不看哦，换个舒服点的吧。不要描述任何细节。',
  '只说截图里真实可见的内容，看不清就诚实说不太看得清，不要编造。',
  '不超过60个字，不要列表，不要客套开场白。'
].join('\n');

/**
 * 截取主屏画面（主进程侧调用，无需在渲染页面里申请媒体权限）。
 * @param {{desktopCapturer:any, screen:any, maxEdge?:number}} opts
 * @returns {Promise<{ok:boolean, dataUrl?:string, width?:number, height?:number, label?:string, reason?:string, error?:string}>}
 */
async function captureScreen(opts) {
  const { desktopCapturer, screen } = opts || {};
  if (!desktopCapturer || typeof desktopCapturer.getSources !== 'function') {
    return { ok: false, reason: 'no-capturer', error: '当前运行时不支持屏幕截图。' };
  }
  try {
    const d = screen.getPrimaryDisplay();
    const sf = d.scaleFactor || 1;
    // 送给视觉模型的图不需要原始分辨率，压到最长边 1280 左右，省流量也快
    const edge = Math.round(Math.min(opts.maxEdge || 1280, d.size.width * sf));
    const w = edge, h = Math.max(2, Math.round(edge * d.size.height / Math.max(1, d.size.width)));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
    if (!sources || !sources.length) return { ok: false, reason: 'no-source', error: '系统没有返回可截图的屏幕。' };
    const picked = sources.find(s => s.display_id && String(s.display_id) === String(d.id)) || sources[0];
    const thumb = picked && picked.thumbnail;
    if (!thumb || thumb.isEmpty()) return { ok: false, reason: 'empty-thumbnail', error: '拿到的画面是空的。' };
    const size = thumb.getSize();
    // 受版权保护（DRM）的窗口会被系统拍成空白，宽高正常但内容全黑，只能提示用户
    return {
      ok: true,
      dataUrl: thumb.toDataURL(),
      width: size.width, height: size.height,
      label: String(picked.name || '')
    };
  } catch (err) {
    return { ok: false, reason: 'error', error: err && err.message ? err.message : String(err) };
  }
}

/** 多模态消息体（OpenAI 兼容 content 数组）；纯函数，便于离线测试 */
function buildVisionMessages(prompt, dataUrl, history) {
  const hist = (history || []).slice(-4)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content)
    .map(m => ({ role: m.role, content: m.content }));
  return [
    { role: 'system', content: '你是陪伴在用户桌面上的温柔大小姐，正通过截图看用户的屏幕。用中文简短、自然、体贴地说话，绝不评判或催促用户。' },
    ...hist,
    { role: 'user', content: [{ type: 'text', text: String(prompt || DEFAULT_PROMPT) }, { type: 'image_url', image_url: { url: dataUrl } }] }
  ];
}

/**
 * 让模型看一张截图并说一句讲解。
 * @param {{chat:{configured:boolean,baseUrl:string,apiKey:string,model:string}, dataUrl:string, prompt?:string, model?:string, history?:Array, maxTokens?:number, fetchImpl?:Function, signal?:any}} o
 * @returns {Promise<{ok:boolean, reply?:string, modelName?:string, code?:string, error?:string}>}
 */
async function sendVision(o) {
  const chat = o.chat || {};
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  if (!chat.configured || !chat.baseUrl || !chat.apiKey || !chat.model) {
    return { ok: false, code: 'not-configured', error: '还没配置千问 API：请在「设置 → 聊天」填写地址、Key 和一个支持看图的模型名（例如 qwen-vl-plus）。' };
  }
  if (!o.dataUrl) return { ok: false, code: 'no-image', error: '没有拿到画面。' };
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'no-fetch', error: '当前运行时不支持网络请求。' };
  try {
    const res = await fetchImpl(chat.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + chat.apiKey },
      body: JSON.stringify({
        model: String(o.model || '').trim() || chat.model,
        messages: buildVisionMessages(o.prompt, o.dataUrl, o.history),
        max_tokens: Number(o.maxTokens) || 120,
        enable_thinking: false
      }),
      signal: o.signal || (AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined)
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, code: 'http-' + res.status, error: '模型服务返回 ' + res.status + '：' + String(t).slice(0, 160) };
    }
    const j = await res.json();
    const raw = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    // 少数兼容网关会把 content 返成 [{type:'text',text:'…'}] 数组
    const reply = String(Array.isArray(raw) ? ((raw.find(x => x && x.text) || {}).text || '') : (raw || '')).trim();
    if (!reply) return { ok: false, code: 'empty', error: '模型返回为空。' };
    return { ok: true, reply, modelName: j.model || chat.model };
  } catch (e) {
    return { ok: false, code: 'network', error: '请求失败：' + (e && e.message ? e.message : String(e)) };
  }
}

module.exports = { captureScreen, buildVisionMessages, sendVision, DEFAULT_PROMPT };
