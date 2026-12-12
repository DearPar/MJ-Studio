// 端到端验证：新建脚本节点 → AI 写剧本 → AI 拆解分镜+抽资产 → 按资产铺画布
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9453;
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-script-'));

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
    errors.push((m.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 200));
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
  const { x, y } = box;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(500);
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
  `[...document.querySelectorAll('button,div[role="button"],li')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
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
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

// 1. 双击空白画布 → 添加节点菜单 → 选「脚本」
await doubleClick(320, 880);
const menu = await evalJs(`(() => {
  const texts = [...document.querySelectorAll('div,button,li')]
    .map((e) => (e.textContent || '').trim())
    .filter((t) => t && t.length <= 12);
  return [...new Set(texts)].slice(0, 40);
})()`);
console.log('菜单候选:', JSON.stringify(menu.slice(0, 20)));
await shot('script-menu');

const scriptEntry = await boxOf(`[...document.querySelectorAll('button,div')].reverse().find((b) => /脚本生成器|^脚本$/.test((b.textContent||'').trim()))`);
if (!scriptEntry) {
  const all = await evalJs(`[...document.querySelectorAll('button')].map((b) => (b.textContent||'').trim()).filter((t) => t && t.length < 16)`);
  console.log('菜单按钮:', JSON.stringify([...new Set(all)].slice(0, 40)));
  throw new Error('菜单里没有「脚本」项');
}
await clickBox(scriptEntry, '脚本');
await sleep(1500);
await shot('script-node-created');

// 2. 双击脚本节点打开面板（找标题以「脚本」开头的节点）
const nodeBox = await evalJs(`(() => {
  const cands = [...document.querySelectorAll('div')]
    .filter((d) => (d.textContent || '').trim().startsWith('脚本') && d.getBoundingClientRect().width > 120 && d.getBoundingClientRect().width < 700);
  if (!cands.length) return null;
  cands.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
  const r = cands[0].getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + 16 };
})()`);
console.log('脚本节点坐标:', JSON.stringify(nodeBox));
if (!nodeBox) throw new Error('画布上没有脚本节点');
await doubleClick(nodeBox.x, nodeBox.y);
await sleep(1500);
await shot('script-panel-open');

// 3. 填入梗概并点「AI 写剧本」
const wroteStory = await evalJs(`(() => {
  const ta = document.querySelector('textarea');
  if (!ta) return 'no-textarea';
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, '雨夜霓虹都市，女信使护送一枚能重放记忆的胶片穿过旧城，送到档案修复师手上');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return 'filled';
})()`);
console.log('填梗概:', wroteStory);
const writeBtn = await boxOf(byTextPart('AI 写剧本'));
await clickBox(writeBtn, 'AI 写剧本');
console.log('已点击 AI 写剧本，等待模型…');
for (let i = 0; i < 30; i++) {
  await sleep(3000);
  const len = await evalJs(`(document.querySelector('textarea')?.value || '').length`);
  if (len > 300) {
    console.log(`写作完成，剧本 ${len} 字`);
    break;
  }
}
await shot('script-written');

// 4. 拆解分镜 + 抽资产
const boardBtn = await boxOf(byTextPart('AI 拆解分镜'));
await clickBox(boardBtn, 'AI 拆解分镜');
console.log('已点击拆解，等待模型…');
let assetInfo = null;
for (let i = 0; i < 40; i++) {
  await sleep(4000);
  assetInfo = await evalJs(`(() => {
    const t = document.body.innerText || '';
    const m = t.match(/资产清单（(\\d+)）/);
    const rows = (t.match(/结构化分镜表 \\((\\d+) 镜头\\)/) || [])[1];
    return { assets: m ? Number(m[1]) : 0, shots: rows ? Number(rows) : 0 };
  })()`);
  if (assetInfo.assets > 0 && assetInfo.shots > 0) break;
}
console.log('分镜/资产:', JSON.stringify(assetInfo));
await shot('script-storyboard');

// 5. 按资产铺画布
const before = (await (await fetch('http://127.0.0.1:3090/api/project')).json()).project;
const beforeCanvas = before.canvases.find((c) => c.id === before.activeCanvasId) || before;
const beforeCount = (beforeCanvas.nodes || []).length;
const spawnBtn = await boxOf(byTextPart('按资产铺画布'));
await clickBox(spawnBtn, '按资产铺画布');
await sleep(2500);
const after = (await (await fetch('http://127.0.0.1:3090/api/project')).json()).project;
const afterCanvas = after.canvases.find((c) => c.id === after.activeCanvasId) || after;
console.log(`节点数：${beforeCount} → ${(afterCanvas.nodes || []).length}`);
console.log(
  '新增节点标题:',
  JSON.stringify((afterCanvas.nodes || []).slice(-18).map((n) => `${n.kind}:${n.title}`))
);
await shot('script-pipeline');

console.log('console errors:', errors.length, errors.slice(0, 3));
ws.close();
edge.kill();
