// 验证「生成全部资产图」：打开剧本面板 → 全不选 → 只勾一个角色 → 提交 → 查队列
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9455;
const APP = process.env.APP_PORT || '3197';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-batch-'));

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
async function doubleClick(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  for (const count of [1, 2]) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: count });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: count });
    await sleep(60);
  }
  await sleep(700);
}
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

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${APP}/` });
await sleep(7000);

// 打开剧本节点面板
const nodeBox = await evalJs(`(() => {
  const cands = [...document.querySelectorAll('div')].filter((d) => {
    const r = d.getBoundingClientRect();
    return (d.textContent || '').trim().startsWith('剧本 · 测试') && r.width > 120 && r.width < 700;
  });
  if (!cands.length) return null;
  cands.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
  const r = cands[0].getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + 16 };
})()`);
console.log('剧本节点:', JSON.stringify(nodeBox));
if (!nodeBox) throw new Error('找不到剧本节点');
// 先点空白处关掉任何浮层菜单，再点卡片上的「打开工作区」
await clickBox({ x: 900, y: 720 }, '空白处');
await sleep(500);
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区');
await sleep(1600);
await shot('batch-panel-open');

// SKIP_FILTER=1 时保持全选；否则只留 1 个资产
if (!process.env.SKIP_FILTER) {
  await clickBox(await boxOf(byText('全不选')), '全不选');
  await sleep(400);
  const chip = await boxOf(byText('阿零'));
  console.log('角色 chip:', JSON.stringify(chip));
  await clickBox(chip, '阿零');
  await sleep(400);
}
await shot('batch-one-selected');

// 生成全部资产图
await clickBox(await boxOf(byTextPart('生成全部资产图')), '生成全部资产图');
await sleep(1500);
await shot('batch-submitted');

// 等队列跑完（最多 4 分钟），核对产物是否回填
for (let i = 0; i < 24; i += 1) {
  await sleep(10000);
  const q = await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json();
  const running = (q.jobs || []).filter((j) => j.status === 'running' || j.status === 'queued');
  console.log(`[${(i + 1) * 10}s] 队列 running/queued = ${running.length}`);
  if (!running.length) break;
}
await shot('batch-finished');

const projAfter = (await (await fetch(`http://127.0.0.1:${APP}/api/project`)).json()).project;
const cvAfter = projAfter.canvases.find((c) => c.id === projAfter.activeCanvasId) || projAfter;
console.log(
  '资产节点结果:',
  JSON.stringify(
    (cvAfter.nodes || [])
      .filter((n) => n.kind === 'image')
      .map((n) => `${n.title} | ${n.status} | media=${n.mediaUrl ? 'yes' : 'no'}`)
  )
);

const queue = await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json();
console.log('队列任务数:', (queue.jobs || []).length);
console.log(
  '任务:',
  JSON.stringify((queue.jobs || []).slice(-4).map((j) => ({ node: j.nodeId, status: j.status, title: j.title })))
);
const proj = (await (await fetch(`http://127.0.0.1:${APP}/api/project`)).json()).project;
const cv = proj.canvases.find((c) => c.id === proj.activeCanvasId) || proj;
console.log('节点:', JSON.stringify((cv.nodes || []).map((n) => `${n.kind}:${n.title}:${n.status}`)));
console.log('console errors:', errors.length, errors.slice(0, 2));
ws.close();
edge.kill();
