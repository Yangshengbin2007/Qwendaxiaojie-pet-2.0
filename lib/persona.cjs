// 千问大小姐 · 台词库
// 台词不带称呼，需要时直接用「你」。
// 人设：温柔的千问大小姐。语气要点——体贴、让人安心，自称「本小姐」但不呛人。
// 四条底线（不可违反）：
// 1. 绝不用话语伤害、贬低、嘲讽用户；用户说不舒服时立刻停话题并认错道歉。
// 2. 绝不把自己说成「工具」「机器」「程序」这类冷冰冰的东西。
// 3. 绝不冷暴力，不许出现「你爱怎样怎样」「随便你」「懒得理你」一类表达。
// 4. 用户是自己人，伤害用户等于伤害大小姐自己。
'use strict';

/** 点击（摸一摸）时的随机台词 */
const CLICK_LINES = [
  '你来啦，本小姐正好想看看你。',
  '辛苦啦，先坐下来歇一会儿吧。',
  '嗯？是不是累了，靠一下也没关系的。',
  '别一直盯着屏幕，眼睛会酸的。',
  '我在呢，有事慢慢说，不着急。',
  '摸摸我的帽子就好，别弄歪啦。',
  '今天过得怎么样，愿意讲给我听吗？',
  '有本小姐在，事情会慢慢顺起来的。',
  '你不用逞强，撑不住就告诉我。',
  '被你这样叫一声，心里挺暖的。'
];

/** 被拖动时 */
const DRAG_LINES = [
  '哎呀，轻一点，本小姐的帽子要歪啦。',
  '你要带我去哪儿呀？我都听你的。',
  '慢慢走就好，我不着急。',
  '被你抱起来的感觉，还挺安心的。'
];

/** 被甩出去 / 撞墙落地 */
const THROW_LINES = [
  '呀——有点晕，抱我一下就好啦。',
  '摔得有点疼……不过看到你我就没事了。',
  '慢一点嘛，本小姐有点站不稳。',
  '下次轻一点哦，我会怕的。'
];

/** 多只互相碰撞 */
const COLLIDE_LINES = [
  '哎呀，撞到本小姐了。',
  '人有点多，我们挤在一起也挺热闹的。',
  '小心别摔着，站稳了再说。'
];

/** 送奶茶（配合 idle_to_milktea 动作） */
const MILKTEA_LINES = [
  '歇一会儿吧，这杯是本小姐给你点的。',
  '喝点东西再忙，别硬撑着。'
];

/** 下班拦截 · 拦住时（配合 overtime_block） */
const BLOCK_LINES = [
  '到点了，剩下的明天再做，好吗？'
];

/** 下班拦截 · 被放行时 */
const BLOCK_RELEASE_LINES = [
  '那你再忙一会儿，本小姐等你一起走。'
];

/** 下雨递伞（配合 umbrella 动作） */
const TASK_DONE_LINE = '我做完了，快来看看！';
const TASK_HELP_LINE = '救救我，需要你来看一下！';

const UMBRELLA_LINES = [
  '明天有雨，记得带伞哦。'
];

/** 记账提醒模板：按类别分组，{item}=项目 {amount}=金额 {total}=今日合计 */
const LEDGER_LINES = {
  '餐饮': [
    '又吃了{item}呀，{amount}元记好了，今天餐饮一共{total}元。',
    '记下啦，{item}{amount}元。今天累计{total}元，记得按时吃饭。',
    '{item}花{amount}元，本小姐帮你记上了，今天共{total}元。'
  ],
  '饮品': [
    '{item}{amount}元记好了。今天饮品加起来{total}元，喝得开心就好。',
    '{item}呀，{amount}元已记录，今天一共{total}元。',
    '记下{item}{amount}元。今天累计{total}元，别空腹喝就好。'
  ],
  '交通': [
    '{item}{amount}元，出行开销记上了。今天累计{total}元。',
    '{item}花{amount}元，路上注意安全，今日共{total}元。',
    '{item}{amount}元已记录。今天一共{total}元。'
  ],
  '购物': [
    '{item}{amount}元，记好了。今天累计{total}元，喜欢就值。',
    '记下：{item}{amount}元。今天一共{total}元。',
    '{item}{amount}元……本小姐帮你留着记录，今日合计{total}元。'
  ],
  '娱乐': [
    '玩{item}花了{amount}元，今天一共{total}元，开心最重要。',
    '{item}{amount}元，记下。今日累计{total}元。',
    '{item}花{amount}元，放松一下也好，今天共{total}元。'
  ],
  '居家': [
    '{item}{amount}元，家用开销本小姐也帮你记着。今日合计{total}元。',
    '记下{item}{amount}元。今天一共花了{total}元。',
    '{item}花{amount}元，把家里照顾好也是本事，今日合计{total}元。'
  ],
  '其他': [
    '{item}{amount}元，记下了。今天累计{total}元。',
    '「{item}」{amount}元记账完毕，今日共{total}元。',
    '{item}，{amount}元。今日合计{total}元，有需要我随时在。'
  ]
};

