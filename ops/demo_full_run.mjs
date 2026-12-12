// 实机演示：新画布 → AI 写剧本 → 拆镜+抽资产 → 生成全部资产图 → 首尾帧连续生成全部镜头
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9465;
const APP = process.env.APP_PORT || '3090';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-demo-'));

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
async function doubleClick(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  for (const count of [1, 2]) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: count });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: count });
    await sleep(60);
  }
  await sleep(700);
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
  `[...document.querySelectorAll('button,div')].reverse().find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
const byTextPart = (t) =>
  `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes(${JSON.stringify(t)}))`;
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUTDIR, `${name}.png`), Buffer.from(r.data, 'base64'));
  console.log('shot ->', name + '.png');
}
const queueActive = async () => {
  const jobs = (await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json()).jobs || [];
  return jobs.filter((j) => j.status === 'running' || j.status === 'queued');
};

// 0) 新画布，避免动到已有内容
const api = async (p, body) => {
  const res = await fetch(`http://127.0.0.1:${APP}${p}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
};
const proj = (await api('/api/project')).project;
const demoId = `canvas-demo-${Date.now().toString(36)}`;
proj.canvases = [...(proj.canvases || []), { id: demoId, name: '实机演示 12-11', nodes: [], edges: [] }];
proj.activeCanvasId = demoId;
proj.nodes = [];
proj.edges = [];
await api('/api/project', proj);
console.log('新画布:', demoId);

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${APP}/` });
await sleep(7000);

// 1) 新建脚本节点
await doubleClick(420, 560);
await clickBox(await boxOf(byText('脚本生成器')), '脚本生成器');
await sleep(1500);
await shot('demo-01-node');

// 2) 卡片的三个入口中选「剧本生成分镜脚本」，直接打开工作区
await clickBox(await boxOf(byTextPart('剧本生成分镜脚本')), '剧本生成分镜脚本');
await sleep(1800);

await evalJs(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, '雨夜霓虹的旧城，女信使护送一枚能重放记忆的胶片，穿过窄巷与天桥，最终交到档案修复师手中');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return 'ok';
})()`);
// 拆解镜头数改成 2（演示用，省 GPU 时间）
await evalJs(`(() => {
  const inputs = [...document.querySelectorAll('input[type=number]')];
  const target = inputs.find((i) => i.closest('label')?.textContent?.includes('拆解镜头数')) || inputs[1] || inputs[0];
  if (!target) return 'no-input';
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(target, '2');
  target.dispatchEvent(new Event('input', { bubbles: true }));
  return target.value;
})()`);
await shot('demo-02-filled');

// 3) AI 写剧本
await clickBox(await boxOf(byTextPart('AI 写剧本')), 'AI 写剧本');
console.log('写剧本中…');
for (let i = 0; i < 30; i += 1) {
  await sleep(3000);
  const len = await evalJs(`(document.querySelector('textarea')?.value || '').length`);
  if (len > 300) {
    console.log('剧本完成', len, '字');
    break;
  }
}
await shot('demo-03-script');

// 4) 拆镜 + 抽资产（先切首尾帧连续，铺画布时生效）
await clickBox(await boxOf(byText('首尾帧连续')), '首尾帧连续');
await sleep(300);
await clickBox(await boxOf(byTextPart('AI 拆解分镜')), 'AI 拆解分镜');
console.log('拆镜中…');
let board = { assets: 0, shots: 0 };
for (let i = 0; i < 40; i += 1) {
  await sleep(4000);
  board = await evalJs(`(() => {
    const t = document.body.innerText || '';
    const a = t.match(/资产清单（(\\d+)）/);
    const s = t.match(/结构化分镜表 \\((\\d+) 镜头\\)/);
    return { assets: a ? Number(a[1]) : 0, shots: s ? Number(s[1]) : 0 };
  })()`);
  if (board.assets > 0 && board.shots > 0) break;
}
console.log('分镜/资产:', JSON.stringify(board));
await shot('demo-04-storyboard');

// 5) 生成全部资产图（会自动铺画布 + 走 chain）
await clickBox(await boxOf(byTextPart('生成全部资产图')), '生成全部资产图');
console.log('资产图渲染中…');
for (let i = 0; i < 48; i += 1) {
  await sleep(10000);
  const active = await queueActive();
  const cv = (await api('/api/project')).project;
  const canvas = cv.canvases.find((c) => c.id === cv.activeCanvasId) || cv;
  const imgs = (canvas.nodes || []).filter((n) => n.kind === 'image');
  console.log(`[资产 ${(i + 1) * 10}s] 活跃=${active.length} 图片 ${imgs.filter((n) => n.mediaUrl).length}/${imgs.length}`);
  if (!active.length && imgs.length && imgs.every((n) => n.mediaUrl)) break;
}
await shot('demo-05-assets');

// 6) 生成全部镜头（chain 串行）
await clickBox(await boxOf(byTextPart('生成全部镜头')), '生成全部镜头');
console.log('镜头渲染中…');
for (let i = 0; i < 54; i += 1) {
  await sleep(10000);
  const jobs = (await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json()).jobs || [];
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const chain = jobs.filter((j) => j.chainId).slice(-3);
  console.log(
    `[镜头 ${(i + 1) * 10}s] 活跃=${active.length} ${chain.map((j) => `${j.chainIndex}/${j.chainTotal}:${j.status}`).join(' ')}`
  );
  if (!active.length) break;
}
await shot('demo-06-videos');

const finalProj = (await api('/api/project')).project;
const finalCanvas = finalProj.canvases.find((c) => c.id === finalProj.activeCanvasId) || finalProj;
console.log('最终节点:', JSON.stringify((finalCanvas.nodes || []).map((n) => `${n.kind}:${n.title}:${n.status}:${n.mediaUrl ? 'media' : '-'}`)));
console.log('console errors:', errors.length, errors.slice(0, 3));
ws.close();
edge.kill();
