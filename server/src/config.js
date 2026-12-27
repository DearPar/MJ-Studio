/**
 * Centralized zero-dependency `.env` & path configuration for Qiyu Studio.
 * Loads `<project_root>/.env` into `process.env` (without overriding existing OS env vars)
 * and resolves ComfyUI, Python, Models, FFmpeg, and Local VLM paths portably across OSes.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

/**
 * 用户级状态目录（可写）：安装到 Program Files 时程序目录只读，
 * 运行期生成的配置（studio.env）、依赖与额外模型路径配置都落到这里。
 */
export const USER_STATE_DIR =
  process.env.STUDIO_USER_DIR?.trim() ||
  (process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'AIStudio')
    : path.join(os.homedir(), '.config', 'AIStudio'));
export const USER_ENV_PATH = path.join(USER_STATE_DIR, 'studio.env');

const OS_ENV_KEYS = new Set(Object.keys(process.env));

function loadDotEnv(envPath, override = false) {
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!key) continue;
      if (override && OS_ENV_KEYS.has(key)) continue; // 启动器注入的真实环境变量优先
      if (override || process.env[key] === undefined || process.env[key] === '') {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed .env
  }
}

loadDotEnv(path.join(PROJECT_ROOT, '.env'));
// 用户级配置后加载并覆盖包内 .env：Program Files 只读时，运行期写入的路径重启后仍生效
loadDotEnv(USER_ENV_PATH, true);

/** 目录可写探测（不存在会尝试创建） */
export function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.qiyu-write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** 依赖目录：STUDIO_DEPS_DIR 优先；包内 deps 可写就用包内（便携/开发），只读安装落到用户目录 */
export function resolveDepsDir() {
  const custom = process.env.STUDIO_DEPS_DIR?.trim();
  if (custom) return custom;
  const bundled = path.join(PROJECT_ROOT, 'deps');
  if (isWritableDir(bundled)) return bundled;
  return path.join(USER_STATE_DIR, 'deps');
}

/** ComfyUI extra_model_paths 配置文件位置：包内 config 可写用包内，否则用用户目录 */
export function resolveExtraModelPathsFile() {
  const bundled = path.join(PROJECT_ROOT, 'config', 'extra_model_paths.yaml');
  if (fs.existsSync(bundled)) return bundled;
  const dir = path.dirname(bundled);
  return isWritableDir(dir) ? bundled : path.join(USER_STATE_DIR, 'extra_model_paths.yaml');
}

/** 写用户级 studio.env（按 key 覆盖写入）；返回是否成功 */
export function writeUserEnvValue(key, value) {
  try {
    fs.mkdirSync(USER_STATE_DIR, { recursive: true });
    let lines = [];
    try {
      lines = fs.readFileSync(USER_ENV_PATH, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    } catch {
      lines = [];
    }
    const out = [];
    let hit = false;
    for (const line of lines) {
      const t = line.trim();
      if (t && !t.startsWith('#') && t.includes('=') && t.slice(0, t.indexOf('=')).trim() === key) {
        out.push(`${key}=${value}`);
        hit = true;
        continue;
      }
      out.push(line);
    }
    if (!hit) {
      if (out.length && out[out.length - 1].trim() !== '') out.push('');
      out.push(`${key}=${value}`);
    }
    fs.writeFileSync(USER_ENV_PATH, `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

function resolveComfyDir() {
  if (process.env.COMFYUI_DIR?.trim()) return process.env.COMFYUI_DIR.trim();
  const bundled = path.join(PROJECT_ROOT, 'deps', 'ComfyUI');
  return fs.existsSync(path.join(bundled, 'main.py')) ? bundled : '';
}

function resolvePythonExe() {
  if (process.env.COMFYUI_PYTHON && fs.existsSync(process.env.COMFYUI_PYTHON)) {
    return process.env.COMFYUI_PYTHON;
  }
  const comfyDir = resolveComfyDir();
  if (comfyDir) {
    const candidates = [
      path.join(comfyDir, 'venv', 'Scripts', 'python.exe'),
      path.join(comfyDir, 'venv', 'bin', 'python'),
      path.join(comfyDir, '.venv', 'Scripts', 'python.exe'),
      path.join(comfyDir, '.venv', 'bin', 'python'),
      path.join(comfyDir, '..', 'python_embeded', 'python.exe'),
      path.join(comfyDir, '..', 'venv', 'Scripts', 'python.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  // 安装包自带解释器（deps/python）：预装依赖开箱即用，不必等用户填路径
  const bundled = path.join(
    PROJECT_ROOT,
    'deps',
    'python',
    process.platform === 'win32' ? 'python.exe' : path.join('bin', 'python3')
  );
  if (fs.existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function resolveModelsRoot() {
  if (process.env.COMFY_MODELS_ROOT && fs.existsSync(process.env.COMFY_MODELS_ROOT)) {
    return process.env.COMFY_MODELS_ROOT;
  }
  if (process.env.COMFYUI_DIR) {
    const nested = path.join(process.env.COMFYUI_DIR, 'models');
    if (fs.existsSync(nested)) return nested;
  }
  return process.env.COMFY_MODELS_ROOT || '';
}

function resolveBinary(envKey, fallbackCmd, depsRel = '') {
  const custom = process.env[envKey];
  if (custom && fs.existsSync(custom)) return custom;
  // 安装包预装的二进制（deps/ffmpeg 等），免除用户手工配置
  if (depsRel) {
    const bundled = path.join(PROJECT_ROOT, 'deps', depsRel);
    if (fs.existsSync(bundled)) return bundled;
  }
  return fallbackCmd;
}

const IS_WIN = process.platform === 'win32';

export const STUDIO_CONFIG = {
  projectRoot: PROJECT_ROOT,
  port: Number(process.env.PORT || 3090),
  comfyUrl: process.env.COMFYUI_URL || '',
  comfyDir: resolveComfyDir(),
  pythonExe: resolvePythonExe(),
  modelsRoot: resolveModelsRoot(),
  ffmpegPath: resolveBinary('FFMPEG_PATH', 'ffmpeg', IS_WIN ? 'ffmpeg\\ffmpeg.exe' : 'ffmpeg/ffmpeg'),
  ffprobePath: resolveBinary('FFPROBE_PATH', 'ffprobe', IS_WIN ? 'ffmpeg\\ffprobe.exe' : 'ffmpeg/ffprobe'),
  hfHome: process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'),
  torchHome: process.env.TORCH_HOME || path.join(os.homedir(), '.cache', 'torch'),
  localVlmDir: process.env.LOCAL_VLM_DIR || '',
  localVlmModel: process.env.LOCAL_VLM_MODEL || process.env.QIYU_LOCAL_VLM_MODEL || 'Qwen/Qwen2.5-VL-3B-Instruct',
};
