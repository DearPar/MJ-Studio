// 通用截图工具：SHOT_CLICKS 用 "文本1|文本2" 依次点击按钮，最后整页截图
// 用法：SHOT_OUT=assets SHOT_THEME=dark SHOT_CLICKS="资产库" node shot_page.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9446;
const THEME = process.env.SHOT_THEME || 'dark';
const CLICKS = (process.env.SHOT_CLICKS || '').split('|').filter(Boolean);
const OUT = path.resolve('../ops/shots', `${process.env.SHOT_OUT || 'page'}-${THEME}.png`);
const W = Number(process.env.SHOT_W || 1600);
const H = Number(process.env.SHOT_H || 1000);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-page-'));

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    `--window-size=${W},${H}`,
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
};

async function clickText(text) {
  const box = await evalJs(`(() => {
    const el = [...document.querySelectorAll('button,a,div[role="button"]')]
      .filter((b) => (b.textContent || '').trim().includes(${JSON.stringify(text)}))
      .map((b) => ({ b, r: b.getBoundingClientRect() }))
      .filter((o) => o.r.width > 10 && o.r.height > 10)
      .sort((a, z) => a.r.width * a.r.height - z.r.width * z.r.height)[0];
    if (!el) return null;
    el.b.scrollIntoView({ block: 'center' });
    const r = el.b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) throw new Error(`未找到按钮：${text}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(900);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.APP_PORT || 3090}/` });
await sleep(1200);
await evalJs(`localStorage.setItem('qiyu-theme', ${JSON.stringify(THEME)}); 'ok'`);
await send('Page.reload', { ignoreCache: false });
await sleep(6500);

for (const t of CLICKS) await clickText(t);
await sleep(1200);

const info = await evalJs(`(() => ({
  imgs: [...document.querySelectorAll('img')].length,
  broken: [...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth === 0).length,
  videos: [...document.querySelectorAll('video')].length
}))()`);
console.log('page:', JSON.stringify(info));

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
console.log('shot ->', OUT);

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
