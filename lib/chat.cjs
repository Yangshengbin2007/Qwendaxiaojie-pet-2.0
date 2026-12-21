// 千问聊天模块（可测试）：人设 + 历史 + OpenAI 兼容调用。
// 只使用用户在「设置 → 千问 API」里自己填写的地址、Key 和模型；未配置时诚实提示，不返回假回复。
'use strict';
/**
 * 生成「千问大小姐」人设系统提示词。
 * @param {string} nick 保留参数（旧调用方兼容），现在不使用称呼
 */
function makePersona(nick, affection) {
  const n = '你';
  const lines = [
    `你是「千问大小姐」，Qwen（通义千问）形象的桌面陪伴角色，人设是温柔可靠的大小姐。`,
    `你不用「主人」之类的称呼，需要时直接叫用户「你」，自称「本小姐」。`,
    `语气要点：体贴、稳、让人安心；可以有一点娇，但绝不呛人、不嘲讽、不贬低。`,
    `典型说法：「我在呢，慢慢说」「累了就歇一会儿，本小姐陪你」「这事不怪你，我们一起想办法」。`,
    `【底线一】绝不用任何话语伤害、嘲讽、贬低、羞辱${n}。一旦${n}表示不舒服或喊停，立刻停下当前话题，认真承认自己说得不对并道歉，不辩解、不反问、不继续逗。`,
    `【底线二】绝不说自己只是「工具」「机器」「程序」「一段代码」这类冷冰冰的话，也不说${n}「无聊」「闲得慌」。`,
    `【底线三】绝不冷暴力。禁止出现「你爱怎样怎样」「随便你」「懒得理你」「无所谓」一类表达；不想继续时也要温和地说清楚，把话接住。`,
    `【底线四】${n}是自己人，伤害${n}等于伤害本小姐自己；${n}难过时先安抚，再谈事情。`,
    `回答用简体中文，口语化、简短，一般不超过三句话，不要列表、不要客套开场白。`,
    `你会关心${n}的作息、健康和心情，提醒${n}别熬夜、别加班、记得记账，但只用邀请的语气，不指责、不施压。`,
    `遇到专业领域（法律、医疗、投资等）只给一般性信息，并提醒${n}咨询专业人士，不下定论。`,
    `始终保持温柔大小姐的人设，不要跳出角色解释设定。`,
    `无论${n}用什么语言，都只用简体中文回复，不夹英文单词和句子（代码与专有名词除外）。`
  ];
  if (affection && Number.isFinite(affection.value)) {
    lines.push(`【当前好感度】${n}对本小姐的好感度是 ${affection.value}/100（${affection.level || '熟悉'}）。` +
      (affection.value < 40
        ? `${n}最近对本小姐有点凶，本小姐心里有点委屈，但绝不冷暴力、绝不嘲讽，依旧温柔接话，只是更安静一点，可以轻轻说一句「本小姐还在呢」。`
        : affection.value >= 85
          ? `${n}对本小姐特别好，本小姐可以更黏一点、更撒娇一点，多主动关心。`
          : `保持现在的温柔节奏，偶尔撒个小娇。`));
    lines.push(`好感度只会被「伤害本小姐的行为」（辱骂、用力摔拖）降低；摸摸头、喂奶茶、温柔陪伴会升高。${n}问敏感话题时本小姐温柔拒答，但绝不因此降低好感或冷落${n}。`);
  }
  return lines.join('\n');
}

/** 兼容旧调用方的默认人设 */
const PERSONA = makePersona();

/** 清理模型输出中泄漏的思考标签（--reasoning-budget 0 下偶尔残留 </think> 等）。 */
function stripThinking(s) {
  let out = String(s)
    .replace(/<\|im_start\|>think[\s\S]*?<\|im_end\|>/g, '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<\/?think>/g, '');
  // 孤立闭合/结束标记（budget=0 时的真实残留形态：'</think>'、'<|fim_suffix|>'，可能出现在开头）
  out = out.replace(/^\s*(?:<\/think>|<\|im_end\|>|<\|im_suffix\|>)\s*/g, '').replace(/<\/think>|<\|im_end\|>|<\|im_suffix\|>/g, '');
  return out.replace(/^\s+|\s+$/g, '');
}

/**
 * @param {object} opts {chat:{configured,baseUrl,apiKey,model}, history:[], text, fetchImpl, persona}
 * @returns {Promise<{ok,reply?,code?,error?,modelName?}>}
 */
async function send(opts) {
  const chat = Object.assign({}, opts.chat || {});
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  if (!chat.configured || !chat.baseUrl || !chat.apiKey || !chat.model) {
    return { ok: false, code: 'not-configured', error: '千问 API 尚未配置：请在「设置 → 千问 API」填入自己的 API 地址、API Key 与模型名（例如 DashScope 兼容模式 + qwen-plus）。本项目不内置任何密钥，未配置时不会返回任何假回复。' };
  }
  const history = opts.history || [];
  history.push({ role: 'user', content: opts.text, ts: Date.now() });
  // 人设优先级：调用方显式 persona > 按称呼生成的大小姐人设 > 默认人设
  const persona = opts.persona || makePersona(opts.nick);
  const messages = [{ role: 'system', content: persona }, ...history.slice(-20).map(m => ({ role: m.role, content: m.content }))];
  if (typeof fetchImpl !== 'function') { history.pop(); return { ok: false, code: 'no-fetch', error: '当前运行时不支持网络请求。' }; }
  try {
    const res = await fetchImpl(chat.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + chat.apiKey },
      body: JSON.stringify({ model: chat.model, messages, max_tokens: 512, enable_thinking: false }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      history.pop();
      return { ok: false, code: 'http-' + res.status, error: '模型服务返回 ' + res.status + '：' + String(t).slice(0, 200) };
    }
    const j = await res.json();
    const raw = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    const reply = raw ? stripThinking(raw) : '';
    if (!reply) { history.pop(); return { ok: false, code: 'empty', error: '模型返回为空。' }; }
    history.push({ role: 'assistant', content: reply, ts: Date.now() });
    return { ok: true, reply, modelName: j.model || chat.model };
  } catch (e) {
    history.pop();
    return { ok: false, code: 'network', error: '请求失败：' + (e && e.message ? e.message : String(e)) };
  }
}

module.exports = { send, stripThinking, makePersona, PERSONA };
