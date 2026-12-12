// 依次打开设置页 7 个分区并截图（用于视觉核对）
// 用法：SHOT_THEME=dark|light node shot_settings.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9447;
const THEME = process.env.SHOT_THEME || 'dark';
const OUTDIR = path.resolve('../ops/shots');
fs.mkdirSync(OUTDIR, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-settings-'));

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
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push('EXCEPTION ' + (m.params.exceptionDetails?.exception?.description || '').slice(0, 200));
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
  await sleep(700);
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

// 打开设置（左栏标题为「本地引擎与模型状态」的按钮）
await clickAt(`document.querySelector('button[title="本地引擎与模型状态"]')`, '设置入口');
await sleep(1200);
await shot('settings-general');

for (const [label, file] of [
  ['模型', 'settings-models'],
  ['创作 Agent', 'settings-agent'],
  ['画布', 'settings-canvas'],
  ['缓存', 'settings-cache'],
  ['通知', 'settings-notification'],
  ['关于', 'settings-about'],
]) {
  await clickAt(byText(label), `分区 ${label}`);
  await sleep(900);
  await shot(file);
}

// 模型分区下的两个二级页签
await clickAt(byText('模型'), '分区 模型');
await sleep(500);
await clickAt(byTextPart('生成引擎与工作流'), '引擎页签');
await sleep(1500);
await shot('settings-engine');
await clickAt(byTextPart('硬件与推荐'), '硬件页签');
await sleep(1500);
await shot('settings-hardware');

// 供应商三级：切到内置引擎 / 远程供应商
await clickAt(byTextPart('大模型（供应商'), '大模型页签');
await sleep(500);
await clickAt(byTextPart('DeepSeek'), '供应商 DeepSeek');
await sleep(900);
await shot('settings-models-deepseek');

const probe = await evalJs(`(() => {
  const nav = [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim());
  return {
    navCount: nav.filter((t) => ['通用','模型','创作 Agent','画布','缓存','通知','关于'].includes(t)).length,
    providers: nav.filter((t) => /DeepSeek|通义千问|智谱|MiniMax|Claude|OpenAI|内置引擎|生成引擎|自定义/.test(t)).slice(0, 12),
  };
})()`);
console.log('probe:', JSON.stringify(probe));
console.log('console errors:', consoleErrors.length, consoleErrors.slice(0, 3));

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
