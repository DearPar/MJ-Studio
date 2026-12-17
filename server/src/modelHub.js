/**
 * 模型中心
 *
 * 为什么需要它：安装包只有百来 MB，而本地大模型动辄几 GB 到几十 GB，
 * 不可能随包分发。所以「内置模型」落地为：
 *   1. 内置一份可信的模型清单（ModelScope 国内镜像，直链下载，不需要账号）
 *   2. 前端显示 未下载 / 下载中 x% / 已就绪 / 使用中
 *   3. 下完即可切换并重启引擎，全程不离开界面
 *
 * 目录就是 localEngine 探测到的模型目录，用户自己丢 .gguf 进去也会被 listLocalModels 认出来。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  getModelDir,
  listLocalModels,
  getActiveModelFile,
  setActiveModelFile,
  startEngine,
  stopEngine,
} from './localEngine.js';

const MIRROR = 'https://modelscope.cn/api/v1/models';
const GB = 1024 ** 3;

/**
 * 清单原则：只放国内镜像上确实存在、且这套 llama.cpp 能直接跑的量化 GGUF。
 * minVram 是按「权重 + KV cache + 系统占用」给的经验值，用于前端提示能否在本机跑。
 */
export const MODEL_CATALOG = [
  {
    id: 'qwen3-8b',
    name: 'Qwen3 8B',
    params: '8B',
    sizeGB: 4.68,
    minVram: 8,
    repo: 'Qwen/Qwen3-8B-GGUF',
    file: 'Qwen3-8B-Q4_K_M.gguf',
    desc: '最轻，8G 显存笔记本也能跑；写旁白、改台词、短文案够用',
    tags: ['最快', '低显存'],
  },
  {
    id: 'qwen3-14b',
    name: 'Qwen3 14B',
    params: '14B',
    sizeGB: 8.38,
    minVram: 12,
    repo: 'Qwen/Qwen3-14B-GGUF',
    file: 'Qwen3-14B-Q4_K_M.gguf',
    desc: '均衡档：剧本、分镜、人物小传都能写，12G 以上显存',
    tags: ['推荐'],
  },
  {
    id: 'qwen3-30b-a3b',
    name: 'Qwen3 30B-A3B',
    params: '30B MoE',
    sizeGB: 17.28,
    minVram: 20,
    repo: 'Qwen/Qwen3-30B-A3B-GGUF',
    file: 'Qwen3-30B-A3B-Q4_K_M.gguf',
    desc: 'MoE 激活 3B：效果接近 35B，速度更快、显存更省；20G 以上',
    tags: ['效果最好'],
  },
];

/** id -> {status, received, total, error, startedAt} */
const downloads = new Map();

function downloadUrl(repo, file) {
  return `${MIRROR}/${repo}/repo?Revision=master&FilePath=${encodeURIComponent(file)}`;
}

/** 给前端看的合并视图：清单 + 本地状态 + 下载进度 */
export function getCatalog() {
  const active = getActiveModelFile();
  const local = new Map(listLocalModels().map((m) => [m.file.toLowerCase(), m]));

  const items = MODEL_CATALOG.map((item) => {
    const found = local.get(item.file.toLowerCase());
    const dl = downloads.get(item.id);
    return {
      ...item,
      installed: Boolean(found),
      localSizeGB: found?.sizeGB ?? null,
      active: item.file.toLowerCase() === String(active).toLowerCase(),
      download: dl
        ? {
            status: dl.status,
            received: dl.received,
            total: dl.total,
            percent: dl.total ? Math.min(99.9, (dl.received / dl.total) * 100) : null,
            speedMBps: dl.speedMBps || null,
            retried: dl.retried || 0,
            error: dl.error || null,
          }
        : null,
    };
  });

  // 用户自己放进去、不在清单里的 gguf 也要能选用
  const known = new Set(MODEL_CATALOG.map((i) => i.file.toLowerCase()));
  const extra = listLocalModels()
    .filter((m) => {
      const name = m.file.toLowerCase();
      if (known.has(name)) return false;
      // 多分片权重：只暴露 -00001-of-xxxxx，其余分片是同一个模型的后半截
      const shard = name.match(/-(\d{5})-of-(\d{5})\.gguf$/);
      if (shard && shard[1] !== '00001') return false;
      return true;
    })
    .map((m) => {
      // 分片模型显示总大小，而不是只看第一片
      const shard = m.file.toLowerCase().match(/^(.*)-00001-of-\d{5}\.gguf$/);
      const sizeGB = shard
        ? Number(
            listLocalModels()
              .filter((x) => x.file.toLowerCase().startsWith(`${shard[1]}-`))
              .reduce((sum, x) => sum + (x.sizeGB || 0), 0)
              .toFixed(2)
          )
        : m.sizeGB;
      return {
        id: `local:${m.file}`,
        name: m.file.replace(/\.gguf$/i, ''),
        params: '本地文件',
        sizeGB,
        minVram: null,
        file: m.file,
        desc: '你自己放进模型目录的权重',
        tags: ['本地'],
        installed: true,
        localSizeGB: m.sizeGB,
        active: m.file.toLowerCase() === String(active).toLowerCase(),
        download: null,
      };
    });

  return { dir: getModelDir(), active, items: [...items, ...extra] };
}