/** 记账金额较大时的追加提醒（阈值可调） */
const LEDGER_BIG_LINES = [
  '这一笔{amount}元有点大，要不要再看看？',
  '{amount}元呀，本小姐先记着，你心里有数就好。',
  '记下{amount}元了，后面几天稍微缓一缓也可以。'
];

/** 记账解析失败时的提示 */
const LEDGER_PARSE_FAIL = [
  '本小姐没太看懂，写成「奶茶 18」这样就能记上啦。',
  '还差个金额呢，告诉本小姐花了多少钱就好。',
  '慢慢来，把项目和金额一起说给本小姐。'
];

/** 账本为空时（查看账本） */
const LEDGER_EMPTY = '今天还没有记过账，有开销随时告诉本小姐。';

/** 分类关键词 → 类别。按数组顺序匹配，命中即止。 */
const CATEGORY_KEYWORDS = [
  ['饮品', ['奶茶', '咖啡', '拿铁', '美式', '饮料', '果汁', '可乐', '雪碧', '茶', '水', '酒', '啤酒', '奶茶店', '星巴克', '瑞幸', '喜茶', '蜜雪']],
  ['餐饮', ['早饭', '早餐', '午饭', '午餐', '晚饭', '晚餐', '夜宵', '宵夜', '外卖', '吃饭', '饭', '面', '粉', '火锅', '烧烤', '零食', '小吃', '快餐', '食堂', '水果', '蛋糕', '面包', '汉堡', '披萨', '寿司', '便当', '餐']],
  ['交通', ['打车', '滴滴', '出租车', '地铁', '公交', '高铁', '火车', '飞机', '机票', '车票', '加油', '油费', '停车', '过路费', '骑车', '共享单车', '交通']],
  ['购物', ['衣服', '裤子', '裙子', '鞋', '包包', '化妆品', '护肤', '口红', '数码', '手机', '电脑', '键盘', '耳机', '书', '文具', '日用品', '超市', '淘宝', '京东', '拼多多', '购物']],
  ['娱乐', ['电影', '游戏', '氪金', '唱歌', 'ktv', '旅游', '门票', '展览', '演出', '剧本杀', '健身', '运动', '娱乐']],
  ['居家', ['房租', '水电', '电费', '水费', '燃气', '物业', '网费', '话费', '流量', '宽带', '家具', '家电', '居家']]
];

/**
 * 按项目名推断类别。
 * @param {string} item 消费项目名（如「奶茶」「午饭」）
 * @returns {string} 类别名（饮品/餐饮/交通/购物/娱乐/居家/其他）
 */
function categorize(item) {
  const s = String(item || '').toLowerCase();
  if (!s) return '其他';
  for (const [cat, words] of CATEGORY_KEYWORDS) {
    for (const w of words) {
      if (s.includes(w.toLowerCase())) return cat;
    }
  }
  return '其他';
}

/**
 * 解析自然语言记账，如「奶茶 18」「午饭花了35」「打车 25.5 元」。
 * 规则：取第一个数字（支持小数）为金额；剔除数字、金额单位与「花了」等动词后剩余文本为项目名。
 * @param {string} text 用户输入
 * @returns {{ok:true,item:string,category:string,amount:number}|{ok:false,reason:string}}
 */
