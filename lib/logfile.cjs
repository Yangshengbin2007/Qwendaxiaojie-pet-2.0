// 日志文件追加 + 大小轮转：单文件超过上限就滚成 .1（只保留一份旧档），
// 避免 renderer/features/windows 日志无限增长吃满磁盘。
// 每 128 次追加才 stat 一次，平时零开销；任何失败都静默，绝不影响主流程。
'use strict';
const fs = require('fs');

const MAX_BYTES = 5 * 1024 * 1024;   // 5MB 一档
const CHECK_EVERY = 128;
const counters = new Map();

/** 追加一行（自带换行）。超限先轮转再写。 */
function append(file, line) {
  try {
    const n = (counters.get(file) || 0) + 1;
    counters.set(file, n);
    if (n === 1 || n % CHECK_EVERY === 0) {
      try {
        const st = fs.statSync(file);
        if (st.size > MAX_BYTES) {
          try { fs.rmSync(file + '.1', { force: true }); } catch {}
          fs.renameSync(file, file + '.1');
        }
      } catch {}
    }
    fs.appendFileSync(file, line.endsWith('\n') ? line : line + '\n', 'utf8');
  } catch {}
}

module.exports = { append, MAX_BYTES };