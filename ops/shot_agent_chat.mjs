// 在创作 Agent 里真实发消息（可多轮）并截图，核对「LLM 编排」来源与动作按钮
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9451;
const THEME = process.env.SHOT_THEME || 'dark';
const MSG = process.env.SHOT_MSG || '给我三个雪夜短片的开头方向，各一句话，先别建节点';
const MSG2 = process.env.SHOT_MSG2 || '';
const OUT = path.resolve('../ops/shots', `agent-chat-${THEME}.png`);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-chat-'));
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
  await sleep(900);
}

const metaCount = async () =>
  evalJs("((document.body.innerText || '').match(/LLM 编排|规则引擎/g) || []).length");

async function sendMessage(text, label) {
  const before = await metaCount();
  const setRes = await evalJs(`(() => {
    const el = document.querySelector('input[placeholder*="调用技能"]');
    if (!el) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(text)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
    return el.value;
  })()`);
  if (setRes === 'no-input') throw new Error('找不到输入框');
  await sleep(250);
  const sub = await evalJs(`(() => {
    const el = document.querySelector('input[placeholder*="调用技能"]');
    if (el && el.form) { el.form.requestSubmit(); return 'submitted'; }
    return 'no-form';
  })()`);
  console.log(`已发送（${label} / ${sub}），等待模型回复…`);
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    if ((await metaCount()) > before) return true;
  }
  return false;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(1200);
await evalJs(`localStorage.setItem('qiyu-theme', ${JSON.stringify(THEME)}); 'ok'`);
await send('Page.reload', { ignoreCache: false });
await sleep(6500);

await click(`document.querySelector('[data-agent-toggle="true"]')`, '创作Agent');
await click(`document.querySelector('button[title="调用技能"]')`, '技能按钮');
await click(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === '创作对话')`, '创作对话');

await sendMessage(MSG, '第 1 条');
if (MSG2) {
  await sleep(600);
  await sendMessage(MSG2, '第 2 条');
}

// 取最后一条来源标记的上下文
const tail = await evalJs(`(() => {
  const lines = (document.body.innerText || '').split('\\n').map((s) => s.trim()).filter(Boolean);
  let i = -1;
  for (let k = lines.length - 1; k >= 0; k--) { if (/LLM 编排|规则引擎/.test(lines[k])) { i = k; break; } }
  return i >= 0 ? lines.slice(Math.max(0, i - 12), i + 1) : [];
})()`);
console.log('最后一条回复上下文:', JSON.stringify(tail));

// 可选：点动作按钮，验证画布真的新增节点
if (process.env.SHOT_CLICK_ACTION) {
  const before = (await fetch('http://127.0.0.1:3090/api/project').then((r) => r.json())).project?.nodes?.length ?? 0;
  const probe = async () => {
    const p = (await fetch('http://127.0.0.1:3090/api/project').then((r) => r.json())).project || {};
    const n = (p.nodes || []).find((x) => x.id === 'video-test-1');
    return n ? String(n.prompt || '').slice(0, 60) : '(无测试节点)';
  };
  console.log('改前提示词:', await probe());
  const box = await evalJs(`(() => {
    const list = [...document.querySelectorAll('button')].filter((x) => (x.className || '').includes('from-sky-500'));
    const b = list[list.length - 1];
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: (b.textContent || '').trim(), y2: r.y };
  })()`);
  console.log('动作按钮:', box ? box.label : '未找到');
  if (box) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(2500);
    const after = (await fetch('http://127.0.0.1:3090/api/project').then((r) => r.json())).project?.nodes?.length ?? 0;
    console.log(`画布节点数：${before} → ${after}`, after > before ? '✅ 已创建' : '（节点数未变，若为改稿动作属正常）');
    console.log('改后提示词:', await probe());
  }
}

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
console.log('shot ->', OUT);

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
