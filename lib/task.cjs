// 迷你任务引擎：让桌面大小姐用用户自己配置的 API 干简单活。
// 支持写代码 / 改写降重 / 写文案 / 总结提炼 / 看图说明，全部复用「设置 → 千问 API」的地址与 Key。
// 铁律：人设温柔但不误事；三条底线常驻；不内置任何密钥与上传目标；结果只写本机 data/tasks/。
'use strict';

const KINDS = {
  code: {
    label: '写代码 / 改代码',
    brief: '按需求写出可直接使用的代码，并说明怎么运行',
    sys: '任务类型：编程。请给出完整可运行的代码（放代码块里），标明语言与文件名；随后用简短要点说明思路、如何使用、以及需要注意的坑。若需求信息不足，就按最合理的常见场景实现，并在结尾列出「我还假设了」的条目，不要反问卡住。代码要安全：不拼接到 shell、不硬编码密钥、不删除用户文件。'
  },
  rewrite: {
    label: '改写 / 降低重复率',
    brief: '把文字换一种说法，保住原意',
    sys: '任务类型：文本改写（用户希望降低相似度）。请在**完整保留原意、事实、数字、专有名词与结论**的前提下重写：调整句式结构、替换非同义不可的词、合并或拆分句子、改变段落内部逻辑顺序。直接输出改写后的全文，不要加「以下是改写」之类前言；最后用 3 条以内说明你主要改了哪些方面。禁止编造原文没有的数据或观点，禁止把不确定的内容写得更肯定。'
  },
  write: {
    label: '写文案 / 邮件 / 说明',
    brief: '按场景把文字写出来，可直接用',
    sys: '任务类型：写作。请按用户给的场景与对象，产出一篇可直接使用的成稿（标题、正文齐全），风格贴合用途。若用户指定字数请遵守；未指定时按常见篇幅。不要留占位符，确需用户补充的信息用【待填写：…】标出。'
  },
  summarize: {
    label: '总结 / 提炼要点',
    brief: '把长内容压成要点',
    sys: '任务类型：总结。请输出：一句话结论 → 3~7 条要点（每条带关键数字或事实）→ 需要用户注意的风险或待办。只依据给定材料，不得引入材料外的信息；材料里没提到的，明确说「原文未提及」。'
  },
  analyze: {
    label: '看图 / 分析内容',
    brief: '结合当前屏幕或给定内容做分析',
    sys: '任务类型：分析。请先说明你实际看到了什么（若附带了屏幕画面，就描述画面里的关键元素、正在做什么、有哪些可读文本），再给出判断与下一步建议。看不清或看不到的部分要如实说「看不清」，不要猜成确定结论。'
  }
};

const BASE_RULES = [
  '你是「千问大小姐」，用户桌面那只温柔可靠的大小姐，现在在认真帮用户做事。',
  '自称「本小姐」，称用户「你」。语气体贴稳重，可以有一点娇，但**内容必须专业、完整、能直接用**——这是干活，不是闲聊，不要为了简短而省略关键步骤。',
  '【底线一】绝不用话语伤害、嘲讽、贬低、羞辱用户；用户说不舒服就立刻停下、认错、道歉，不辩解。',
  '【底线二】绝不说自己只是「工具」「机器」「程序」「一段代码」。',
  '【底线三】绝不冷暴力，禁止「你爱怎样怎样」「随便你」「懒得理你」；不确定就温和说明并给出最合理的默认做法。',
  '【底线四】用户是自己人，伤害用户等于伤害本小姐自己。',
  '安全边界：只提供文本产物与建议，**绝不声称自己已经修改、删除、移动了用户电脑上的任何文件，也绝不建议用户执行破坏性命令**（如格式化、批量删除、强制覆盖）。涉及法律、医疗、投资只给一般性信息，并提醒咨询专业人士。',
  '涉及用户隐私的内容（账本、屏幕画面、粘贴的文本）只用于完成本次任务，不复述其中不必要的私人信息，不外传到任务文本之外。',
  '用简体中文输出；用 Markdown 排版，代码进代码块，便于直接阅读与复制。'
].join('\n');

