// 验证：繁体切换 / 缓存目录卡片 / MCP 预留表单（截图）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9456;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-i18n-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1600,1000',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error('CDP 未就绪');
}
const ws = new WebSocket(await wsUrl());
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = (e) => rej(new Error('ws ' + e.message));
});
let id = 0;
const pend = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) {
    const { resolve, reject } = pend.get(m.id);
    pend.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
};
const send = (method, params = {}) => {
  const mid = ++id;
  ws.send(JSON.stringify({ id: mid, method, params }));
  return new Promise((resolve, reject) => pend.set(mid, { resolve, reject }));
};
const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
};
async function click(expr, what) {
  const box = await evalJs(`(() => {
    const el = ${expr};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) throw new Error('找不到：' + what);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(900);
}
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const p = path.resolve('../ops/shots', name);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  console.log('shot ->', name);
};
const btn = (t) => `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

// 打开设置
await click(`document.querySelector('button[title="本地引擎与模型状态"]')`, '设置入口');
await sleep(800);
await shot('i18n-zh-hans-general.png');

// 切繁体
await click(btn('繁體中文'), '繁體中文');
await sleep(1200);
const probe = await evalJs(`(() => {
  const t = document.body.innerText || '';
  return {
    hasSetZhi: t.includes('設置'),
    hasYuyan: t.includes('語言'),
    hasBaocun: t.includes('保存並重啟生效') || t.includes('保存並重啟'),
    sample: t.split(String.fromCharCode(10)).filter(Boolean).slice(0, 6),
  };
})()`);
console.log('繁体转换检查:', JSON.stringify(probe));
await shot('i18n-zh-hant-general.png');

// 缓存分区（目录卡片）
await click(`[...document.querySelectorAll('button')].filter((b) => (b.className||'').includes('py-[7px]')).find((b) => /緩存|缓存/.test(b.textContent||''))`, '緩存');
await sleep(900);
await shot('i18n-cache-paths.png');

// 创作 Agent（MCP 预留）
await click(`[...document.querySelectorAll('button')].filter((b) => (b.className||'').includes('py-[7px]')).find((b) => /Agent/.test(b.textContent||''))`, '創作 Agent');
await sleep(1200);
await evalJs(`(() => { const el = [...document.querySelectorAll('div')].find((d) => (d.textContent||'').includes('MCP / 插件')); if (el) el.scrollIntoView({ block: 'center' }); return 'ok'; })()`);
await sleep(500);
await shot('i18n-mcp.png');

const mcpProbe = await evalJs(`(() => {
  const t = document.body.innerText || '';
  const lines = t.split(String.fromCharCode(10)).map((x) => x.trim()).filter(Boolean);
  return {
    hasMcp: /MCP/.test(t),
    reservedLines: lines.filter((l) => /MCP|預留|预留|7300|傳輸|传输/.test(l)).slice(0, 8),
    simplifiedLeft: lines.filter((l) => /语言|多语言|当前版本仅提供|设置|模型|缓存|关于/.test(l)).slice(0, 6),
  };
})()`);
console.log('MCP 卡片检查:', JSON.stringify(mcpProbe));

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
