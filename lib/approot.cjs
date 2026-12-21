// 应用根目录解析
//
// 本项目 main.cjs 位于工程根目录，因此「根目录」就是 main.cjs 所在目录本身。
// 根目录只用于放「随包携带」的内容（素材 assets/、日志 logs/）；
// 个人数据（设置、账本、聊天历史）一律走 app.getPath('userData')，
// 安装版由 Electron 指向 %APPDATA%\千问大小姐桌宠，不写进程序目录。
//
// 可用环境变量 QWENPET_HOME 覆盖（便于把数据放到指定位置，或做端到端测试时隔离目录）。
'use strict';
const path = require('path');

function resolveRoot(dirname) {
  const env = process.env.QWENPET_HOME;
  if (env && env.trim()) return path.resolve(env.trim());
  return path.resolve(dirname);
}

module.exports = { resolveRoot };
