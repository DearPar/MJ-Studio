/**
 * 一键安装运行依赖：ffmpeg / Python / ComfyUI。
 *
 * 设计要点：
 * - 全部装进 `<PROJECT_ROOT>/deps`，不动系统环境、不需要管理员权限，安装包可整体搬迁。
 * - 下载、解压、pip 安装都跑成后台任务，前端轮询进度与日志（长任务不能挂在一次 HTTP 请求里）。
 * - 装完把路径写进根目录 .env（FFMPEG_PATH / FFPROBE_PATH / COMFYUI_DIR / COMFYUI_PYTHON），
 *   同时刷新内存里的 STUDIO_CONFIG，ffmpeg 立即生效，ComfyUI 只需点现有「启动」按钮。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PROJECT_ROOT, STUDIO_CONFIG } from './config.js';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';
const ARCH = process.arch; // x64 | arm64

export const DEPS_DIR = process.env.STUDIO_DEPS_DIR?.trim() || path.join(PROJECT_ROOT, 'deps');
const TMP_DIR = path.join(DEPS_DIR, '.tmp');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');

const COMBO = `${process.platform}-${ARCH}`; // win32-x64 | win32-arm64 | darwin-arm64

// ---------------------------------------------------------------- .env 写入
function writeEnvValue(key, value) {
  // 测试/CI 场景可禁止写 .env（STUDIO_DEP_NO_ENV=1），避免改到真实配置
  if (process.env.STUDIO_DEP_NO_ENV === '1') return;
  let lines = [];
  try {
    lines = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  } catch {
    lines = [];
  }
  const out = [];
  let hit = false;
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('#') && t.includes('=')) {
      const eq = t.indexOf('=');
      if (t.slice(0, eq).trim() === key) {
        out.push(`${key}=${value}`);
        hit = true;
        continue;
      }
    }
    out.push(line);
  }
  if (!hit) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(`${key}=${value}`);
  }
  try {
    fs.writeFileSync(ENV_PATH, `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`, 'utf8');
  } catch {
    // .env 只读时忽略：内存配置已生效，重启后仍可用系统 PATH
  }
}

// ---------------------------------------------------------------- 任务管理
const jobs = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function createJob(dep) {
  const id = `dep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const job = {
    id,
    dep,
    status: 'running',
    stage: '准备',
    percent: 0,
    message: '准备中…',
    log: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  jobs.set(id, job);
  // 顺手清扫过期任务
  for (const [k, v] of jobs) {
    if (v.finishedAt && Date.now() - new Date(v.finishedAt).getTime() > JOB_TTL_MS) jobs.delete(k);
  }
  return job;
}

function pushLog(job, line) {
  const text = String(line).replace(/\r/g, '').trimEnd();
  if (!text) return;
  job.log.push(text.length > 400 ? `${text.slice(0, 400)}…` : text);
  if (job.log.length > 300) job.log.splice(0, job.log.length - 300);
}

function setStage(job, stage, percent, message) {
  job.stage = stage;
  if (percent !== null && percent !== undefined) job.percent = Math.max(0, Math.min(100, percent));
  if (message) job.message = message;
}

export function getJob(id) {
  return jobs.get(id) || null;
}

export function listJobs() {
  return [...jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// ---------------------------------------------------------------- 下载 / 解压
async function download(url, dest, job, onProgress) {
  pushLog(job, `下载 ${url}`);
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`下载失败 HTTP ${res.status}：${url}`);
  const total = Number(res.headers.get('content-length') || 0);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  let received = 0;
  let lastTick = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    received += chunk.length;
    if (onProgress && total) {
      const pct = Math.round((received / total) * 100);
      const now = Date.now();
      if (now - lastTick > 400) {
        lastTick = now;
        onProgress(pct, `${(received / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`);
      }
    }
  });
  await pipeline(body, fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
  const mb = (fs.statSync(dest).size / 1048576).toFixed(1);
  pushLog(job, `完成 ${path.basename(dest)}（${mb} MB）`);
  return dest;
}

async function gunzipBinary(gzFile, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await pipeline(fs.createReadStream(gzFile), zlib.createGunzip(), fs.createWriteStream(outFile));
  if (!IS_WIN) fs.chmodSync(outFile, 0o755);
}

function run(cmd, args, { cwd, job, label, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let buf = '';
    const handle = (chunk, isErr) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        // stderr 全量保留：失败时才有可读原因（tar/pip 的报错都在 stderr）
        pushLog(job, isErr ? `! ${t}` : t);
        if (onLine) onLine(t);
      }
    };
    child.stdout.on('data', (d) => handle(d, false));
    child.stderr.on('data', (d) => handle(d, true));
    child.on('error', (err) => reject(new Error(`${label || cmd} 启动失败：${err.message}`)));
    child.on('close', (code) => {
      if (buf.trim()) pushLog(job, buf.trim());
      if (code === 0) resolve(true);
      else reject(new Error(`${label || cmd} 退出码 ${code}`));
    });
  });
}

/**
 * 纯 Node 解压 zip：不依赖系统 tar/bsdtar（Git Bash 的 GNU tar 读不了 zip）。
 * 仅支持存储(0)与 deflate(8)，覆盖 ComfyUI / ffmpeg 官方包；不支持 ZIP64（包都远小于 4GB）。
 */
