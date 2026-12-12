// 只验证 chain 提交是否生成链路任务（不等待渲染，避免占用 GPU）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9461;
const APP = process.env.APP_PORT || '3198';
const OUTDIR = path.resolve('../ops/shots');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-chainsub-'));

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
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push((m.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 160));
  }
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
async function clickBox(box, what) {
  if (!box) throw new Error('找不到：' + what);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(600);
}
async function boxOf(expr) {
  return evalJs(`(() => {
    const el = ${expr};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
}
const byText = (t) =>
  `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
const byTextPart = (t) =>
  `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes(${JSON.stringify(t)}))`;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${APP}/` });
await sleep(7000);

await clickBox({ x: 900, y: 720 }, '空白处');
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区');
await sleep(1400);
await clickBox(await boxOf(byText('首尾帧连续')), '首尾帧连续');
await sleep(300);
await clickBox(await boxOf(byTextPart('按资产铺画布')), '按资产铺画布');
await sleep(1800);
// 铺画布后会关闭面板，重新打开再提交镜头
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区（二次）');
await sleep(1200);
await clickBox(await boxOf(byTextPart('生成全部镜头')), '生成全部镜头');
await sleep(1800);

const jobs = (await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json()).jobs || [];
const chainJobs = jobs.filter((j) => j.chainId);
console.log('任务数:', jobs.length, '| 带 chainId:', chainJobs.length);
console.log(
  '链路任务:',
  JSON.stringify(chainJobs.map((j) => `${j.chainId}#${j.chainIndex}/${j.chainTotal} ${j.status} ${j.title}`))
);

const proj = (await (await fetch(`http://127.0.0.1:${APP}/api/project`)).json()).project;
const cv = proj.canvases.find((c) => c.id === proj.activeCanvasId) || proj;
console.log('scriptData.linkMode:', (cv.nodes || []).find((n) => n.kind === 'script')?.scriptData?.linkMode);
console.log('console errors:', errors.length, errors.slice(0, 2));

// 立刻取消，避免真的去占 GPU
await fetch(`http://127.0.0.1:${APP}/api/comfy/interrupt`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ cancelAll: true }),
});
console.log('已取消测试任务');
ws.close();
edge.kill();
