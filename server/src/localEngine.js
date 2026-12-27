import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { isWritableDir } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/**
 * 内置推理引擎（llama.cpp / llama-server）
 * - 由 Studio 后端直接管理进程，OpenAI 兼容接口，无需安装 Ollama
 * - 路径优先级：环境变量 → 安装目录 → 用户目录 qiyu/ → 应用数据目录
 *   安装包不可能带上 30GB 级模型，所以必须能在「用户已有的位置」把引擎和模型找出来，
 *   否则装完只会看到「引擎未安装」，却不知道该放哪。
 */
const LOCALAPPDATA = process.env.LOCALAPPDATA || '';
const DEFAULT_MODEL_FILE = process.env.STUDIO_LLM_MODEL || 'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf';

function engineCandidates() {
  return [
    process.env.STUDIO_LLAMA_DIR,
    path.join(ROOT, 'runtime', 'llama'),
    path.join(os.homedir(), 'qiyu', 'engine', 'llama'),
    LOCALAPPDATA ? path.join(LOCALAPPDATA, 'AIStudio', 'llm', 'engine', 'llama') : '',
    path.join(ROOT, '..', 'qiyu', 'engine', 'llama'),
  ].filter(Boolean);
}

function modelCandidates() {
  return [
    process.env.STUDIO_MODEL_DIR,
    path.join(os.homedir(), 'qiyu', 'models', 'qwen4'),
    LOCALAPPDATA ? path.join(LOCALAPPDATA, 'AIStudio', 'llm', 'models', 'qwen4') : '',
    path.join(ROOT, 'models', 'qwen4'),
    path.join(ROOT, '..', 'qiyu', 'models', 'qwen4'),
  ].filter(Boolean);
}

/** 目录里若没有默认文件名，就挑一个 gguf（优先 -00001-of- 分片），避免用户改名后认不出 */
function findModelFile(dir) {
  try {
    if (fs.existsSync(path.join(dir, DEFAULT_MODEL_FILE))) return DEFAULT_MODEL_FILE;
    const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.gguf'));
    if (!files.length) return null;
    return files.find((f) => /00001-of-/i.test(f)) || files[0];
  } catch {
    return null;
  }
}

function pickEngineDir() {
  for (const d of engineCandidates()) {
    if (fs.existsSync(path.join(d, 'llama-server.exe'))) return d;
  }
  return process.env.STUDIO_LLAMA_DIR || path.join(ROOT, 'runtime', 'llama');
}

function pickModel() {
  for (const d of modelCandidates()) {
    const f = findModelFile(d);
    if (f) return { dir: d, file: f };
  }
  // 全新机器还没有模型：不能回退到安装目录（Program Files 只读，模型中心下载会 EPERM），
  // 选第一个可写的候选目录并自动创建（Windows 下即 ~/qiyu/models/qwen4）
  const writable = modelCandidates().find(isWritableDir);
  return { dir: writable || process.env.STUDIO_MODEL_DIR || path.join(ROOT, 'models', 'qwen4'), file: DEFAULT_MODEL_FILE };
}

const ENGINE_DIR = pickEngineDir();
const MODEL_PICK = pickModel();
const MODEL_DIR = MODEL_PICK.dir;
const MODEL_FILE = MODEL_PICK.file;
const SERVER_EXE = process.env.STUDIO_LLAMA_EXE || path.join(ENGINE_DIR, 'llama-server.exe');
const PORT = Number(process.env.STUDIO_LLM_PORT || 11435);
const BASE_URL = `http://127.0.0.1:${PORT}/v1`;
const MODEL_NAME = process.env.STUDIO_LLM_NAME || 'qwen4-35b-a3b';

let child = null;
let starting = false;
let lastError = '';
// 当前激活的模型文件（可在模型中心切换，无需改 .env）
let activeModelFile = MODEL_FILE;

function exeExists() {
  return fs.existsSync(SERVER_EXE);
}

export function getModelDir() {
  return MODEL_DIR;
}

export function getActiveModelFile() {
  return activeModelFile;
}

/** 切换激活模型：只接受文件名，避免路径穿越 */
export function setActiveModelFile(file) {
  const name = path.basename(String(file || ''));
  if (!name || !name.toLowerCase().endsWith('.gguf')) return false;
  activeModelFile = name;
  return true;
}

/** 列出模型目录里所有 gguf（用户自己丢进去的也能用） */
export function listLocalModels() {
  try {
    return fs
      .readdirSync(MODEL_DIR)
      .filter((f) => f.toLowerCase().endsWith('.gguf'))
      .map((f) => {
        let size = null;
        try {
          size = fs.statSync(path.join(MODEL_DIR, f)).size;
        } catch {
          size = null;
        }
        return { file: f, sizeGB: size === null ? null : Number((size / 1024 ** 3).toFixed(2)) };
      })
      .sort((a, b) => (a.sizeGB || 0) - (b.sizeGB || 0));
  } catch {
    return [];
  }
}

