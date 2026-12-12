// 完整链路：用 Agent 建 2 个镜头 → 批量改这两个镜头 → 流水线预览按新参数重排
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9455;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-batch2-'));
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
const activeNodes = async () => {
  const p = await project();
  const c = (p.canvases || []).find((x) => x.id === p.activeCanvasId);
  return c?.nodes || p.nodes || [];
};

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
  throw new Error('等待回复超时：' + label);
}

async function clickAction() {
  const count = await evalJs(`[...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500')).length`);
  if (!count) return 0;
  await click(`(() => { const l = [...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500')); return l[l.length - 1]; })()`, '动作按钮');
  return count;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

await click(`document.querySelector('[data-agent-toggle="true"]')`, '创作Agent');
await click(`document.querySelector('button[title="调用技能"]')`, '技能按钮');
await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === '创作对话')`, '创作对话');

await sendMessage('在画布建一个视频节点：白天午后暖光，女孩站在客厅窗前，中景固定机位', '建镜头A');
console.log('建A动作按钮数:', await clickAction());
await sleep(2500);

await sendMessage('再建一个视频节点：黄昏街道，男孩骑车穿过路口，跟拍镜头', '建镜头B');
console.log('建B动作按钮数:', await clickAction());
await sleep(2500);

let nodes = (await activeNodes()).filter((n) => n.kind === 'video');
console.log('当前活动画布视频节点:', nodes.map((n) => n.id));
if (nodes.length < 2) throw new Error('未创建 2 个视频节点，批量改无法验证');
const [n1, n2] = nodes.slice(-2);
const before1 = String(n1.prompt || '');
const before2 = String(n2.prompt || '');

await sendMessage('把画布上这两个镜头统一改成夜景冷蓝调，构图和机位都别动', '批量改两个镜头');
console.log('批量动作按钮数:', await clickAction());
await sleep(3000);

nodes = (await activeNodes()).filter((n) => n.kind === 'video');
const after1 = String(nodes.find((n) => n.id === n1.id)?.prompt || '');
const after2 = String(nodes.find((n) => n.id === n2.id)?.prompt || '');
console.log('① 镜头A:', after1 !== before1 ? '✅ 已改写' : '❌ 未改写', '|', before1.slice(0, 16), '→', after1.slice(0, 16));
console.log('① 镜头B:', after2 !== before2 ? '✅ 已改写' : '❌ 未改写', '|', before2.slice(0, 16), '→', after2.slice(0, 16));

await sendMessage('把「雪夜归家，女孩推开门看见屋里灯还亮着」搭成 6 镜头流水线', '搭流水线');
await clickAction();
await sleep(1500);
const statsBefore = await evalJs(`(() => { const m = (document.body.innerText||'').match(/(\\d+)\\s*镜头\\s*·\\s*约\\s*(\\d+)s/); return m ? m[0] : null; })()`);
console.log('② 重排前:', statsBefore);

await evalJs(`(() => {
  const nums = [...document.querySelectorAll('input[type="number"]')];
  if (nums.length < 2) return 'no-inputs';
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(nums[0], '4'); nums[0].dispatchEvent(new Event('input', { bubbles: true }));
  set.call(nums[1], '20'); nums[1].dispatchEvent(new Event('input', { bubbles: true }));
  return 'set';
})()`);
await sleep(400);
await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim().startsWith('重排'))`, '重排');
await sleep(5000);
const statsAfter = await evalJs(`(() => { const m = (document.body.innerText||'').match(/(\\d+)\\s*镜头\\s*·\\s*约\\s*(\\d+)s/); return m ? m[0] : null; })()`);
console.log('② 重排后:', statsAfter, statsAfter && statsAfter !== statsBefore ? '✅ 已重排' : '⚠ 未变化');

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(path.resolve('../ops/shots', 'pipeline-regenerated-dark.png'), Buffer.from(shot.data, 'base64'));
console.log('shot -> ops/shots/pipeline-regenerated-dark.png');

await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '取消')`, '取消');
await sleep(800);
console.log('② 取消后活动画布节点数:', (await activeNodes()).length);

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
