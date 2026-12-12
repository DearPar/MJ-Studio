// 功能实测：三级选择写入配置、无 Key 刷新列表报错、切换后恢复内置引擎
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9448;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-verify-'));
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
  await sleep(800);
}
const btn = (t) => `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
const btnPart = (t) => `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes(${JSON.stringify(t)}))`;
const api = (p) => fetch(`http://127.0.0.1:3090${p}`).then((r) => r.json());

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

const before = (await api('/api/llm/config')).config;
console.log('BEFORE:', JSON.stringify({ p: before.providerName, m: before.model, url: before.baseUrl, enabled: before.enabled }));

await click(`document.querySelector('button[title="本地引擎与模型状态"]')`, '设置');
await click(btn('模型'), '模型分区');
await click(btnPart('DeepSeek'), 'DeepSeek 供应商');
await click(btn('使用'), '使用第一个模型');
await sleep(1500);
const afterV3 = (await api('/api/llm/config')).config;
console.log('AFTER 选 DeepSeek-V3:', JSON.stringify({ p: afterV3.providerName, m: afterV3.model, url: afterV3.baseUrl, enabled: afterV3.enabled }));

// 无 Key 刷新列表 → 应给出明确报错
await click(btnPart('刷新列表'), '刷新列表');
await sleep(2000);
const toast = await evalJs(`(() => {
  const els = [...document.querySelectorAll('div,span')].filter((d) => /API Key|拉取|服务商返回|失败/.test(d.textContent || ''));
  return els.length ? els[els.length - 1].textContent.trim().slice(0, 120) : null;
})()`);
console.log('刷新列表(无 Key) 提示:', JSON.stringify(toast));

// 恢复内置引擎，避免动到用户原有配置
await click(btnPart('内置引擎'), '内置引擎供应商');
await click(btn('使用'), '使用内置引擎模型');
await sleep(1500);
const restored = (await api('/api/llm/config')).config;
console.log('RESTORED:', JSON.stringify({ p: restored.providerName, m: restored.model, url: restored.baseUrl, enabled: restored.enabled }));

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