function modelPath(file) {
  return path.join(MODEL_DIR, file || activeModelFile);
}

function modelExists(file) {
  try {
    return fs.statSync(modelPath(file)).size > 1024 * 1024;
  } catch {
    return false;
  }
}

async function probeHealth(timeoutMs = 1200) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: ctrl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function getStatus() {
  const running = Boolean(child && !child.killed);
  const engineInstalled = exeExists();
  const modelPresent = modelExists(activeModelFile);
  // Studio 自己没托管进程时，再探一下端口：外部/手工启动的实例也应显示为「运行中」
  const healthy = running || (engineInstalled ? await probeHealth(800) : false);
  // 找不到时给出可操作的位置提示，而不是只显示「未安装」
  const hint = engineInstalled && modelPresent
    ? ''
    : !engineInstalled
      ? `未找到 llama-server.exe。请把 llama.cpp 引擎放到：${path.join(ENGINE_DIR)}（或用环境变量 STUDIO_LLAMA_DIR 指定）`
      : `未找到模型文件。请把 .gguf 放到：${path.join(MODEL_DIR)}（或用环境变量 STUDIO_MODEL_DIR 指定）`;
  return {
    engineInstalled,
    modelPresent,
    running: healthy,
    external: healthy && !running,
    starting,
    port: PORT,
    baseUrl: BASE_URL,
    model: MODEL_NAME,
    engineDir: ENGINE_DIR,
    modelDir: MODEL_DIR,
    modelFile: activeModelFile,
    searchedEngineDirs: engineCandidates(),
    searchedModelDirs: modelCandidates(),
    hint,
    error: lastError,
  };
}

/**
 * 启动内置引擎（幂等）：已在跑则直接返回
 * @param {{ contextSize?: number, gpuLayers?: number, threads?: number }} opts
 */
export async function startEngine(opts = {}) {
  if (child && !child.killed) {
    if (await probeHealth()) return { ok: true, already: true };
    stopEngine();
  }

  // 端口上已经有实例在跑（例如用户手工启动、或 Studio 重启前遗留），直接认领，别再 spawn 一个来抢显存
  if (await probeHealth(1500)) {
    return { ok: true, already: true, external: true };
  }
  if (!exeExists()) {
    lastError = `引擎未安装：找不到 ${SERVER_EXE}`;
    return { ok: false, error: lastError };
  }
  const modelFile = opts.modelFile ? path.basename(String(opts.modelFile)) : activeModelFile;
  if (!modelExists(modelFile)) {
    lastError = `模型未就绪：找不到 ${modelPath(modelFile)}`;
    return { ok: false, error: lastError };
  }
  if (starting) return { ok: false, error: '正在启动中' };
  starting = true;
  lastError = '';

  if (modelFile !== activeModelFile && modelExists(modelFile)) activeModelFile = modelFile;

  const ctx = Number(opts.contextSize || process.env.STUDIO_LLM_CTX || 65536);
  const ngl = Number(opts.gpuLayers || process.env.STUDIO_LLM_NGL || 999);
  const threads = Number(opts.threads || process.env.STUDIO_LLM_THREADS || Math.max(4, os.cpus().length - 2));

  const args = [
    '-m', modelPath(activeModelFile),
    '--host', '127.0.0.1',
    '--port', String(PORT),
    '-ngl', String(ngl),
    '-c', String(ctx),
    '-t', String(threads),
    '--flash-attn', 'auto',
    '--no-warmup',
  ];

  try {
    child = spawn(SERVER_EXE, args, {
      cwd: ENGINE_DIR,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    child.stdout.on('data', (d) => {
      tail = (tail + d.toString()).slice(-4000);
    });
    child.stderr.on('data', (d) => {
      tail = (tail + d.toString()).slice(-4000);
    });
    child.on('exit', () => {
      child = null;
    });

    // 等待健康检查通过（模型加载可能 20~60 秒）
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      if (!child || child.killed) {
        lastError = `引擎进程退出：${tail.slice(-400)}`;
        starting = false;
        return { ok: false, error: lastError };
      }
      if (await probeHealth(1500)) {
        starting = false;
        return { ok: true, port: PORT, baseUrl: BASE_URL, model: MODEL_NAME };
      }
    }
    lastError = `启动超时：${tail.slice(-400)}`;
    starting = false;
    return { ok: false, error: lastError };
  } catch (err) {
    starting = false;
    lastError = err.message;
    return { ok: false, error: lastError };
  }
}

export function stopEngine() {
  if (child && !child.killed) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
  child = null;
  starting = false;
  return { ok: true };
}

export { BASE_URL, MODEL_NAME, PORT };