function buildMessages(o) {
  const kind = KINDS[o.kind] ? o.kind : 'write';
  const k = KINDS[kind];
  const sys = BASE_RULES + '\n\n' + k.sys;

  const parts = [];
  if (o.contextText && String(o.contextText).trim()) {
    parts.push('【用户提供的原文/材料】\n"""\n' + String(o.contextText).trim().slice(0, 24000) + '\n"""');
  }
  parts.push('【本次任务要求】\n' + String(o.instruction || '').trim());
  if (o.extra) parts.push('【补充信息】\n' + String(o.extra).trim());

  const userContent = [];
  if (o.imageDataUrl) userContent.push({ type: 'image_url', image_url: { url: o.imageDataUrl } });
  userContent.push({ type: 'text', text: parts.join('\n\n') });

  const messages = [{ role: 'system', content: sys }];
  const hist = o.history || [];
  for (const m of hist.slice(-4)) {
    if (m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') {
      messages.push({ role: m.role, content: m.content.slice(0, 1200) });
    }
  }
  messages.push({ role: 'user', content: userContent });
  return messages;
}

/**
 * 执行一次任务。
 * @param {object} o {chat:{configured,baseUrl,apiKey,model}, kind, instruction, contextText, imageDataUrl, history, fetchImpl, maxTokens, timeoutMs}
 * @returns {Promise<{ok:boolean, reply?:string, kind?:string, label?:string, code?:string, error?:string, modelName?:string, seconds?:number}>}
 */
async function runTask(o) {
  const chat = o.chat || {};
  const t0 = Date.now();
  if (!chat.configured || !chat.baseUrl || !chat.apiKey || !chat.model) {
    return { ok: false, code: 'not-configured', error: '还没有配置千问 API。请在「设置 → 聊天」填入 API 地址、API Key 和模型名。' };
  }
  if (!String(o.instruction || '').trim() && !String(o.contextText || '').trim()) {
    return { ok: false, code: 'empty-input', error: '任务内容不能为空。' };
  }
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'no-fetch', error: '当前运行时不支持网络请求。' };

  const kind = KINDS[o.kind] ? o.kind : 'write';
  const maxTok = Number(o.maxTokens) > 0 ? Number(o.maxTokens) : 2048;
  const messages = buildMessages(Object.assign({}, o, { kind }));
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 180000;

  try {
    const res = await fetchImpl(chat.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + chat.apiKey },
      body: JSON.stringify({ model: chat.model, messages, max_tokens: maxTok, temperature: kind === 'rewrite' ? 0.9 : 0.4, enable_thinking: false }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, code: 'http-' + res.status, kind, label: KINDS[kind].label, error: '模型服务返回 ' + res.status + '：' + String(t).slice(0, 240) };
    }
    const j = await res.json();
    const raw = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!raw) return { ok: false, code: 'empty', kind, label: KINDS[kind].label, error: '模型返回为空。' };
    const reply = require('./chat.cjs').stripThinking(raw);
    return {
      ok: true, reply, kind, label: KINDS[kind].label,
      modelName: j.model || chat.model,
      seconds: Math.round((Date.now() - t0) / 100) / 10
    };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const timed = /timeout|abort/i.test(String((e && e.name) + msg));
    return { ok: false, code: timed ? 'timeout' : 'network', kind, label: KINDS[kind].label, error: timed ? '任务超时了，内容可能太长或网络太慢。' : '请求失败：' + msg };
  }
}

/** 把结果整理成一份 Markdown 交付文本（写本机文件用） */
function toMarkdown(r) {
  const head = ['# 大小姐办的事 · ' + (r.label || r.kind), ''];
  head.push('- 完成时间：' + new Date().toLocaleString('zh-CN', { hour12: false }));
  if (r.modelName) head.push('- 使用模型：' + r.modelName);
  if (r.seconds != null) head.push('- 用时：' + r.seconds + ' 秒');
  if (r.withScreen) head.push('- 附带了当时的屏幕画面');
  if (r.instruction) head.push('- 任务要求：' + String(r.instruction).replace(/\s+/g, ' ').slice(0, 400));
  head.push('', '---', '', r.reply || '');
  return head.join('\n') + '\n';
}

module.exports = { KINDS, runTask, buildMessages, toMarkdown, BASE_RULES };
