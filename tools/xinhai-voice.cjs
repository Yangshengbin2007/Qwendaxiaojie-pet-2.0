// 心海音色复刻 + 流式合成（DashScope，仅本机使用）
// 用法：node tools/xinhai-voice.cjs enroll <apiKeyBase64>   —— 一次性复刻音色，输出 voice_id
//       node tools/xinhai-voice.cjs test "要说的话" <apiKeyBase64> [voiceId]  —— 合成一句存 out.wav
// Key 用 base64 传参避免命令行明文；本文件不含任何密钥。
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://dashscope.aliyuncs.com/api/v1';
const TARGET_MODEL = process.env.XH_TARGET || 'qwen3-tts-flash';
const WORK = path.join(__dirname, '..', 'data', 'xinhai-work');   // 仓库内相对目录，不含个人路径
const EP = {
  mm: '/services/aigc/multimodal-generation/generation',
  t2a: '/services/aigc/text2audio/text-synthesis'
};
const MODELS = ['qwen3-tts-flash', 'qwen3-tts-plus', 'qwen3-tts-vc-flash', 'qwen3-tts-vc-2026-01-22', 'qwen-tts-flash', 'qwen-tts'];
fs.mkdirSync(WORK, { recursive: true });
// 参考音频：优先用仓库自带的心海参考音频（data/voice-ref.wav），其次旧工作目录文件
const REF = fs.existsSync(path.join(__dirname, '..', 'data', 'voice-ref.wav'))
  ? path.join(__dirname, '..', 'data', 'voice-ref.wav')
  : path.join(WORK, 'reference_30s.wav');
const REF_TEXT = '别担心。我们走吧。风景真好。天色真好，一起走走吧？雪，真漂亮呀。嗯，这就是冒险的乐趣。好好休息，养精蓄锐。晚安。早安。我刚刚读到一段有趣的兵法，要一起研究一下吗？分几口慢慢吃的话，幸福感也会持续得更久吧。每个生灵的意志都值得尊重，就像海中的游鱼，也有自己的方向。谨慎为上。';

function getKey(b64) { return Buffer.from(String(b64), 'base64').toString('utf8').trim(); }

async function enroll(key) {
  const wav = fs.readFileSync(REF);
  const dataUrl = 'data:audio/wav;base64,' + wav.toString('base64');
  const res = await fetch(BASE + '/services/audio/tts/customization', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen-voice-enrollment',
      input: { action: 'create', target_model: TARGET_MODEL, preferred_name: process.env.XH_NAME || 'xinhai', audio: { data: dataUrl } }
    }),
    signal: AbortSignal.timeout(120000)
  });
  const j = await res.json().catch(() => ({}));
  console.log(JSON.stringify(j, null, 1));
  const vid = j.output && j.output.voice;
  if (!vid) throw new Error('复刻失败：响应里没有 voice 字段');
  fs.writeFileSync(path.join(WORK, 'voice_id_' + TARGET_MODEL.replace(/[^a-z0-9]/gi, '_') + '.txt'), vid, 'utf8');
  console.log('VOICE_ID=' + vid);
}

async function synth(text, key, voice, model, endpoint) {
  const res = await fetch(BASE + (endpoint || EP.mm), {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model || TARGET_MODEL, input: { text, voice, language_type: 'Chinese' } }),
    signal: AbortSignal.timeout(120000)
  });
  const j = await res.json().catch(() => ({}));
  const url = j.output && j.output.audio && j.output.audio.url;
  if (!url) { console.log(JSON.stringify(j, null, 1).slice(0, 400)); throw new Error('合成失败：无音频地址 model=' + (model || TARGET_MODEL)); }
  const a = await fetch(url, { signal: AbortSignal.timeout(60000) });
  const buf = Buffer.from(await a.arrayBuffer());
  const out = path.join(WORK, 'out.wav');
  fs.writeFileSync(out, buf);
  console.log('SAVED=' + out + ' bytes=' + buf.length);
}

async function probe(key, voice) {
  for (const m of MODELS) {
    for (const ep of [EP.mm, EP.t2a]) {
      try {
        const res = await fetch(BASE + ep, {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: m, input: { text: '你好', voice, language_type: 'Chinese' } }),
          signal: AbortSignal.timeout(60000)
        });
        const j = await res.json().catch(() => ({}));
        const code = (j && (j.code || (j.output && j.output.audio && 'AUDIO_OK'))) || JSON.stringify(j).slice(0, 120);
        console.log(m + ' @ ' + ep.split('/services/')[1] + ' -> ' + code);
        if (j.output && j.output.audio && (j.output.audio.url || j.output.audio.data)) {
          fs.writeFileSync(path.join(WORK, 'probe_hit.json'), JSON.stringify(j).slice(0, 2000), 'utf8');
          console.log('HIT=' + m + ' endpoint=' + ep);
        }
      } catch (e) { console.log(m + ' @ ' + ep + ' -> EXC ' + e.message); }
    }
  }
}

(async () => {
  const cmd = process.argv[2];
  const vidFile = path.join(WORK, 'voice_id_' + TARGET_MODEL.replace(/[^a-z0-9]/gi, '_') + '.txt');
  const vidAny = fs.existsSync(vidFile) ? fs.readFileSync(vidFile, 'utf8').trim() : (fs.existsSync(path.join(WORK, 'voice_id.txt')) ? fs.readFileSync(path.join(WORK, 'voice_id.txt'), 'utf8').trim() : '');
  if (cmd === 'enroll') await enroll(getKey(process.argv[3]));
  else if (cmd === 'test') await synth(process.argv[3] ? String(process.argv[3]) : '本小姐试一下声音。', getKey(process.argv[4]), process.argv[5] || vidAny, process.argv[6] || TARGET_MODEL);
  else if (cmd === 'probe') await probe(getKey(process.argv[3]), process.argv[4] || vidAny);
  else if (cmd === 'list') {
    const res = await fetch(BASE + '/services/audio/tts/customization', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + getKey(process.argv[3]), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.argv[4] || 'qwen-voice-enrollment', input: { action: 'list' } }),
      signal: AbortSignal.timeout(60000)
    });
    console.log((await res.text()).slice(0, 1500));
  }
  else console.error('用法：enroll <keyB64> | test "<文本>" <keyB64> [voiceId] [model] | probe <keyB64> [voiceId] | list <keyB64> [enrollModel]');
})().catch(e => { console.error('ERR ' + (e && e.message || e)); process.exit(1); });