export function unzipTo(zipFile, destDir, { strip = 0 } = {}) {
  const buf = fs.readFileSync(zipFile);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`不是有效的 zip：${path.basename(zipFile)}`);
  const total = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  let written = 0;
  for (let n = 0; n < total; n += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const rawName = buf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + commentLen;

    const parts = rawName.split('/').filter(Boolean);
    if (parts.length <= strip) continue;
    const rel = parts.slice(strip).join('/');
    const target = path.join(destDir, rel);
    if (rawName.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`不支持的 zip 压缩方式 ${method}：${rel}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    written += 1;
  }
  return written;
}

async function extractTarGz(tarFile, destDir, job) {
  fs.mkdirSync(destDir, { recursive: true });
  // GNU tar（Git Bash 自带）会把 `C:/x` 里的冒号当成远程主机名
  // （报错 "Cannot connect to C: resolve failed"），所以统一用相对路径调用。
  const cwd = path.dirname(tarFile);
  const rel = path.relative(cwd, destDir).replace(/\\/g, '/') || '.';
  const args = rel.includes(':')
    ? ['--force-local', '-xzf', tarFile, '-C', destDir]
    : ['-xzf', path.basename(tarFile), '-C', rel];
  await run('tar', args, { job, cwd, label: 'tar(解压 tar.gz)' });
}

function tryRemoveDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 清理失败无妨，留在 deps/.tmp 下次覆盖
  }
}

// ---------------------------------------------------------------- 探测
async function versionOf(bin, args = ['-version']) {
  try {
    const { stdout } = await execFileAsync(bin, args, { timeout: 8000, windowsHide: true });
    const line = String(stdout).split(/\r?\n/)[0].trim();
    return line || 'ok';
  } catch {
    return null;
  }
}

/** 判断某路径是否位于 deps/ 内（Windows 大小写不敏感，正反斜杠需统一） */
function inDeps(p) {
  if (!p) return false;
  const norm = (x) => path.resolve(x).replace(/\\/g, '/').toLowerCase();
  return norm(p).startsWith(norm(DEPS_DIR));
}

function firstExisting(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function ffmpegBinName() {
  return IS_WIN ? 'ffmpeg.exe' : 'ffmpeg';
}
function ffprobeBinName() {
  return IS_WIN ? 'ffprobe.exe' : 'ffprobe';
}

function pythonCandidates() {
  const local = path.join(DEPS_DIR, 'python');
  return IS_WIN
    ? [STUDIO_CONFIG.pythonExe, path.join(local, 'python.exe'), 'python']
    : [STUDIO_CONFIG.pythonExe, path.join(local, 'bin', 'python3'), 'python3'];
}

/** 探测外部 ComfyUI 是否在线（1.5s 超时，失败即视为没有） */
async function probeComfyUrl() {
  const base = (STUDIO_CONFIG.comfyUrl || '').replace(/\/+$/, '');
  if (!base) return null;
  try {
    const res = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(1500) });
    return res.ok ? base : null;
  } catch {
    return null;
  }
}

export async function detectDependency(id) {
  if (id === 'ffmpeg') {
    const localDir = path.join(DEPS_DIR, 'ffmpeg');
    const ff = firstExisting([STUDIO_CONFIG.ffmpegPath, path.join(localDir, ffmpegBinName())]);
    const fp = firstExisting([STUDIO_CONFIG.ffprobePath, path.join(localDir, ffprobeBinName())]);
    const version = ff ? await versionOf(ff) : null;
    return {
      id,
      name: 'FFmpeg',
      ready: Boolean(ff && fp && version),
      version: version ? version.replace(/^ffmpeg version\s*/i, '').split(' ')[0] : null,
      path: ff || null,
      bundled: inDeps(ff),
      detail: ff && fp ? `${path.basename(path.dirname(ff))}/` : '未找到 ffmpeg / ffprobe',
    };
  }

  if (id === 'python') {
    const bin = firstExisting(pythonCandidates());
    const version = bin ? await versionOf(bin, ['--version']) : null;
    return {
      id,
      name: 'Python',
      ready: Boolean(version),
      version: version ? version.replace(/^Python\s*/i, '') : null,
      path: bin || null,
      bundled: inDeps(bin),
      detail: bin ? path.basename(path.dirname(bin)) : '未找到 Python 解释器',
    };
  }

  if (id === 'comfyui') {
    const dir = STUDIO_CONFIG.comfyDir && fs.existsSync(path.join(STUDIO_CONFIG.comfyDir, 'main.py'))
      ? STUDIO_CONFIG.comfyDir
      : fs.existsSync(path.join(DEPS_DIR, 'ComfyUI', 'main.py'))
        ? path.join(DEPS_DIR, 'ComfyUI')
        : null;
    const external = dir ? null : await probeComfyUrl();
    return {
      id,
      name: 'ComfyUI',
      ready: Boolean(dir),
      external: Boolean(external),
      version: dir ? (fs.existsSync(path.join(dir, 'comfy', 'frontend')) ? '已就绪' : '已下载') : external ? '外部实例' : null,
      path: dir,
      bundled: inDeps(dir),
      detail: dir
        ? '源码就绪，可从「生成引擎与工作流」启动'
        : external
          ? `已在 ${external} 检测到运行中的实例（WSL 或手动安装），无需再装`
          : '未找到 ComfyUI 目录',
    };
  }

  throw new Error(`未知依赖：${id}`);
}

export async function detectAll() {
  const ffmpeg = await detectDependency('ffmpeg');
  const python = await detectDependency('python');
  const comfyui = await detectDependency('comfyui');
  return {
    platform: COMBO,
    depsDir: DEPS_DIR,
    deps: [ffmpeg, python, comfyui],
    comfyUrl: STUDIO_CONFIG.comfyUrl || 'http://127.0.0.1:8188',
  };
}

// ---------------------------------------------------------------- 安装实现
const FFMPEG_SOURCES = {
  'win32-x64': {
    kind: 'gzip',
    items: [
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz', out: 'ffmpeg.exe' },
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffprobe-win32-x64.gz', out: 'ffprobe.exe' },
    ],
  },
  'win32-arm64': {
    kind: 'zip',
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip',
    bins: ['ffmpeg.exe', 'ffprobe.exe'],
  },
  'darwin-arm64': {
    kind: 'gzip',
    items: [
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-darwin-arm64.gz', out: 'ffmpeg' },
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffprobe-darwin-arm64.gz', out: 'ffprobe' },
    ],
  },
  'darwin-x64': {
    kind: 'gzip',
    items: [
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-darwin-x64.gz', out: 'ffmpeg' },
      { url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffprobe-darwin-x64.gz', out: 'ffprobe' },
    ],
  },
};

async function installFfmpeg(job) {
  const src = FFMPEG_SOURCES[COMBO];
  if (!src) throw new Error(`暂不支持当前平台（${COMBO}）自动安装 ffmpeg，请手动设置 FFMPEG_PATH`);
  const outDir = path.join(DEPS_DIR, 'ffmpeg');
  const tmpDir = path.join(TMP_DIR, `ffmpeg-${Date.now()}`);
  fs.mkdirSync(outDir, { recursive: true });

  if (src.kind === 'gzip') {
    for (let i = 0; i < src.items.length; i += 1) {
      const item = src.items[i];
      const base = 5 + Math.round((i / src.items.length) * 55);
      setStage(job, '下载', base, `下载 ${item.out}…`);
      const gz = path.join(tmpDir, path.basename(item.url));
      await download(item.url, gz, job, (pct, size) => {
        setStage(job, '下载', base + Math.round((pct / 100) * (55 / src.items.length)), `下载 ${item.out} · ${size}`);
      });
      setStage(job, '解压', 62 + i * 6, `解压 ${item.out}…`);
      await gunzipBinary(gz, path.join(outDir, item.out));
      tryRemoveDir(tmpDir);
    }
  } else {
    setStage(job, '下载', 5, '下载 ffmpeg 压缩包（约 90MB）…');
    const zip = path.join(tmpDir, 'ffmpeg.zip');
    await download(src.url, zip, job, (pct, size) => setStage(job, '下载', 5 + Math.round(pct * 0.6), `下载 ffmpeg · ${size}`));
    setStage(job, '解压', 70, '解压 ffmpeg…');
    const inner = path.join(tmpDir, 'x');
    unzipTo(zip, inner, { strip: 1 });
    const binDir = path.join(inner, 'bin');
    for (const name of src.bins) {
      const from = path.join(binDir, name);
      if (!fs.existsSync(from)) throw new Error(`压缩包内缺少 ${name}`);
      fs.copyFileSync(from, path.join(outDir, name));
    }
    tryRemoveDir(tmpDir);
  }

  const ff = path.join(outDir, ffmpegBinName());
  const fp = path.join(outDir, ffprobeBinName());
  const version = await versionOf(ff);
  if (!version) throw new Error('ffmpeg 安装后无法执行，请检查平台是否匹配');
  writeEnvValue('FFMPEG_PATH', ff.replace(/\\/g, '/'));
  writeEnvValue('FFPROBE_PATH', fp.replace(/\\/g, '/'));
  STUDIO_CONFIG.ffmpegPath = ff;
  STUDIO_CONFIG.ffprobePath = fp;
  setStage(job, '完成', 100, `ffmpeg 就绪（${version.replace(/^ffmpeg version\s*/i, '').split(' ')[0]}）`);
  return { path: ff, version };
}

const PYTHON_TRIPLE = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
};

async function pickPythonAsset() {
  const triple = PYTHON_TRIPLE[COMBO];
  if (!triple) throw new Error(`暂不支持当前平台（${COMBO}）自动安装 Python`);
  const res = await fetch('https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest', {
    headers: { 'user-agent': 'qiyu-studio' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`查询 Python 版本失败 HTTP ${res.status}`);
  const data = await res.json();
  const re = new RegExp(`^cpython-(3\\.\\d+\\.\\d+)\\+\\d+-${triple}-install_only\\.tar\\.gz$`);
  const hits = [];
  for (const asset of data.assets || []) {
    const m = re.exec(asset.name);
    if (m) hits.push({ version: m[1], asset });
  }
  if (!hits.length) throw new Error(`未找到 ${triple} 的 Python 预编译包（版本清单可能已更新）`);
  // ComfyUI 官方支持 3.10~3.13，优先 3.12（wheel 最全），否则取最高版本
  hits.sort((a, b) => {
    const pa = a.version.split('.').map(Number);
    const pb = b.version.split('.').map(Number);
    const pref = (v) => (v[0] === 3 && v[1] === 12 ? 1 : 0);
    const d = pref(pb) - pref(pa);
    if (d !== 0) return d;
    for (let i = 0; i < 3; i += 1) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
    }
    return 0;
  });
  const pick = hits[0];
  return {
    url: pick.asset.browser_download_url,
    version: pick.version,
    name: pick.asset.name,
    sizeMB: pick.asset.size / 1048576,
  };
}

async function installPython(job) {
  const asset = await pickPythonAsset();
  pushLog(job, `选用 Python ${asset.version}（${asset.sizeMB.toFixed(0)} MB）`);
  setStage(job, '下载', 5, `下载 Python ${asset.version}…`);
  const tmp = path.join(TMP_DIR, `python-${Date.now()}`);
  const tarFile = path.join(tmp, asset.name);
  await download(asset.url, tarFile, job, (pct, size) => setStage(job, '下载', 5 + Math.round(pct * 0.6), `下载 Python · ${size}`));

  setStage(job, '解压', 70, '解压 Python…');
  const target = path.join(DEPS_DIR, 'python');
  await extractTarGz(tarFile, DEPS_DIR, job);
  tryRemoveDir(tmp);

  const bin = IS_WIN ? path.join(target, 'python.exe') : path.join(target, 'bin', 'python3');
  if (!fs.existsSync(bin)) throw new Error('解压后未找到 Python 可执行文件');
  if (!IS_WIN) fs.chmodSync(bin, 0o755);
  const version = await versionOf(bin, ['--version']);
  if (!version) throw new Error('Python 安装后无法执行，请检查平台是否匹配');

  writeEnvValue('COMFYUI_PYTHON', bin.replace(/\\/g, '/'));
  STUDIO_CONFIG.pythonExe = bin;
  setStage(job, '完成', 100, `Python ${version.replace(/^Python\s*/i, '')} 就绪`);
  return { path: bin, version };
}

async function ensurePip(pyBin, job) {
  try {
    await execFileAsync(pyBin, ['-m', 'pip', '--version'], { timeout: 20000, windowsHide: true });
    pushLog(job, 'pip 已就绪');
  } catch {
    setStage(job, '准备 pip', 45, '通过 ensurepip 安装 pip…');
    await run(pyBin, ['-m', 'ensurepip', '--upgrade'], { job, label: 'ensurepip' });
  }
}

async function installComfyui(job, opts = {}) {
  // ComfyUI 依赖 Python，没有就先装内置 Python
  const py = firstExisting(pythonCandidates());
  let pyBin = py;
  if (!pyBin || !(await versionOf(pyBin, ['--version']))) {
    pushLog(job, '未检测到 Python，先安装内置 Python…');
    pyBin = (await installPython(job)).path;
  }

  const target = path.join(DEPS_DIR, 'ComfyUI');
  const tmp = path.join(TMP_DIR, `comfy-${Date.now()}`);
  setStage(job, '下载', 8, '下载 ComfyUI 源码（约 20MB）…');
  const zip = path.join(tmp, 'comfy.zip');
  await download('https://codeload.github.com/comfyanonymous/ComfyUI/zip/refs/heads/master', zip, job, (pct, size) =>
    setStage(job, '下载', 8 + Math.round(pct * 0.42), `下载 ComfyUI · ${size}`)
  );

  setStage(job, '解压', 52, '解压源码…');
  fs.mkdirSync(target, { recursive: true });
  const files = unzipTo(zip, target, { strip: 1 });
  pushLog(job, `已解压 ${files} 个文件`);
  tryRemoveDir(tmp);
  if (!fs.existsSync(path.join(target, 'main.py'))) throw new Error('解压后未找到 main.py');

  await ensurePip(pyBin, job);

  setStage(job, '安装依赖', 58, 'pip 安装 requirements.txt（含 PyTorch，时间较长）…');
  const args = ['-m', 'pip', 'install', '-r', path.join(target, 'requirements.txt'), '--disable-pip-version-check', '--no-input'];
  // 默认走清华 PyPI 镜像（境外 PyPI / PyTorch 轮子在国内容易超时），可用 STUDIO_PIP_INDEX 覆盖
  const pipIndex = process.env.STUDIO_PIP_INDEX || 'https://pypi.tuna.tsinghua.edu.cn/simple';
  args.push('-i', pipIndex);
  pushLog(job, `pip index: ${pipIndex}`);
  if (opts.torchCuda) {
    args.push('--extra-index-url', 'https://download.pytorch.org/whl/cu124');
    pushLog(job, '已附加 CUDA 12.4 wheel 源');
  }
  let pct = 58;
  await run(pyBin, args, {
    cwd: target,
    job,
    label: 'pip install',
    onLine: (line) => {
      // pip 的行很多，做一次温和的进度推进
      if (/^(Collecting|Installing|Downloading|Building)/i.test(line)) {
        pct = Math.min(96, pct + 0.6);
        setStage(job, '安装依赖', pct, line.slice(0, 120));
      }
    },
  });

  // extra_model_paths 指向内部目录，避免 ComfyUI 往用户盘里写
  const extraCfg = path.join(PROJECT_ROOT, 'config', 'extra_model_paths.yaml');
  if (!fs.existsSync(extraCfg)) {
    fs.mkdirSync(path.dirname(extraCfg), { recursive: true });
    fs.writeFileSync(
      extraCfg,
      `qiyu_studio:\n  base_path: ${path.join(DEPS_DIR, 'ComfyUI')}\n  checkpoints: models/checkpoints\n  loras: models/loras\n  vae: models/vae\n  upscale_models: models/upscale_models\n  controlnet: models/controlnet\n`,
      'utf8'
    );
    pushLog(job, '已生成 config/extra_model_paths.yaml');
  }

  writeEnvValue('COMFYUI_DIR', target.replace(/\\/g, '/'));
  writeEnvValue('COMFYUI_PYTHON', pyBin.replace(/\\/g, '/'));
  STUDIO_CONFIG.comfyDir = target;
  STUDIO_CONFIG.pythonExe = pyBin;
  setStage(job, '完成', 100, 'ComfyUI 已就绪，可在「生成引擎与工作流」启动');
  return { path: target, python: pyBin };
}

const INSTALLERS = { ffmpeg: installFfmpeg, python: installPython, comfyui: installComfyui };

export function startInstall(dep, opts = {}) {
  const installer = INSTALLERS[dep];
  if (!installer) throw new Error(`未知依赖：${dep}`);
  fs.mkdirSync(DEPS_DIR, { recursive: true });
  const job = createJob(dep);
  // 异步跑，HTTP 立即返回 jobId
  Promise.resolve()
    .then(() => installer(job, opts))
    .then((result) => {
      job.status = 'done';
      job.finishedAt = new Date().toISOString();
      job.result = result;
      if ((job.percent ?? 0) < 100) setStage(job, '完成', 100, job.message);
    })
    .catch((err) => {
      job.status = 'error';
      job.finishedAt = new Date().toISOString();
      job.error = err?.message || String(err);
      pushLog(job, `[失败] ${job.error}`);
      setStage(job, '失败', job.percent, job.error);
    });
  return job;
}
