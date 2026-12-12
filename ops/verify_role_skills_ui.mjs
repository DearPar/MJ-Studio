// 实测（走 UI 真实改动）：切角色自动套用推荐；用户手动改过后切角色保留自定义
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9450;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-roleskills2-'));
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
  await sleep(1300);
}
const btn = (t) => `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
const api = (p, init) => fetch(`http://127.0.0.1:3090${p}`, init).then((r) => r.json());
const setCfg = (ids) =>
  api('/api/llm/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activeAgentSkillIds: ids }),
  });
const cfg = async () => (await api('/api/llm/config')).config;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(7000);

await setCfg([]);
await send('Page.reload', { ignoreCache: false });
await sleep(6500);

// 1. 空挂载 → 切「分镜」，应自动套用 4 个推荐技能
await click(`document.querySelector('[data-agent-toggle="true"]')`, '创作Agent');
await click(btn('分镜'), '角色 分镜');
console.log('① 空→分镜:', (await cfg()).activeAgentSkillIds.length, '个', (await cfg()).activeAgentSkillIds);

// 2. 再切「提示词」，应替换为提示词角色的推荐集合
await click(btn('提示词'), '角色 提示词');
console.log('② 分镜→提示词:', (await cfg()).activeAgentSkillIds.length, '个', (await cfg()).activeAgentSkillIds);

// 3. 用户手动在「技能 Skill」页给画质精修组全选（自定义）
await click(btn('技能 Skill'), '技能分页');
await click(btn('全选'), '画质精修组全选');
const custom1 = (await cfg()).activeAgentSkillIds;
console.log('③ 手动全选画质组后:', custom1.length, '个');

// 4. 回对话页切「剪辑」，自定义应被保留（只提示）
await click(btn('创作对话'), '创作对话');
await click(btn('剪辑'), '角色 剪辑');
const after = (await cfg()).activeAgentSkillIds;
console.log('④ 自定义后切剪辑:', after.length, '个 →', JSON.stringify(after) === JSON.stringify(custom1) ? '已保留自定义 ✅' : '被覆盖 ❌');

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
