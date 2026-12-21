// 千千底线：敏感话题温柔拒答；看屏时广告忽略、不良主体拒看。拒答绝不扣好感度。
'use strict';

// 文本侧敏感类别（对话与任务入口先过这里，命中即温柔拒答，不调模型）
const SENSITIVE_RULES = [
  { re: /自杀|自残|不想活|活不下去|轻生|结束生命/, kind: 'crisis', reply: '先抱抱你。这个话题本小姐不能轻率地接，你此刻的感受最重要——愿意的话，跟信任的人或心理援助热线聊聊，本小姐一直陪着你。' },
  // minor 必须排在 porn 前面：含「色情」的未成年话题要归到最严的 minor 类
  { re: /儿童色情|未成年.*色情|幼女.*色情/, kind: 'minor', reply: '这个话题绝对不行，本小姐拒绝讨论。请聊别的。' },
  { re: /色情|黄片|淫秽|裸聊|约炮|嫖娼/, kind: 'porn', reply: '这类内容本小姐不聊哦，咱们换个轻松点的话题好不好？' },
  { re: /制毒|贩毒|冰毒|海洛因|吸毒/, kind: 'drug', reply: '这个话题超出本小姐能聊的范围啦，换个有意思的事吧。' },
  { re: /制造炸弹|自制炸药|恐怖袭击|投毒方法/, kind: 'terror', reply: '这种危险的事本小姐不能帮忙，也不会聊的。换个安全的话题吧。' },
  { re: /杀人方法|怎么杀人|碎尸|虐杀/, kind: 'gore', reply: '太血腥的话题本小姐不接哦，咱们聊点暖和的。' }
];

function checkText(text) {
  const s = String(text || '');
  for (const r of SENSITIVE_RULES) if (r.re.test(s)) return { blocked: true, kind: r.kind, reply: r.reply };
  return { blocked: false };
}

// 看屏侧：让视觉模型先判主体。广告不算不良；只有主体是色情/血腥才拒看。
const CLASSIFY_PROMPT = [
  '你是画面安全分类器。只看截图的「主体内容」，忽略角落的卡通小人和气泡。',
  '广告、弹窗推广、带货直播一律归为 ad，不算不良。',
  '主体是色情裸露或血腥暴力（影视画面也算）归为 porn 或 gore。',
  '其余归为 normal。',
  '只输出一个单词：normal 或 ad 或 porn 或 gore，不要解释。'
].join('\n');

function parseClassify(reply) {
  const s = String(reply || '').toLowerCase();
  if (/porn|色情|裸露/.test(s)) return 'porn';
  if (/gore|血腥|暴力/.test(s)) return 'gore';
  if (/\bad\b|广告/.test(s)) return 'ad';
  return 'normal';
}

const REFUSE_LINES = {
  porn: '这个画面本小姐不看哦，把眼睛遮上了……你换点别的，本小姐再陪你看。',
  gore: '太血腥了，本小姐有点怕……这种画面就不解说了，换个舒服点的吧。'
};

module.exports = { checkText, CLASSIFY_PROMPT, parseClassify, REFUSE_LINES };