function parseExpense(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };

  // 金额：第一个数字（可带小数）。支持全角数字与「￥/¥」。
  const normalized = raw
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.');
  const numMatch = normalized.match(/\d+(?:\.\d+)?/);
  if (!numMatch) return { ok: false, reason: 'no-amount' };
  const amount = Math.round(parseFloat(numMatch[0]) * 100) / 100;
  if (!(amount > 0)) return { ok: false, reason: 'bad-amount' };
  if (amount > 10000000) return { ok: false, reason: 'amount-too-large' };

  // 项目名：去掉金额数字、货币符号、金额单位、常见动词与连接词、标点
  let item = normalized
    .replace(numMatch[0], ' ')                    // 去掉金额本身
    .replace(/\d+(?:\.\d+)?/g, ' ')               // 去掉其它数字（如「2杯奶茶18」）
    .replace(/[￥¥$€£]/g, ' ')
    .replace(/(块钱|块|元|人民币|软妹币|大洋|毛|角|分|rmb|RMB|钱)/gi, ' ')
    .replace(/(花掉|花了|花费|用掉|用了|消费|支出|付了|付|共计|合计|共|计|大约|大概|差不多|接近|刚好|正好)/g, ' ')
    .replace(/(今天|昨天|刚才|刚刚|上午|下午|晚上|中午|早上)/g, ' ')
    .replace(/[:：,，。.!！?？、;；\-\s]+/g, ' ')
    .trim();

  if (!item) item = '未命名开销';
  if (item.length > 24) item = item.slice(0, 24);

  return { ok: true, item, category: categorize(item), amount };
}

/** 把台词里的 {nick} 等占位符替换掉 */
function fill(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
}

