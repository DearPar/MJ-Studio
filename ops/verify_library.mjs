// 验证资产库复用：面板显示「库」标记 → 铺画布直接带图 → 生成全部资产图跳过 → 图片存入资产库
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9463;
const APP = process.env.APP_PORT || '3201';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-lib-'));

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

await clickBox({ x: 900, y: 720 }, '空白处');
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区');
await sleep(1600);
await shot('library-panel');

// 面板里是否显示「📚 阿零」与「库 1」
const chipText = await evalJs(`(() => {
  const t = document.body.innerText || '';
  const idx = t.indexOf('资产清单');
  return t.slice(idx, idx + 260);
})()`);
console.log('面板资产区文本:', JSON.stringify(chipText));

// 铺画布（应直接带图）
await clickBox(await boxOf(byTextPart('按资产铺画布')), '按资产铺画布');
await sleep(2200);

const cv = (await (await fetch(`http://127.0.0.1:${APP}/api/project`)).json()).project;
const canvas = cv.canvases.find((c) => c.id === cv.activeCanvasId) || cv;
console.log(
  '铺后图片节点:',
  JSON.stringify((canvas.nodes || []).filter((n) => n.kind === 'image').map((n) => `${n.title} | ${n.status} | media=${n.mediaUrl || '-'}`))
);
await shot('library-canvas');

// 再次打开面板点「生成全部资产图」→ 应跳过已有图的
await clickBox(await boxOf(byTextPart('打开工作区')), '打开工作区（二次）');
await sleep(1200);
await clickBox(await boxOf(byTextPart('生成全部资产图')), '生成全部资产图');
await sleep(1500);
const jobsAll = (await (await fetch(`http://127.0.0.1:${APP}/api/queue`)).json()).jobs || [];
const active = jobsAll.filter((j) => ['queued', 'running'].includes(j.status));
console.log('点了生成后的活跃任务:', active.length, JSON.stringify(active.map((j) => j.title)));

// 图片节点上「存入资产库」→ 库里应新增
const before = (await (await fetch(`http://127.0.0.1:${APP}/api/characters`)).json()).characters.length;
await clickBox({ x: 80, y: 900 }, '面板外（关闭面板）');
await sleep(800);
// 图片节点工具条只在 hover 时显示：先把鼠标移到角色节点中心
const imgBox = await evalJs(`(() => {
  const img = [...document.querySelectorAll('img')].find((i) => (i.alt || '').includes('阿零'));
  if (!img) return null;
  const r = img.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`);
console.log('角色图位置:', JSON.stringify(imgBox));
if (imgBox) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: imgBox.x, y: imgBox.y, button: 'none', buttons: 0 });
  await sleep(700);
}
await shot('library-hover');
await clickBox(await boxOf(byTextPart('存入资产库')), '存入资产库');
await sleep(1500);
const after = (await (await fetch(`http://127.0.0.1:${APP}/api/characters`)).json()).characters;
console.log('库条目数:', before, '→', after.length, '| 新增:', JSON.stringify(after.slice(0, 2).map((c) => `${c.name}/${c.kind}/${c.imageUrl ? 'img' : 'no-img'}`)));
await shot('library-saved');

console.log('console errors:', errors.length, errors.slice(0, 2));
ws.close();
edge.kill();
