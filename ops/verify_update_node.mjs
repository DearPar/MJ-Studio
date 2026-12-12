// 端到端：先让 Agent 建节点，再让 Agent 改写该节点的提示词，验证 update_node 落盘
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9452;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-update-'));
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
    if ((await metaCount()) > before) return true;
  }
  throw new Error('等待回复超时：' + label);
}

async function clickAction() {
  const box = await evalJs(`(() => {
    const list = [...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500'));
    const b = list[list.length - 1];
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: (b.textContent || '').trim() };
  })()`);
  if (!box) return null;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(3000); // 等画布自动保存（1.8s 防抖）
  return box.label;
}

const project = async () => (await fetch('http://127.0.0.1:3090/api/project').then((r) => r.json())).project || {};
const videoNodes = async () => (await project()).nodes?.filter((n) => n.kind === 'video') || [];

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

await click(`document.querySelector('[data-agent-toggle="true"]')`, '创作Agent');
await click(`document.querySelector('button[title="调用技能"]')`, '技能按钮');
await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === '创作对话')`, '创作对话');

// ① 建节点
await sendMessage('帮我在画布上建一个雪夜视频节点：女孩推开木门，暖气扑面', '第 1 条：建节点');
const label1 = await clickAction();
console.log('① 动作按钮:', label1);
const v1 = await videoNodes();
console.log('① 画布视频节点:', v1.map((n) => n.id));
if (!v1.length) throw new Error('建节点失败，后续改稿无法验证');
const targetId = v1[v1.length - 1].id;
const before = String(v1[v1.length - 1].prompt || '');
console.log('① 原提示词前 40 字:', before.slice(0, 40));

// ② 改写该节点
await sleep(700);
await sendMessage(`把刚才那个镜头改成白天正午暖光，构图和人物位置不要动`, '第 2 条：改稿');
const label2 = await clickAction();
console.log('② 动作按钮:', label2);
const v2 = await videoNodes();
const after = String(v2.find((n) => n.id === targetId)?.prompt || '');
console.log('② 改后提示词前 40 字:', after.slice(0, 40));
console.log('② 结果:', after && after !== before ? '✅ 提示词已被改写' : '❌ 未改写');
console.log('② 节点数没变（应为同数）:', v1.length, '→', v2.length);

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(path.resolve('../ops/shots', 'agent-update-node-dark.png'), Buffer.from(shot.data, 'base64'));
console.log('shot -> ops/shots/agent-update-node-dark.png');

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
console.log('TARGET_ID=' + targetId);
process.exit(0);