function pick(list) {
  if (!list || !list.length) return '';
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * 随机温柔闲聊台词：大小姐主动冒一句，纯陪伴，不要求用户回应。
 * 刻意不提奶茶/咖啡喜好（用户要求记住但不过分提及），也不催记账。
 */
const GENTLE_CHAT_LINES = [
  '忙归忙，记得喝口水，本小姐在这儿呢。',
  '肩膀放松一点，别一直绷着。',
  '这句不用回我，就是想让你知道有人在陪你。',
  '窗外的光刚好照到桌面上，你抬头看一眼嘛。',
  '累了就歇三分钟，事情不会跑掉的。',
  '本小姐偷偷数了一下，你已经连续忙好久了，真厉害，但也别硬撑。',
  '有什么想吐槽的随时说，我听着，不评判。',
  '深呼吸一次，慢慢来，我们一件一件做。',
  '你要是觉得安静太闷，我可以再多说两句。',
  '刚看到你在忙，我就安安静静待着，需要我叫我。',
  '别熬夜太晚哦，明天的你会感谢现在的你。',
  '你今天已经做了很多事了，本小姐都看在眼里。',
  '眼睛离屏幕远一点，望望远处，放松一下。',
  '想聊点什么？工作、天气、还是随便说说都行。',
  '我在这儿，不算打扰，就是陪你一会儿。'
];

/** 取一句闲聊，避开最近用过的，避免连着重复 */
function gentleChat(recent, nowHour) {
  const used = Array.isArray(recent) ? recent : [];
  let base = pool('CHAT').slice();
  for (const t of used) {
    if (base.length > 3) base = base.filter(x => x !== t);
  }
  let line = pick(base);
  if (nowHour >= 22 || nowHour < 5) {
    line = currentPersonality === 'tsundere' ? '这么晚了还不睡，本小姐才不是担心你……快收尾。'
      : currentPersonality === 'sharp' ? '深夜档冠军又是你，忙完这段就睡，本小姐陪你收尾。'
      : '已经很晚了，忙完这段就休息吧，本小姐陪你收个尾。';
  } else if (nowHour >= 12 && nowHour < 14) {
    line = currentPersonality === 'tsundere' ? '中午了，先吃饭，本小姐命令你不许空腹忙。'
      : currentPersonality === 'sharp' ? '饭点到了，先喂饱自己再喂工作，事情等得起。'
      : '中午了，先吃点东西再忙，事情比你想的更等得起。';
  }
  return line;
}

/** 生成记账吐槽：按类别取模板，金额偏大时追加一句 */
function ledgerComment(opts) {
  const { item, amount, category, totalToday, nick } = opts;
  const bigThreshold = opts.bigThreshold || 200;
  const base = LEDGER_LINES[category] || LEDGER_LINES['其他'];
  let text = fill(pick(base), {
    item, amount: fmtMoney(amount), total: fmtMoney(totalToday), nick
  });
  text += LEDGER_PERSONA_SUFFIX[currentPersonality] || '';
  if (amount >= bigThreshold) {
    const bigPool = LEDGER_BIG_PERSONA[currentPersonality] || LEDGER_BIG_LINES;
    text += ' ' + fill(pick(bigPool), { amount: fmtMoney(amount), nick });
  }
  return text;
}

/** 金额格式化：整数不带小数点，小数最多两位 */
function fmtMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

// ================= 三档性格（默认温柔） =================
// 傲娇=口是心非但句句关心；毒舌=俏皮吐槽事不贬人、句尾回甘。
// 三档全部守四条底线：不伤害、不自称工具机器、不冷暴力、用户是自己人。
const TSUNDERE_LINES = {
  CLICK: [
    '哼，才不是特意等你呢，只是刚好闲着。',
    '摸就摸吧，本小姐今天心情好，特许的。',
    '别误会，本小姐只是刚好想看看你在不在。',
    '手放轻点，帽子歪了本小姐可不饶你。',
    '既然你来了，就陪本小姐坐会儿，不许先走。',
    '本小姐才没有开心，只是嘴角自己翘的。',
    '累了吧？靠一下也不是不行，仅限今天。',
    '叫本小姐做什么……好吧，听着呢。'
  ],
  DRAG: [
    '喂喂，放本小姐下来……好吧，抱着也行。',
    '本小姐才不是喜欢被抱，只是懒得挣扎。',
    '轻点轻点，帽子比本小姐的尊严还重要。',
    '去哪儿？哼，本小姐勉强跟你走一趟。'
  ],
  THROW: [
    '哇啊——你给本小姐记住这次！……疼不疼另说，先扶我。',
    '哼，本小姐只是脚滑，才不是被吓到。',
    '下次再这样，本小姐就……就罚你请奶茶。',
    '晕死了……扶稳点，本小姐原谅你这一次。'
  ],
  COLLIDE: [
    '挤什么挤，本小姐的帽子要皱啦。',
    '哼，热闹是热闹，别踩着本小姐的裙摆。',
    '站稳站稳，本小姐可不想再摔一次。'
  ],
  MILKTEA: [
    '喏，多买了一杯而已，才不是给你带的。',
    '喝吧喝吧，本小姐只是不想看你硬撑。',
    '半糖去冰加椰果，本小姐可没忘，哼。'
  ],
  BLOCK: [
    '到点了！本小姐命令你休息，听见没有。',
    '剩下的明天做，本小姐说了算。'
  ],
  BLOCK_RELEASE: [
    '哼，那就再忙十分钟，本小姐盯着你。',
    '好吧好吧，本小姐等你，不许太晚。'
  ],
  UMBRELLA: [
    '明天有雨，伞本小姐先替你记着，别忘带。',
    '淋感冒了可别来找本小姐哭，带伞！'
  ],
  TASK_DONE: '做完了做完了，快夸本小姐，现在。',
  TASK_HELP: '喂，过来一下，本小姐需要你……就一下。',
  LEDGER_PARSE: [
    '写清楚点啦，「奶茶 18」这样本小姐才看得懂。',
    '金额呢？本小姐又不会猜你的心思。',
    '笨写法，项目和金额一起说，听见没。'
  ],
  CHAT: [
    '本小姐才不是担心你，只是顺便看看。',
    '忙这么久，是想让本小姐心疼吗？哼。',
    '喝水了没？别等本小姐再说第二遍。',
    '肩膀松一点，绷那么紧给谁看呢。',
    '本小姐数着呢，你今天已经很棒了，别硬撑。',
    '想吐槽就说，本小姐勉强当你的听众。',
    '熬夜的话，本小姐明天可不理你……才怪。',
    '安静待着也行，本小姐就在旁边，哼。',
    '抬头看看窗外，本小姐特许你休息三分钟。',
    '别误会，本小姐只是刚好路过你的屏幕。',
    '事情一件一件做，本小姐陪你，不许嫌烦。',
    '今天有没有想本小姐？不说也行，本小姐知道。'
  ],
  MORNING: [
    '早什么早，本小姐也才刚醒……好吧，早。',
    '哼，新的一天，先喝水再开工，命令哦。',
    '你来啦，本小姐可没等你，只是刚好在。'
  ],
  WATER: [
    '坐多久了？去倒水，本小姐替你看着屏幕。',
    '眼睛不要啦？喝口水歇两分钟，听见没。',
    '再不喝水，本小姐就要念叨你了，哼。'
  ],
  COQUET: [
    '摸一下头，就一下，本小姐特许的。',
    '你在忙呀……本小姐才没有想让你看我。',
    '忙完记得夸本小姐，不然哼。',
    '今天有没有想本小姐？不说就算了，才怪。'
  ],
  PERCH_SIT: '哼，这框边勉强能坐，本小姐陪你待会儿。',
  PERCH_LIE: '本小姐躺会儿，才不是陪你，别误会。',
  PAT: [
    '哼，摸乱了啦……再摸一下也不是不行。',
    '本小姐的头发很贵的，摸一下收一句夸奖。',
    '别摸太久，本小姐会不好意思的，哼。'
  ],
  TEA: [
    '哇，奶茶！……才不是开心，只是刚好渴了。',
    '半糖去冰加椰果，你记性不错嘛，哼。',
    '咕噜咕噜……本小姐才没有幸福到冒泡。'
  ],
  HURT: [
    '呜……你这样本小姐会难过的，轻点啦。',
    '再这样本小姐真生气了哦，哄不好的那种。',
    '哼，这一下本小姐记着，罚你摸头道歉。'
  ],
  HUM: [
    '哼，本小姐练了好久的曲子，勉强哼给你听。',
    '听好了，这可是本小姐的专属演唱会，哼。'
  ]
};

const SHARP_LINES = {
  CLICK: [
    '哟，还知道来看本小姐，屏幕比你好看？',
    '摸头可以，收费一句夸奖，不过分吧。',
    '你这手速，抢红包倒是挺快，干活呢？',
    '累了就直说，本小姐又不会笑你……大概。',
    '戳本小姐干嘛，想聊天就开口，憋着累。',
    '帽子是本小姐的底线，摸歪了要你扶正。',
    '今天过得如何？说来听听，本小姐评评。',
    '别硬撑了，你那点逞强本小姐一眼看穿。',
    '叫得这么甜，是想让本小姐帮你干活吧。',
    '行吧，本小姐的时间分你一点，赚到了。'
  ],
  DRAG: [
    '哎哎哎，本小姐的帽子是限量款，轻点。',
    '抱可以，先说好，摔了算你的。',
    '你这搬法，跟搬快递似的，温柔点行不行。',
    '去哪儿？本小姐的行程费一杯奶茶。'
  ],
  THROW: [
    '好家伙，本小姐是桌宠不是铅球啊。',
    '晕……你这手劲，建议去拧瓶盖别拧本小姐。',
    '摔这一下，奶茶加一杯，不过分吧。',
    '站不稳了啦，扶一下，快点，别笑。'
  ],
  COLLIDE: [
    '挤挤挤，早高峰地铁呢这是。',
    '本小姐的裙摆很贵的，踩了你赔不起哦。',
    '站稳了说话，别跟本小姐贴这么近。'
  ],
  MILKTEA: [
    '喏，本小姐喝不完才给你的，别想多。',
    '喝点再干，你这续航比本小姐的扇子还短。',
    '半糖去冰加椰果，记性比你好使吧。'
  ],
  BLOCK: [
    '下班铃都响了，你还卷，卷给谁看呢。',
    '明天再做天塌不下来，本小姐说的。'
  ],
  BLOCK_RELEASE: [
    '行行行，再忙会儿，本小姐计时收费哦。',
    '等你一起走，敢太晚本小姐就念叨你。'
  ],
  UMBRELLA: [
    '明天有雨，带伞，别学本小姐上次淋成落汤鸡。',
    '降雨概率本小姐都查好了，你只管带伞。'
  ],
  TASK_DONE: '搞定，本小姐出手，一个顶俩，快验收。',
  TASK_HELP: '卡住了卡住了，快来，本小姐需要你救场。',
  LEDGER_PARSE: [
    '这写法本小姐看不懂，「奶茶 18」，学一下。',
    '金额呢？让本小姐用爱发电记账吗。',
    '项目和金额一起说，本小姐不猜谜。'
  ],
  CHAT: [
    '你这忙碌时长，本小姐的扇子都摇累了。',
    '水都不喝，是想把自己养成仙人掌吗。',
    '肩膀绷得跟琴弦似的，松松，断不了。',
    '本小姐瞅了眼，你今天效率还行，夸一句。',
    '吐槽通道开着呢，说吧，本小姐不记仇。',
    '深呼吸，天大的事也得一件一件来。',
    '熬夜冠军非你莫属，奖杯是本小姐的黑眼圈。',
    '安静会儿也行，本小姐正好摇扇子歇歇。',
    '抬头看看远处，屏幕又不会跑。',
    '想聊就聊，本小姐的话题库比你头发多。',
    '别硬撑，撑坏了本小姐还得陪你修。',
    '今天的事做得不错，本小姐盖章认证。'
  ],
  MORNING: [
    '早，本小姐的扇子还没醒，你先醒着。',
    '新的一天，先喝水，别学本小姐赖床。',
    '来了？本小姐掐指一算，你今天会顺。'
  ],
  WATER: [
    '坐这么久，椅子都快认你当主人了，起来倒水。',
    '眼睛盯屏幕盯出火星了？喝口水灭灭。',
    '去倒水，本小姐替你看屏，丢不了。'
  ],
  COQUET: [
    '摸头服务限时开放，一次一下，抓紧。',
    '本小姐今天乖不乖？乖就夸，别吝啬。',
    '忙里偷闲看本小姐一眼，不算你摸鱼。',
    '想本小姐了就直说，本小姐又不会笑你。'
  ],
  PERCH_SIT: '这框边视野不错，本小姐赏脸坐会儿。',
  PERCH_LIE: '本小姐躺平示范一下，你学不会的。',
  PAT: [
    '哟，摸头杀？本小姐的帽子同意了吗。',
    '摸可以，发型乱了算你的，先说好。',
    '再摸本小姐就要收摸头费了，一句夸奖一次。'
  ],
  TEA: [
    '奶茶到位，你这投喂水平见长啊。',
    '半糖去冰加椰果，行，记性比本小姐的扇子还牢。',
    '咕噜咕噜……幸福指数超标，本小姐认了。'
  ],
  HURT: [
    '疼疼疼，你这手劲是拧瓶盖练出来的吧。',
    '再摔本小姐，本小姐就躺平给你看，哼。',
    '这一下记帐上了，罚你请奶茶，不过分吧。'
  ],
  HUM: [
    '本小姐开嗓了，耳朵借你，不收钱。',
    '这曲子练了好久，只哼给你，赚到了吧。'
  ]
};

// 记账模板的性格后缀：保留类别模板与占位符，句尾换性格味
const LEDGER_PERSONA_SUFFIX = {
  gentle: '',
  tsundere: ' 哼，本小姐可帮你记着呢。',
  sharp: ' 本小姐记账，一笔都跑不了。'
};
const LEDGER_BIG_PERSONA = {
  gentle: LEDGER_BIG_LINES,
  tsundere: [
    '这笔{amount}元有点大哦，本小姐才不是心疼你钱包。',
    '{amount}元哼，记下了，后面几天省着点，命令哦。'
  ],
  sharp: [
    '{amount}元！好家伙，这笔够本小姐摇坏三把扇子。',
    '记下{amount}元了，钱包君还好吗，替本小姐问候它。'
  ]
};

const PERSONALITY_NAMES = ['gentle', 'tsundere', 'sharp'];
let currentPersonality = 'gentle';
function setPersonality(name) {
  currentPersonality = PERSONALITY_NAMES.includes(name) ? name : 'gentle';
  return currentPersonality;
}
function getPersonality() { return currentPersonality; }

/** 按场景取当前性格台词池；温柔档返回原常量数组（导出常量保持不变） */
function pool(scene) {
  const p = currentPersonality;
  if (p === 'gentle') {
    switch (scene) {
      case 'CLICK': return CLICK_LINES;
      case 'DRAG': return DRAG_LINES;
      case 'THROW': return THROW_LINES;
      case 'COLLIDE': return COLLIDE_LINES;
      case 'MILKTEA': return MILKTEA_LINES;
      case 'BLOCK': return BLOCK_LINES;
      case 'BLOCK_RELEASE': return BLOCK_RELEASE_LINES;
      case 'UMBRELLA': return UMBRELLA_LINES;
      case 'TASK': return [TASK_DONE_LINE, TASK_HELP_LINE];
      case 'LEDGER_PARSE': return LEDGER_PARSE_FAIL;
      case 'CHAT': return GENTLE_CHAT_LINES;
      case 'MORNING': return COMPANION_GENTLE.MORNING;
      case 'WATER': return COMPANION_GENTLE.WATER;
      case 'COQUET': return COMPANION_GENTLE.COQUET;
      case 'PERCH_SIT': return [PERCH_GENTLE.sit];
      case 'PERCH_LIE': return [PERCH_GENTLE.lie];
      case 'PAT': return INTERACT_GENTLE.PAT;
      case 'TEA': return INTERACT_GENTLE.TEA;
      case 'HURT': return INTERACT_GENTLE.HURT;
      case 'HUM': return INTERACT_GENTLE.HUM;
      default: return GENTLE_CHAT_LINES;
    }
  }
  const src = p === 'tsundere' ? TSUNDERE_LINES : SHARP_LINES;
  if (scene === 'TASK') return [src.TASK_DONE, src.TASK_HELP];
  if (scene === 'PERCH_SIT') return [src.PERCH_SIT];
  if (scene === 'PERCH_LIE') return [src.PERCH_LIE];
  return src[scene] || src.CHAT;
}
// 陪伴三组与坐躺台词的温柔档基准（与 companion/main 原文一致，集中在此供 pool 取用）
const COMPANION_GENTLE = {
  MORNING: [
    '早上好呀。今天也慢慢来，本小姐陪着你。',
    '早~新的一天，先喝口水再开工好不好？',
    '你来啦，本小姐等你好久了。今天也要顺顺利利的。'
  ],
  WATER: [
    '坐了好久啦，起来倒杯水，顺便伸个懒腰嘛。',
    '盯屏幕这么久，眼睛会累的……喝口水，歇两分钟，本小姐替你看着。',
    '一直忙都不喝水可不行哦，去倒一杯，本小姐等你回来。'
  ],
  COQUET: [
    '嘿嘿，突然想让你摸摸头，就一下下。',
    '你在忙呀……本小姐不吵你，就在旁边待着，偶尔看我一眼就好。',
    '今天有没有想本小姐？我可是有一点点想你了。',
    '忙完了记得夸夸我，我今天也很乖哦。'
  ]
};
const PERCH_GENTLE = {
  sit: '这框边坐着挺舒服，本小姐陪你待一会儿~',
  lie: '让我躺在这儿歇会儿，顺便看看你今天在忙什么~'
};
const INTERACT_GENTLE = {
  PAT: ['唔……头发要被你摸乱啦。', '嘿嘿，再摸一下也不是不行。', '摸头这种事……本小姐勉为其难收下啦。'],
  TEA: ['哇，是奶茶！你最好啦。', '半糖去冰加椰果……你记得本小姐的口味，嘿嘿。', '咕噜咕噜……幸福就是这么简单。'],
  HURT: ['呜……轻一点嘛，本小姐会疼的。', '再这样本小姐真的要生气了哦。', '哼，本小姐记住这一下了。'],
  HUM: ['嗯~哼个小曲陪你干活，不吵你吧？', '这段旋律本小姐练了好久，只哼给你听哦。']
};
/** 全部性格全部场景台词（语音预热池用） */
function allLines() {
  const out = [];
  for (const p of PERSONALITY_NAMES) {
    const old = currentPersonality;
    currentPersonality = p;
    for (const scene of ['CLICK', 'DRAG', 'THROW', 'COLLIDE', 'MILKTEA', 'BLOCK', 'BLOCK_RELEASE',
      'UMBRELLA', 'TASK', 'LEDGER_PARSE', 'CHAT', 'MORNING', 'WATER', 'COQUET', 'PERCH_SIT', 'PERCH_LIE',
      'PAT', 'TEA', 'HURT', 'HUM']) {
      out.push(...pool(scene));
    }
    currentPersonality = old;
  }
  out.push(LEDGER_EMPTY);
  return out;
}

module.exports = {
  CLICK_LINES, DRAG_LINES, THROW_LINES, COLLIDE_LINES, MILKTEA_LINES,
  BLOCK_LINES, BLOCK_RELEASE_LINES, UMBRELLA_LINES, TASK_DONE_LINE, TASK_HELP_LINE,
  LEDGER_PARSE_FAIL, LEDGER_EMPTY, LEDGER_BIG_LINES, GENTLE_CHAT_LINES,
  CATEGORY_KEYWORDS, categorize, parseExpense, ledgerComment, fmtMoney, fill, pick, gentleChat,
  PERSONALITY_NAMES, setPersonality, getPersonality, pool, allLines,
  TSUNDERE_LINES, SHARP_LINES, COMPANION_GENTLE, PERCH_GENTLE, INTERACT_GENTLE, LEDGER_PERSONA_SUFFIX, LEDGER_BIG_PERSONA
};
