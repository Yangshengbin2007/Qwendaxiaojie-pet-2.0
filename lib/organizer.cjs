'use strict';
// 一键智能整理文件：多维分类（类型 + 用途 + 时间）+ 计划生成 + 执行。
// 铁律：只移动、绝不删除、绝不覆盖同名文件；先出方案经用户确认才动手；
//       只整理所选文件夹第一层的散落文件，子文件夹与隐藏/系统/未下载完文件一律不动。
const fs = require('fs');
const path = require('path');

// 维度一：文件类型 → 一级目录
const TYPES = [
  [['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico', 'heic', 'tiff', 'avif'], '图片'],
  [['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v'], '视频'],
  [['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma'], '音频'],
  [['doc', 'docx', 'txt', 'md', 'rtf', 'odt'], '文档'],
  [['xls', 'xlsx', 'csv', 'ods'], '表格'],
  [['ppt', 'pptx', 'odp'], '演示'],
  [['pdf'], 'PDF'],
  [['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'], '压缩包'],
  [['exe', 'msi', 'apk', 'dmg', 'iso'], '安装包'],
  [['js', 'cjs', 'mjs', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'html', 'css', 'json', 'xml', 'yaml', 'yml', 'sh', 'bat', 'ps1', 'sql', 'ipynb'], '代码']
];
// 维度二：文件名用途关键词 → 类型内二级目录（优先于按月分）
const PURPOSE = [
  [/发票|invoice|fapiao/i, '发票'],
  [/合同|协议|contract/i, '合同'],
  [/简历|resume/i, '简历'],
  [/截图|screenshot|screen[ _-]?shot|snipaste/i, '截图'],
  [/微信|wechat|weixin|mmexport/i, '微信文件'],
  [/qq文件|qqfile|qq图片/i, 'QQ文件'],
  [/报销|reimburse/i, '报销'],
  [/作业|homework|论文|thesis/i, '学习资料']
];
const SKIP_EXT = new Set(['.crdownload', '.part', '.download', '.tmp']);
const SKIP_NAMES = new Set(['desktop.ini', 'thumbs.db']);

function typeOf(name) {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  for (const [exts, label] of TYPES) if (exts.includes(ext)) return label;
  return '其他';
}
function purposeOf(name) {
  for (const [re, label] of PURPOSE) if (re.test(String(name))) return label;
  return '';
}
function monthOf(mtimeMs) {
  const d = new Date(mtimeMs);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

// 生成整理方案（纯只读，不动任何文件）
function plan(root) {
  const abs = path.resolve(String(root || ''));
  const st = fs.statSync(abs);
  if (!st.isDirectory()) throw new Error('这不是一个文件夹');
  const entries = fs.readdirSync(abs, { withFileTypes: true });
  const files = [];
  const skipped = [];
  for (const en of entries) {
    if (!en.isFile()) continue;                       // 子文件夹一律不动（含本功能建好的分类目录）
    const name = en.name;
    if (name.startsWith('.') || SKIP_NAMES.has(name.toLowerCase())) { skipped.push({ name, reason: '系统/隐藏文件' }); continue; }
    if (SKIP_EXT.has(path.extname(name).toLowerCase())) { skipped.push({ name, reason: '未下载完成' }); continue; }
    const full = path.join(abs, name);
    let mtime;
    try { mtime = fs.statSync(full).mtimeMs; } catch (_) { skipped.push({ name, reason: '读取失败' }); continue; }
    files.push({ name, full, type: typeOf(name), purpose: purposeOf(name), month: monthOf(mtime) });
  }
  // 维度三：时间。同「类型+用途」同月文件 ≥3 个才按月建子目录，避免一两件也分月
  const groupCount = {};
  for (const f of files) {
    const key = f.type + '|' + f.purpose + '|' + f.month;
    groupCount[key] = (groupCount[key] || 0) + 1;
  }
  const items = [];
  for (const f of files) {
    const parts = [f.type];
    if (f.purpose) parts.push(f.purpose);
    if (groupCount[f.type + '|' + f.purpose + '|' + f.month] >= 3) parts.push(f.month);
    const rel = path.join(...parts, f.name);
    const dst = path.join(abs, rel);
    if (fs.existsSync(dst)) { skipped.push({ name: f.name, reason: '目标已有同名文件' }); continue; }
    items.push({ name: f.name, src: f.full, dst, rel: rel.replace(/\\/g, '/'), type: f.type, purpose: f.purpose, month: f.month });
  }
  return { root: abs, items, skipped, count: items.length };
}

// 执行方案：逐条移动；失败逐条报告，绝不做删除兜底
function apply(p) {
  if (!p || !p.root || !Array.isArray(p.items)) throw new Error('整理方案无效');
  const root = path.resolve(String(p.root));
  let moved = 0, skipped = 0;
  const failed = [];
  for (const it of p.items) {
    const name = String((it && it.name) || '');
    try {
      const src = path.resolve(String((it && it.src) || ''));
      const dst = path.resolve(String((it && it.dst) || ''));
      // 安全闸门：源必须是所选文件夹第一层，目标必须仍在该文件夹内
      if (path.dirname(src) !== root || !dst.startsWith(root + path.sep) || dst === root) {
        failed.push({ name, error: '路径超出整理范围' }); continue;
      }
      if (!fs.existsSync(src)) { failed.push({ name, error: '文件已不在原处' }); continue; }
      if (fs.existsSync(dst)) { skipped++; continue; }   // 同名绝不覆盖
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(src, dst);                            // 移动失败（如跨盘）如实报告，不删源文件
      moved++;
    } catch (err) {
      failed.push({ name, error: String((err && err.message) || err) });
    }
  }
  return { ok: true, moved, skipped, failed };
}

module.exports = { plan, apply, typeOf, purposeOf };