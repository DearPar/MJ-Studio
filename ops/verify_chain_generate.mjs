// 验证 chain 模式真实出片：生成资产 → 生成全部镜头（串行链路）→ 核对两镜产出
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9459;
const APP = process.env.APP_PORT || '3198';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-chaingen-'));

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
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUTDIR, `${name}.png`), Buffer.from(r.data, 'base64'));
  console.log('shot ->', name + '.png');
}

const queue = async () => (await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json()).jobs || [];
const project = async () => {
  const p = (await (await fetch(`http://127.0.0.1:${APP}/api/project`)).json()).project;
  return p.canvases.find((c) => c.id === p.activeCanvasId) || p;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${APP}/` });
await sleep(7000);

await clickBox({ x: 900, y: 720 }, '空白处');
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区');
await sleep(1400);

// 1) 选「首尾帧连续」后生成资产图（会自动先铺画布）
await clickBox(await boxOf(byText('首尾帧连续')), '首尾帧连续');
await sleep(400);
await clickBox(await boxOf(byTextPart('生成全部资产图')), '生成全部资产图');
console.log('已提交资产图，等待出图…');
for (let i = 0; i < 18; i += 1) {
  await sleep(10000);
  const jobs = await queue();
  const running = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  console.log(`[资产 ${(i + 1) * 10}s] running/queued=${running.length}`);
  if (!running.length) break;
}
const cvA = await project();
console.log('资产状态:', JSON.stringify((cvA.nodes || []).filter((n) => n.kind === 'image').map((n) => `${n.title}:${n.status}:${n.mediaUrl ? 'media' : 'no-media'}`)));

// 2) 生成全部镜头（chain）
await clickBox(await boxOf(byTextPart('生成全部镜头')), '生成全部镜头');
console.log('已提交镜头链路，等待串行渲染…');
let chainSeen = new Set();
for (let i = 0; i < 36; i += 1) {
  await sleep(10000);
  const jobs = await queue();
  jobs.filter((j) => j.chainId).forEach((j) => chainSeen.add(`${j.chainId}#${j.chainIndex}/${j.chainTotal}:${j.status}`));
  const running = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const chainJobs = jobs.filter((j) => j.chainId);
  console.log(
    `[镜头 ${(i + 1) * 10}s] 队列=${running.length} 链路=${chainJobs.map((j) => `${j.chainIndex}/${j.chainTotal}:${j.status}`).join(' ')}`
  );
  if (!running.length) break;
}
await shot('chain-videos-done');

const cvB = await project();
console.log(
  '镜头结果:',
  JSON.stringify(
    (cvB.nodes || [])
      .filter((n) => n.kind === 'video')
      .map((n) => `${n.title} | ${n.videoMode} | ${n.status} | media=${n.mediaUrl ? 'yes' : 'no'} | last=${n.lastFrameUrl ? 'yes' : 'no'}`)
  )
);
console.log('链路快照:', JSON.stringify([...chainSeen]));
console.log('console errors:', errors.length, errors.slice(0, 3));
ws.close();
edge.kill();
