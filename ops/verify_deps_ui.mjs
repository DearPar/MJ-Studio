// 真实点击「运行依赖」的一键安装按钮，并跟踪进度直到完成（验证 UI → 后台任务 → 落盘 全链路）
// 用法：node verify_deps_ui.mjs [dep]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9451;
const DEP = process.argv[2] || 'python';
const THEME = process.env.SHOT_THEME || 'dark';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-deps-'));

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
const consoleErrors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push((m.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 200));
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

async function clickAt(expr, what) {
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
  await sleep(600);
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const p = path.join(OUTDIR, `${name}-${THEME}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  console.log('shot ->', path.basename(p));
}

const byText = (t) =>
  `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').trim() === ${JSON.stringify(t)})`;
const byTextPart = (t) =>
  `[...document.querySelectorAll('button')].find((b) => (b.textContent||'').includes(${JSON.stringify(t)}))`;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(1200);
await evalJs(`localStorage.setItem('qiyu-theme', ${JSON.stringify(THEME)}); 'ok'`);
await send('Page.reload', { ignoreCache: false });
await sleep(7000);

await clickAt(`document.querySelector('button[title="本地引擎与模型状态"]')`, '设置入口');
await sleep(1000);
await clickAt(byText('模型'), '分区 模型');
await sleep(600);
await clickAt(byTextPart('生成引擎与工作流'), '引擎页签');
await sleep(1500);

// 依赖卡里的按钮文案随状态变化：未安装=一键安装 / 已就绪=重装 / 有外部实例=装本地副本
const labelFor = { python: '一键安装', ffmpeg: '重装', comfyui: '装本地副本' };
const target = labelFor[DEP];
console.log('点击按钮：', target);
await clickAt(byText(target), `安装 ${DEP}`);
await sleep(2500);
await shot(`deps-${DEP}-running`);

const probe = () =>
  evalJs(`(() => {
    const t = document.body.innerText || '';
    const lines = t.split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean);
    const i = lines.findIndex((l) => /^FFmpeg$|^Python$|^ComfyUI$/.test(l));
    return { lines: lines.slice(Math.max(0, i), i + 8) };
  })()`);

for (let i = 0; i < 40; i++) {
  await sleep(5000);
  const st = await probe();
  const joined = st.lines.join(' | ');
  console.log(`[${i * 5}s]`, joined.slice(0, 160));
  if (/已就绪/.test(joined) && i > 1) break;
}

// 点「重新检测」刷新状态，再截一张完成图
await clickAt(byText('重新检测'), '重新检测');
await sleep(2500);
await shot(`deps-${DEP}-done`);
console.log('console errors:', consoleErrors.length, consoleErrors.slice(0, 3));

ws.close();
edge.kill();
