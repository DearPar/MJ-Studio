// 验证：流水线动作先弹分镜预览（不落画布），确认后才创建节点
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9453;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-pipe-'));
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
const metaCount = async () =>
  evalJs("((document.body.innerText || '').match(/LLM 编排|规则引擎/g) || []).length");
const project = async () => (await fetch('http://127.0.0.1:3090/api/project').then((r) => r.json())).project || {};

async function sendMessage(text, label) {
  const before = await metaCount();
  await evalJs(`(() => {
    const el = document.querySelector('input[placeholder*="调用技能"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(text)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
    return el.value;
  })()`);
  await sleep(250);
  await evalJs(`(() => { const el = document.querySelector('input[placeholder*="调用技能"]'); if (el?.form) el.form.requestSubmit(); return 'ok'; })()`);
  console.log(`已发送（${label}），等待回复…`);
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    if ((await metaCount()) > before) return;
  }
  throw new Error('等待回复超时');
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

const before = (await project()).nodes?.length ?? 0;
console.log('初始节点数:', before);

await click(`document.querySelector('[data-agent-toggle="true"]')`, '创作Agent');
await click(`document.querySelector('button[title="调用技能"]')`, '技能按钮');
await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === '创作对话')`, '创作对话');

await sendMessage('把「雪夜归家，女孩推开门看见屋里灯还亮着」搭成 6 镜头流水线', '搭流水线');

// 点动作按钮 → 应弹预览而不是直接铺节点
const label = await evalJs(`(() => {
  const list = [...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500'));
  const b = list[list.length - 1];
  return b ? (b.textContent || '').trim() : null;
})()`);
console.log('动作按钮:', label);
await click(`(() => { const l = [...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500')); return l[l.length - 1]; })()`, '动作按钮');
await sleep(1500);

const modalOpen = await evalJs(`(document.body.innerText || '').includes('分镜预览 · 确认后才会落画布')`);
const afterPreview = (await project()).nodes?.length ?? 0;
console.log('预览弹窗出现:', modalOpen, '| 此时节点数:', afterPreview, afterPreview === before ? '✅ 还没落画布' : '❌ 已提前创建');

const shotRows = await evalJs(`(() => {
  const t = document.body.innerText || '';
  const m = t.match(/(\\d+)\\s*镜头\\s*·\\s*约\\s*(\\d+)s/);
  return m ? { count: Number(m[1]), sec: Number(m[2]) } : null;
})()`);
console.log('预览统计:', JSON.stringify(shotRows));

const shot1 = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(path.resolve('../ops/shots', 'pipeline-preview-dark.png'), Buffer.from(shot1.data, 'base64'));
console.log('shot -> ops/shots/pipeline-preview-dark.png');

// 点「确认搭建」
const btnInfo = await evalJs(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => /确认搭建/.test(x.textContent || ''));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  return { rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, cx, cy, topTag: top?.tagName, topText: (top?.textContent || '').slice(0, 20) };
})()`);
console.log('确认按钮信息:', JSON.stringify(btnInfo));
await click(`[...document.querySelectorAll('button')].find((b) => /确认搭建/.test(b.textContent || ''))`, '确认搭建');
await sleep(3500);
const afterConfirm = (await project()).nodes?.length ?? 0;
console.log('确认后节点数:', afterConfirm, afterConfirm > before ? '✅ 已创建流水线' : '❌ 未创建');

const shot2 = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(path.resolve('../ops/shots', 'pipeline-after-confirm-dark.png'), Buffer.from(shot2.data, 'base64'));

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