/** 启动下载（幂等：已下载/下载中都直接返回）；断点续传，失败自动重试 */
export function downloadModel(id) {
  const item = MODEL_CATALOG.find((c) => c.id === id);
  if (!item) throw new Error(`未知模型：${id}`);

  const dir = getModelDir();
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, item.file);
  if (fs.existsSync(finalPath)) return { ok: true, already: true };

  const running = downloads.get(id);
  if (running && running.status === 'downloading') return { ok: true, already: true, running: true };

  const partPath = `${finalPath}.part`;
  const state = {
    status: 'downloading',
    received: 0,
    total: Math.round(item.sizeGB * GB),
    speedMBps: 0,
    retried: 0,
    error: null,
    startedAt: Date.now(),
  };
  downloads.set(id, state);

  (async () => {
    try {
      const url = downloadUrl(item.repo, item.file);
      await downloadWithResume(url, partPath, state, 0);
      fs.renameSync(partPath, finalPath);
      state.status = 'done';
      state.speedMBps = null;
    } catch (err) {
      state.status = 'error';
      state.speedMBps = null;
      state.error = String(err?.message || err);
      // 保留 .part：下次点「下载」从断点继续，不再从 0 重来
    }
  })();

  return { ok: true, started: true };
}

const STALL_MS = 30000;
const MAX_ATTEMPTS = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 单次下载尝试：读 .part 已有字节，用 Range 续传；30 秒无数据视为断流；失败退避重试。
 * 之前的问题：出错直接删 .part 从头下 —— 几 GB 的文件基本下不完。
 */
export async function downloadWithResume(url, partPath, state, attempt) {
  let resumed = 0;
  try {
    resumed = fs.statSync(partPath).size;
  } catch {
    resumed = 0;
  }

  const base = Number(state.base) || 0;
  const headers = { 'user-agent': 'qiyu-studio', accept: '*/*' };
  if (resumed > 0) headers.range = `bytes=${resumed}-`;

  const ctrl = new AbortController();
  let lastData = Date.now();
  const stall = setInterval(() => {
    if (Date.now() - lastData > STALL_MS) ctrl.abort(new Error('网络 30 秒无数据'));
  }, 2000);

  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (res.status !== 200 && res.status !== 206) throw new Error(`下载失败 HTTP ${res.status}`);
    // 服务器不支持 Range 时会回 200，只能从头写
    if (resumed > 0 && res.status !== 206) resumed = 0;

    const contentLength = Number(res.headers.get('content-length')) || 0;
    if (contentLength && !state.total) state.total = base + resumed + contentLength;
    state.received = base + resumed;

    let lastTick = Date.now();
    let lastBytes = base + resumed;

    // 用 Transform 统计进度，保留背压（不能在流上挂 on('data') 做计数）
    let written = 0;
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        lastData = Date.now();
        state.received = base + resumed + (written += chunk.length);
        const now = Date.now();
        if (now - lastTick >= 1000) {
          state.speedMBps = Number((((state.received - lastBytes) / 1024 ** 2) / ((now - lastTick) / 1000)).toFixed(1));
          lastTick = now;
          lastBytes = state.received;
        }
        cb(null, chunk);
      },
    });

    const out = fs.createWriteStream(partPath, { flags: resumed > 0 ? 'a' : 'w' });
    // 必须用三阶段 pipeline：链里不能出现普通 .pipe()，否则上游错误（含 abort 断流）
    // 不会传播，pipeline 会永远挂住 -> 界面卡在「下载中」且重试不触发
    await pipeline(Readable.fromWeb(res.body), counter, out);
    clearInterval(stall);

    const size = fs.statSync(partPath).size;
    if (contentLength > 0 && size < resumed + contentLength - 1024) {
      throw new Error(`下载不完整：${size}/${resumed + contentLength}`);
    }
    return true;
  } catch (err) {
    clearInterval(stall);
    if (attempt + 1 < MAX_ATTEMPTS) {
      state.retried = (state.retried || 0) + 1;
      state.error = String(err?.message || err);
      await sleep(Math.min(8000, 800 * 2 ** attempt));
      return downloadWithResume(url, partPath, state, attempt + 1);
    }
    throw err;
  }
}

/** 切换模型：切换后重启引擎，失败会把错误原样带回前端 */
export async function activateModel(id) {
  const catalog = getCatalog();
  const item = catalog.items.find((c) => c.id === id);
  if (!item) throw new Error(`未知模型：${id}`);
  if (!item.installed) throw new Error('该模型还没下载完成');

  setActiveModelFile(item.file);
  stopEngine();
  const result = await startEngine({ modelFile: item.file });
  return { ok: Boolean(result?.ok), result, active: item.file };
}

/** 删除已下载的模型（不会删正在用的） */
export function removeModel(id) {
  const catalog = getCatalog();
  const item = catalog.items.find((c) => c.id === id);
  if (!item) throw new Error(`未知模型：${id}`);
  if (item.active) throw new Error('正在使用中的模型不能删除，请先切换到别的模型');
  const target = path.join(getModelDir(), item.file);
  if (!fs.existsSync(target)) return { ok: true, missing: true };
  fs.unlinkSync(target);
  downloads.delete(id);
  return { ok: true };
}
