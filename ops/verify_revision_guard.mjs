// 验证多窗口覆盖保护：页面加载后外部写入 → 页面再保存应自动采用服务端最新
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9467;
const APP = process.env.APP_PORT || '3203';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-rev-'));
const OUTDIR = path.resolve('../ops/shots');

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1400,900',
    '--no-first-run',
    '--no-default-browser-check',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ],
  { stdio: 'ignore' }
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wsUrl() {
  for (let i = 0; i < 60; i += 1) {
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
const api = async (p, body) => {
  const res = await fetch(`http://127.0.0.1:${APP}${p}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: `http://127.0.0.1:${APP}/` });
await sleep(7000);

console.log('页面加载后 revision:', (await api('/api/project'))?.data?.revision);
console.log('页面标题:', await evalJs(`document.querySelector('header,div')?.textContent?.slice(0,10) || ''`));

// 外部窗口写入（改名 + 加一个空画布），revision +1
const g = (await api('/api/project')).data;
const remote = g.project || { canvases: [], activeCanvasId: null, nodes: [], edges: [] };
remote.projectName = '外部窗口改名';
remote.canvases = [...(remote.canvases || []), { id: 'canvas-remote', name: '外部画布', nodes: [], edges: [] }];
const saveRes = await api('/api/project', { ...remote, baseRevision: g.revision });
console.log('外部写入:', saveRes.status, '→ revision', saveRes.data.revision);

// 页面产生一次改动触发自动保存（旧 revision → 应 409 并被自动纠正）
await evalJs(`(() => {
  document.dispatchEvent(new MouseEvent('mousedown', { clientX: 600, clientY: 500, bubbles: true }));
  return 'ok';
})()`);
// 双击空白 → 添加节点菜单 → 文本，产生改动
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 600, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 600, button: 'left', buttons: 0, clickCount: 1 });
for (const count of [1, 2]) {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 600, button: 'left', buttons: 1, clickCount: count });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 600, button: 'left', buttons: 0, clickCount: count });
  await sleep(70);
}
await sleep(900);
const menuText = await evalJs(`(() => {
  const btns = [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter((t) => t && t.length <= 8);
  return [...new Set(btns)].slice(0, 20);
})()`);
console.log('菜单候选:', JSON.stringify(menuText));
const ok = await evalJs(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '文本');
  if (!b) return 'no-text-btn';
  const r = b.getBoundingClientRect();
  return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
})()`);
if (ok && ok !== 'no-text-btn') {
  const box = JSON.parse(ok);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(2500);
}
const after = await evalJs(`(() => {
  const t = document.body.innerText || '';
  return {
    hasRemoteName: t.includes('外部窗口改名'),
    hasRemoteCanvas: t.includes('外部画布'),
    toast: (t.match(/其他窗口[^\\n]*/) || [])[0] || '',
  };
})()`);
console.log('页面结果:', JSON.stringify(after));
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(OUTDIR, 'revision-guard.png'), Buffer.from(shot.data, 'base64'));
console.log('shot -> revision-guard.png');
ws.close();
edge.kill();
