// 通过 Edge 无头 + CDP 打开 Studio，切到「技能 Skill」分页并截图（视觉核对用）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9444;
const THEME = process.env.SHOT_THEME || 'dark';
const OUT = path.resolve(`../ops/shots/skills-grouped-${THEME}.png`);
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-shot-'));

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
  { stdio: 'ignore', detached: false }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 50; i++) {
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

const wsUrl = await getWsUrl();
const ws = new WebSocket(wsUrl);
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800));
  return r.result?.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 1600,
  height: 1000,
  deviceScaleFactor: 2,
  mobile: false,
});
await send('Page.navigate', { url: 'http://127.0.0.1:3090/' });
await sleep(1200);
await evalJs(`localStorage.setItem('qiyu-theme', ${JSON.stringify(THEME)}); document.documentElement.setAttribute('data-theme', ${JSON.stringify(THEME)}); 'ok'`);
await send('Page.reload', { ignoreCache: false });
await sleep(7000);

const boot = await evalJs(`(() => ({
  textLen: (document.body.innerText||'').length,
  hasToggle: !!document.querySelector('[data-agent-toggle="true"]'),
  rootChildren: document.getElementById('root')?.children.length ?? -1,
  btnLabels: [...document.querySelectorAll('button')].slice(0, 12).map(b=>b.textContent.trim()).filter(Boolean)
}))()`);
console.log('boot:', JSON.stringify(boot));

// 用受信任的鼠标事件点击（部分 React 组件对合成 click 不响应）
async function clickSelector(sel, label) {
  const box = await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) throw new Error('未找到元素: ' + label);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
}

// 1. 打开右下角「创作Agent」
const diag = await evalJs(`(() => {
  const el = document.querySelector('[data-agent-toggle="true"]');
  const r = el.getBoundingClientRect();
  const cx = r.x + r.width/2, cy = r.y + r.height/2;
  const top = document.elementFromPoint(cx, cy);
  return { rect: {x:r.x,y:r.y,w:r.width,h:r.height}, topTag: top?.tagName, topText: (top?.textContent||'').slice(0,20), topCls: (top?.className||'').toString().slice(0,60) };
})()`);
console.log('diag:', JSON.stringify(diag));
await clickSelector('[data-agent-toggle="true"]', '创作Agent');
const errs = await evalJs(`(() => ({ errs: window.__errs || [], glass: document.querySelectorAll('.libtv-glass').length, toggleCls: (document.querySelector('[data-agent-toggle="true"]').className||'').includes('sky') }))()`);
console.log('errs:', JSON.stringify(errs));
await sleep(1500);

const afterOpen = await evalJs(`(() => ({
  drawer: !!document.querySelector('.libtv-glass.fixed'),
  labels: [...document.querySelectorAll('button')].map(b=>b.textContent.trim()).filter(t=>/技能|创作对话|大模型|关闭/.test(t))
}))()`);
console.log('after open:', JSON.stringify(afterOpen));

// 2. 切到「技能 Skill」分页
const tabBox = await evalJs(`(() => {
  const t = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '技能 Skill');
  if (!t) return null;
  const r = t.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`);
if (!tabBox) throw new Error('未找到「技能 Skill」分页按钮');
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tabBox.x, y: tabBox.y, button: 'none', buttons: 0 });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tabBox.x, y: tabBox.y, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tabBox.x, y: tabBox.y, button: 'left', buttons: 0, clickCount: 1 });
await sleep(1500);

const css0 = await evalJs(`(() => {
  const head = [...document.querySelectorAll('span')].find((s) => s.textContent.includes('技能库'));
  const card = head ? head.closest('div.rounded-2xl') : null;
  const inp = document.querySelector('input[placeholder="搜索技能名 / 用途"]');
  const g = (el) => (el ? getComputedStyle(el).backgroundColor : null);
  return { cardBg: g(card), inputBg: g(inp), drawerBg: g(document.querySelector('.libtv-glass.fixed')) };
})()`);
console.log('css:', JSON.stringify(css0));

const stat = await evalJs(`(() => {
  const heads = [...document.querySelectorAll('button')].map(b=>b.textContent.trim());
  const groupTitles = heads.filter(h => /画质精修|结构校正|角色与一致性|参考图控制|负面词与音效|风格与美学/.test(h));
  return { groupCount: groupTitles.length, sample: groupTitles.slice(0,2) };
})()`);

// 只截右侧抽屉区域，便于放大核对
const clipBox = await evalJs(`(() => { const el=[...document.querySelectorAll('.libtv-glass')].find(e=>e.textContent.includes('技能库'))||document.body; const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`);
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { ...clipBox, scale: 2 } });
fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));

console.log('groups:', JSON.stringify(stat));
console.log('screenshot ->', OUT);

ws.close();
edge.kill();
await sleep(300);
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
