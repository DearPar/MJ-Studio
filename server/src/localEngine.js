import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/**
 * 内置推理引擎（llama.cpp / llama-server）
 * - 由 Studio 后端直接管理进程，OpenAI 兼容接口，无需安装 Ollama
 * - 引擎与模型路径可用环境变量覆盖；默认放在仓库外的 runtime/ 与 models/
 */
const ENGINE_DIR = process.env.STUDIO_LLAMA_DIR || path.join(ROOT, 'runtime', 'llama');
const MODEL_DIR = process.env.STUDIO_MODEL_DIR || path.join(ROOT, '..', 'qiyu', 'models', 'qwen4');
const MODEL_FILE = process.env.STUDIO_LLM_MODEL || 'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf';
const SERVER_EXE = process.env.STUDIO_LLAMA_EXE || path.join(ENGINE_DIR, 'llama-server.exe');
const PORT = Number(process.env.STUDIO_LLM_PORT || 11435);
const BASE_URL = `http://127.0.0.1:${PORT}/v1`;
const MODEL_NAME = process.env.STUDIO_LLM_NAME || 'qwen4-35b-a3b';

let child = null;
let starting = false;
let lastError = '';

function exeExists() {
  return fs.existsSync(SERVER_EXE);
}

function modelPath() {
  return path.join(MODEL_DIR, MODEL_FILE);
}

function modelExists() {
  try {
    return fs.statSync(modelPath()).size > 1024 * 1024;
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

export function getStatus() {
  const running = Boolean(child && !child.killed);
  return {
    engineInstalled: exeExists(),
    modelPresent: modelExists(),
    running,
    starting,
    port: PORT,
    baseUrl: BASE_URL,
    model: MODEL_NAME,
    engineDir: ENGINE_DIR,
    modelDir: MODEL_DIR,
    modelFile: MODEL_FILE,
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
  if (!exeExists()) {
    lastError = `引擎未安装：找不到 ${SERVER_EXE}`;
    return { ok: false, error: lastError };
  }
  if (!modelExists()) {
    lastError = `模型未就绪：找不到 ${modelPath()}`;
    return { ok: false, error: lastError };
  }
  if (starting) return { ok: false, error: '正在启动中' };
  starting = true;
  lastError = '';

  const ctx = Number(opts.contextSize || process.env.STUDIO_LLM_CTX || 65536);
  const ngl = Number(opts.gpuLayers || process.env.STUDIO_LLM_NGL || 999);
  const threads = Number(opts.threads || process.env.STUDIO_LLM_THREADS || Math.max(4, os.cpus().length - 2));

  const args = [
    '-m', modelPath(),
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
