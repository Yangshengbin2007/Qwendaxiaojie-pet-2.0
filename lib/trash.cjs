// 千千丢垃圾：只送回收站（shell.trashItem），绝不永久删除；文件文件夹都收，失败逐项报原因。
'use strict';
const fs = require('fs');
const path = require('path');

/**
 * @param {{shell:{trashItem:Function}, paths:string[], log?:Function}} o
 * @returns {Promise<{ok:boolean, trashed:string[], failed:Array<{path:string,error:string}>}>}
 */
async function trashFiles(o) {
  const trashed = [], failed = [];
  for (const raw of o.paths || []) {
    const f = path.resolve(String(raw || ''));
    try {
      fs.statSync(f); // 存在即可丢；文件夹也送回收站
      await o.shell.trashItem(f);
      trashed.push(f);
      o.log && o.log('丢进回收站：' + f);
    } catch (e) {
      failed.push({ path: f, error: e && e.message ? e.message : String(e) });
    }
  }
  return { ok: failed.length === 0, trashed, failed };
}

module.exports = { trashFiles };