// 千问大小姐桌宠 · 端到端测试代理
//
// ⚠️ 仅在设置环境变量 DAISJ_E2E=1 时由 main.cjs 加载，正常安装版/便携版都不会启用。
// 作用：在 127.0.0.1 上开一个只接受本机连接的测试通道，让 tools/e2e-test.cjs 能够
//   · 查询真实运行状态（窗口位置、拦截层是否可见、账本笔数、气泡文字）
//   · 触发功能（送奶茶/记账/拦截/放行/递伞/聊天）
//   · 向桌宠窗口注入真实输入事件（鼠标按下-移动-抬起、Esc 按键）
//   · 截取窗口真实像素做视觉核验
//
// 安全边界：只绑定 127.0.0.1、随机端口，端口写入 userData/logs/e2e-port.txt；
// 不对外网暴露，不携带任何 API Key，不写生产路径。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

/**
 * @param {object} deps 主进程注入的能力（避免本模块直接依赖 Electron 全局状态）
 */
function startTestAgent(deps) {
  const { app, screen, logDir, api } = deps;

  const server = http.createServer((req, res) => {
    const send = (code, obj) => {
      const body = JSON.stringify(obj === undefined ? null : obj);
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { ok: false, error: 'bad json' }); }
      const route = req.url.split('?')[0];
      try {
        switch (route) {
          case '/state': return send(200, api.state());
          case '/act': {
            const name = String(body.act || '');
            const fn = api.acts[name];
            if (typeof fn !== 'function') return send(404, { ok: false, error: '未知测试动作: ' + name });
            const out = await fn(body.arg);
            return send(200, { ok: true, act: name, result: out === undefined ? null : out });
          }
          case '/quit':
            send(200, { ok: true, bye: true });
            setTimeout(() => app.quit(), 60);
            return;
          default: return send(404, { ok: false, error: '未知路由 ' + route });
        }
      } catch (e) {
        return send(500, { ok: false, error: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 600) });
      }
    });
  });

  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    const portFile = path.join(logDir, 'e2e-port.txt');
    fs.writeFileSync(portFile, String(port), 'utf8');
    console.log('[e2e] 测试代理已启动 http://127.0.0.1:' + port + ' 端口文件=' + portFile);
  });
  server.on('error', (e) => console.log('[e2e] 测试代理启动失败: ' + e.message));

  return server;
}

module.exports = { startTestAgent };
