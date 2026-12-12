// 打开「素材广场 → Skill」与 Skill 节点工作区，截图核对分组展示
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9445;
const THEME = process.env.SHOT_THEME || 'dark';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-shot2-'));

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

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error('未拿到 Edge CDP 目标');
}

const ws = new WebSocket(await getWsUrl());
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = (e) => rej(new Error('ws error ' + e.message));
});

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
};
const send = (method, params = {}) => {
  const mid = ++id;
  ws.send(JSON.stringify({ id: mid, method, params }));
  return new Promise((resolve, reject) => pending.set(mid, { resolve, reject }));
};
const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result?.value;
};

async function rectOf(expr) {
  return evalJs(`(() => {
    const el = ${expr};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
}

async function clickBox(box, count = 1) {
  if (!box) throw new Error('元素不可见');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  for (let i = 0; i < count; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  }
}

async function doubleClickBox(box) {
  if (!box) throw new Error('元素不可见');
  const { x, y } = box;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(60);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 });
}

async function shot(name, clip) {
  const params = { format: 'png', captureBeyondViewport: false };
  if (clip) params.clip = { ...clip, scale: 2 };
  const r = await send('Page.captureScreenshot', params);
  const p = path.join(OUTDIR, name);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  console.log('shot ->', p);
  return p;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(1200);
await evalJs(`localStorage.setItem('qiyu-theme', ${JSON.stringify(THEME)}); 'ok'`);
await send('Page.reload', { ignoreCache: false });
await sleep(6500);

// 1. 切到「素材广场」
const tabBox = await rectOf(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes('素材广场'))`);
await clickBox(tabBox);
await sleep(1200);

// 2. 切到「Skill」子页签
const skTab = await rectOf(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skill')`);
await clickBox(skTab);
await sleep(1200);

const gcount = await evalJs(`(() => {
  const txt = [...document.querySelectorAll('span')].map(s=>s.textContent.trim());
  return txt.filter(t=>/^(画质精修|结构校正|角色与一致性|参考图控制|负面词与音效|风格与美学)$/.test(t));
})()`);
console.log('plaza groups:', JSON.stringify(gcount));
await shot(`plaza-skill-${THEME}.png`, { x: 0, y: 0, width: 330, height: 1000 });

// 3. 放一个 Skill 节点到画布
const placeBtn = await rectOf(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes('放置为画布 Skill 节点') || (b.textContent||'').includes('注入到'))`);
await clickBox(placeBtn);
await sleep(1200);

// 4. 双击画布上的 Skill 节点，打开 Skill 节点工作区
const nodeBox = await evalJs(`(() => {
  const span = [...document.querySelectorAll('span')].find((s) => s.textContent.trim().startsWith('Skill ·'));
  if (!span) return null;
  let el = span;
  while (el && el !== document.body) {
    const r = el.getBoundingClientRect();
    if (r.width > 120 && r.height > 80) {
      return { x: r.x + r.width / 2, y: r.y + r.height * 0.45, w: r.width, h: r.height };
    }
    el = el.parentElement;
  }
  return null;
})()`);
console.log('nodeBox:', JSON.stringify(nodeBox));

if (nodeBox) {
  await doubleClickBox(nodeBox);
  await sleep(1600);
  const panel = await evalJs(`(() => {
    const t = [...document.querySelectorAll('div')].find((d)=> (d.textContent||'').includes('Skill 技能节点工作区'));
    return !!t;
  })()`);
  console.log('skill panel open:', panel);
  await shot(`skillpanel-${THEME}.png`);
}

// 5. 可选：验证「所属分组」下拉 + 保存写回文件的完整链路（VERIFY=1）
if (process.env.VERIFY) {
  for (const target of ['other', 'quality']) {
    const setRes = await evalJs(`(() => {
      const sels = [...document.querySelectorAll('select')];
      const sel = sels.find((s) => [...s.options].some((o) => o.value === 'other')) || sels[0];
      if (!sel) return { err: 'no-select', count: sels.length };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, ${JSON.stringify(target)});
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { count: sels.length, value: sel.value };
    })()`);
    console.log('select:', JSON.stringify(setRes));
    await sleep(400);
    const saveBox = await rectOf(`[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes('保存到 skills/ 文件夹'))`);
    await clickBox(saveBox);
    await sleep(1500);
    const res = await fetch('http://127.0.0.1:3090/api/prompt-skills').then((r) => r.json());
    const hit = res.skills.find((s) => s.filename === '画面文字准确.json');
    console.log(`save as ${target} ->`, hit?.category);
  }
}

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
