import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { totalmem as osTotalmem } from 'node:os';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { WebSocketServer } from 'ws';
import { v4 as uuidv4 } from 'uuid';

import { STUDIO_CONFIG, PROJECT_ROOT, USER_ENV_PATH, writeUserEnvValue } from './config.js';
import { getHardwareTelemetry, scanDuplicateModels, removeVerifiedDuplicates } from './hardware.js';
import { ComfyBridge } from './comfyBridge.js';
import { AssetStore } from './assetStore.js';
import { CustomWorkflowStore, analyzeComfyApiWorkflow, convertUiWorkflowToApi, isUiWorkflowGraph } from './customWorkflowStore.js';
import { inspectWorkflowDeps, installComfyPlugins, downloadModelFile } from './workflowDepsService.js';
import { SkillManager } from './skillManager.js';
import { extractDocxText, docxToSkillMarkdown } from './docxText.js';
import { QueueManager } from './queueManager.js';
import { localVlm } from './localVlmService.js';
import { buildVideoApiPrompt, buildImageApiPrompt, estimateVramGB, alignMiniMaxFrames, resolveDimensions } from './workflowBuilder.js';
import {
  extractAudio32kHz,
  extractLastFrame,
  trimAudioFile,
  trimVideoClip,
  cropVideoAspect,
  extractKeyframesStrip,
  computeWaveformPeaks,
  exportTimelineVideo,
  probeMedia,
} from './ffmpegService.js';
import {
  breakdownScript,
  enhancePrompt,
  translatePrompt,
  reversePromptFromImage,
  runCreationAgent,
  callConfiguredLLM,
  testLlmConnection,
} from './scriptEngine.js';
import { getStatus as getLocalEngineStatus, startEngine, stopEngine } from './localEngine.js';
import { getCatalog as getModelCatalog, downloadModel, activateModel, removeModel } from './modelHub.js';
import { listGenModels, downloadGenModel } from './genModelHub.js';
import { detectAll, startInstall, getJob as getDepJob } from './depInstaller.js';
import { writeScriptLlm, buildStoryboard } from './storyboardEngine.js';
import { listAgentRoles } from './agents.js';
import { synthesizeVoiceover, synthesizeBatchVoiceover, synthesizeTimedVoiceover, TTS_VOICES, detectTtsEngine } from './ttsService.js';
import { chatComplete } from './llmClient.js';
import {
  buildProductionPlanMessages,
  normalizeProductionPlan,
  fallbackProductionPlan,
  buildAssetAnchorMessages,
  normalizeAnchors,
  composeAnchorPrompt,
  extractJsonObject,
} from './dramaRules.js';
import { synthesizeBgm } from './musicSynth.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_EXE = STUDIO_CONFIG.pythonExe;

const DATA_DIR = process.env.STUDIO_DATA_DIR?.trim() || path.join(PROJECT_ROOT, 'server', 'data');
const SKILLS_DIR = path.join(PROJECT_ROOT, 'skills');
const WORKFLOWS_DIR = path.join(PROJECT_ROOT, 'workflows');
const WEB_DIST_DIR = path.join(PROJECT_ROOT, 'web', 'dist');

const PORT = STUDIO_CONFIG.port;

process.on('unhandledRejection', (err) => {
  console.error('[Studio Server] Unhandled promise rejection (caught safely):', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[Studio Server] Uncaught exception (caught safely):', err?.message || err);
});

const app = express();
// Only the local Studio UI may access the loopback API from a browser.
const allowedOrigins = new Set([
  ...[PORT, 5173, 4173].flatMap((port) => [
    `http://127.0.0.1:${port}`, `http://localhost:${port}`,
  ]),
]);
function isAllowedOrigin(origin) {
  return !origin || allowedOrigins.has(origin);
}
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || !isAllowedOrigin(req.headers.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
    return res.status(403).json({ error: '禁止跨站访问' });
  }
  next();
});
app.use(cors({ origin: (origin, callback) => callback(null, isAllowedOrigin(origin)) }));
app.use(express.json({ limit: '50mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({
  server, path: '/ws',
  verifyClient: ({ req }) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || '').toLowerCase())
    && isAllowedOrigin(req.headers.origin),
});

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

const assetStore = new AssetStore(DATA_DIR);
const customWorkflowStore = new CustomWorkflowStore(DATA_DIR);
const skillManager = new SkillManager(SKILLS_DIR);
const comfyBridge = new ComfyBridge({ projectRoot: PROJECT_ROOT, mediaDir: assetStore.mediaDir, dataDir: DATA_DIR, broadcast });
const queueManager = new QueueManager({ comfyBridge, assetStore, skillManager, customWorkflowStore, broadcast });

const skillUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const LORA_MODELS_DIR =
  STUDIO_CONFIG.modelsRoot && fs.existsSync(path.join(STUDIO_CONFIG.modelsRoot, 'loras'))
    ? path.join(STUDIO_CONFIG.modelsRoot, 'loras')
    : path.join(DATA_DIR, 'loras');
fs.mkdirSync(LORA_MODELS_DIR, { recursive: true });

const loraUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LORA_MODELS_DIR),
    filename: (_req, file, cb) => {
      const rawName = Buffer.from(file.originalname || 'custom_lora.safetensors', 'latin1').toString('utf8');
      const safe = path.basename(rawName).replace(/[<>:"/\\|?*]/g, '_');
      cb(null, safe.toLowerCase().endsWith('.safetensors') ? safe : `${safe}.safetensors`);
    },
  }),
  limits: { fileSize: 6 * 1024 * 1024 * 1024 },
});

const MODELS_BASE_DIR =
  STUDIO_CONFIG.modelsRoot && fs.existsSync(STUDIO_CONFIG.modelsRoot)
    ? STUDIO_CONFIG.modelsRoot
    : STUDIO_CONFIG.comfyDir
      ? path.join(STUDIO_CONFIG.comfyDir, 'models')
      : path.join(DATA_DIR, 'models');

const workflowModelUpload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const safeSub = String(req.query.targetDir || 'diffusion_models').replace(/[^a-zA-Z0-9_-]/g, '') || 'diffusion_models';
      const destDir = path.join(MODELS_BASE_DIR, safeSub);
      fs.mkdirSync(destDir, { recursive: true });
      cb(null, destDir);
    },
    filename: (req, file, cb) => {
      const requested = req.query.filename ? String(req.query.filename) : '';
      const fallback = Buffer.from(file.originalname || 'model.safetensors', 'latin1').toString('utf8');
      const safe = path.basename(requested || fallback).replace(/[<>:"/\\|?*]/g, '_');
      cb(null, safe);
    },
  }),
  limits: { fileSize: 32 * 1024 * 1024 * 1024 },
});

// Static serving for media & exports
app.use('/media', express.static(assetStore.mediaDir));
app.use('/exports', express.static(assetStore.exportsDir));

// busboy 默认按 latin1 解析 multipart 的 filename，中文名会变成 mojibake（如 视频.mp4 -> è§é¢.mp4）
const decodeUploadName = (name = '') => {
  const raw = String(name || '');
  if (!raw || !/[\u0080-\u00ff]/.test(raw) || /[\u4e00-\u9fa5]/.test(raw)) return raw;
  try {
    const repaired = Buffer.from(raw, 'latin1').toString('utf8');
    if (repaired && !repaired.includes('\uFFFD') && repaired !== raw) return repaired;
  } catch {
    /* 保持原样 */
  }
  return raw;
};

// Multer storage for uploads
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, assetStore.mediaDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.bin';
      cb(null, `upload_${uuidv4().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
});

// ---- Hardware & ComfyUI Status ----
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'LibTV H3 Studio Server', timestamp: new Date().toISOString() });
});

app.get('/api/hardware', async (_req, res) => {
  try {
    const hw = await getHardwareTelemetry();
    res.json({ ...hw, localVlm: localVlm.getStatus() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- 提示词生成：以导入的 Skill 模板（默认「漫剧提示词体系」）为骨架，用 LLM 生成可直接出片的提示词 ----
app.post('/api/prompt/generate', async (req, res) => {
  try {
    const { topic = '', style = '', shotType = 'video', extra = '', skillId = '' } = req.body || {};
    if (!String(topic).trim()) return res.status(400).json({ error: '缺少 topic（题材/内容）' });

    const skills = skillManager.listSkills();
    let kb = null;
    if (skillId && skillId !== 'none') {
      kb = skills.find((s) => s.id === skillId || s.filename === skillId) || null;
      if (!kb) return res.status(404).json({ error: '指定的提示词模板不存在，请刷新模板列表后重试' });
    } else if (skillId !== 'none') {
      kb = skills.find((s) => String(s.filename || '').includes('漫剧提示词体系'))
        || skills.find((s) => /漫剧|分镜|提示词/.test(`${s.name || ''} ${s.description || ''}`))
        || null;
    }
    if (!kb && skillId !== 'none') {
      return res.status(503).json({
        error: '未找到提示词模板。请先在提示词工坊导入 .md 模板，或选择「不使用模板」直接生成。',
      });
    }

    const kbText = String(kb?.raw || '').slice(0, 12000);
    const kindLabel = /image|图/i.test(String(shotType)) ? '静态图片（文生图 / 图生图）' : '视频镜头';
    const systemLines = [
      '你是资深 AI 影像提示词工程师，输出必须能直接粘贴进视频/图片生成模型。',
      '只输出最终提示词本身：不要解释、不要分点、不要加任何前后缀说明。',
      '正向提示词与负面提示词之间用 | 分隔。',
      '',
    ];
    if (kb) systemLines.push('=== 提示词体系 ===', kbText);
    else systemLines.push('本次未指定模板，请按通用影视级提示词公式输出。');
    const system = systemLines.join('\n');

    const user = [
      `题材/内容：${topic}`,
      style ? `目标风格：${style}` : '',
      `出片类型：${kindLabel}`,
      extra ? `额外要求：${extra}` : '',
      '',
      '请按「完整公式」输出一条精准提示词：',
      '核心主体(带权重) + 细节特征 + 动作 + 场景 + 镜头语言 + 光影 + 风格 + 画质 | 负面提示词',
    ].filter(Boolean).join('\n');

    const out = await callConfiguredLLM(assetStore.getLlmConfig(), system, user);
    if (!out?.text) {
      return res.status(503).json({
        error: '未配置可用的大模型，或调用失败。请在设置中启用 OpenAI / Anthropic 兼容 API 后重试。',
      });
    }
    res.json({
      prompt: out.text,
      provider: out.provider,
      protocol: out.protocol || null,
      usedSkill: kb?.filename || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- 本机检验：按显存给模型与工作流推荐（首次安装/设置页使用）----
app.get('/api/recommend', async (_req, res) => {
  try {
    const hw = await getHardwareTelemetry();
    const vramGB = Number(hw?.gpu?.vramTotalMB || 0) / 1024;
    const ramGB = osTotalmem() / 1073741824;

    // 分档：依据实测（16GB 需 offload 防护；32GB 可跑 14B fp8；64GB+ 可全程常驻）
    let tier = 'entry';
    let label = '入门';
    let maxSide = '480P';
    if (vramGB >= 64) { tier = 'flagship'; label = '旗舰'; maxSide = '768P 原生'; }
    else if (vramGB >= 32) { tier = 'high'; label = '高显存'; maxSide = '768P'; }
    else if (vramGB >= 16) { tier = 'standard'; label = '标准'; maxSide = '544P'; }

    const models = [];
    const workflows = [];
    const notes = [];

    // MiniMax H3：fp8 主模型约 19.5GB，文本编码器 14.6GB
    if (vramGB >= 16) {
      models.push({ family: 'MiniMax H3', variant: 'fl2va_pruned_int8', sizeGB: 19.53, for: '文生视频 / 图生视频 / 首尾帧', fit: vramGB >= 32 ? '全程常驻' : '需分层加载', genIds: ['minimax-h3-core'] });
      models.push({ family: 'MiniMax H3', variant: 'ref2va_pruned_int8', sizeGB: 19.53, for: '多图角色参考', fit: vramGB >= 32 ? '常驻' : '与主模型互斥', genIds: ['minimax-h3-ref2va'] });
      models.push({ family: 'MiniMax H3', variant: 'qwen3vl_32b 文本编码器', sizeGB: 14.61, for: '提示词编码', fit: '通用', genIds: ['minimax-h3-core'] });
      workflows.push({ id: '01', name: 'T2V 文生视频', need: 'fl2va', level: vramGB >= 16 ? 'ok' : 'slow', genIds: ['minimax-h3-core'] });
      workflows.push({ id: '02', name: 'I2V 图生视频', need: 'fl2va', level: 'ok', genIds: ['minimax-h3-core'] });
      workflows.push({ id: '04', name: 'Ref2VA 多图参考', need: 'ref2va', level: vramGB >= 32 ? 'ok' : 'slow', genIds: ['minimax-h3-ref2va'] });
    } else {
      notes.push('显存低于 16GB：建议接云端 ComfyUI（左侧「云端算力」），本地仅跑画布。');
    }

    // 万相 Wan2.2：5B 约 9.3GB，14B fp8 双模型各约 14GB
    if (vramGB >= 24) {
      models.push({ family: 'Wan2.2', variant: 'ti2v_5B_fp16', sizeGB: 9.32, for: '文生/图生视频 一体', fit: '常驻 · 画布已内置', genIds: ['wan22-5b'] });
      workflows.push({ id: 'W1', name: '万相 5B 文生/图生', need: 'wan2.2_ti2v_5B', level: 'ok', genIds: ['wan22-5b'] });
    } else if (vramGB >= 12) {
      models.push({ family: 'Wan2.2', variant: 'ti2v_5B_fp16', sizeGB: 9.32, for: '文生/图生视频 一体', fit: '需 offload · 画布已内置', genIds: ['wan22-5b'] });
    }
    // 万相 14B：high+low 双 fp8 模型（约 28.5GB）+ 2×lightx2v LoRA，显存门槛 40G+
    // 已内置画布：wan22-14b-fast（4步）/ wan22-14b-quality（20步），支持文生 / 图生 / 首尾帧
    const wan14CanRun = vramGB >= 40;
    models.push({
      family: 'Wan2.2',
      variant: '14B fp8 (high+low)',
      sizeGB: 28.5,
      for: '高质量 14B 出片 / 首尾帧接续',
      fit: wan14CanRun
        ? '显存充足 · 画布已内置（4步快速 / 20步原版）'
        : `显存不足，不推荐（需 40G+，当前 ${Math.round(vramGB)}G）`,
      notRecommended: !wan14CanRun,
      genIds: ['wan22-14b'],
    });
    workflows.push({
      id: 'W2',
      name: '万相 14B 文生/图生/首尾帧',
      need: 'wan2.2_{t2v,i2v}_{high,low}_noise_14B + lightx2v LoRA ×2',
      level: wan14CanRun ? 'ok' : 'skip',
      genIds: ['wan22-14b'],
    });
    notes.push(
      wan14CanRun
        ? '万相 14B 已内置画布（预设：万相 Wan2.2 · 14B 4步快速 / 20步原版），文生、图生、首尾帧接续均可用。'
        : `万相 14B 需 40G+ 显存，本机 ${Math.round(vramGB)}G 已标注不推荐；画布请用 5B 档，或接云端 ComfyUI。`
    );

    if (ramGB && ramGB < 32) notes.push(`系统内存 ${ramGB.toFixed(0)}GB 偏小，加载大模型时建议关闭其他应用。`);

    // 探测 ComfyUI 在线状态与已安装模型，把「推荐」落到「实际可用」
    let comfyOnline = false;
    let installed = [];       // 全部已装资产（主模型 / 文本编码器 / VAE）
    let installedUnets = [];  // 仅扩散主模型，用于「已装扩散权重」计数
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const comfyBase = (comfyBridge.baseUrl || process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
      const r = await fetch(`${comfyBase}/object_info`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) {
        comfyOnline = true;
        const oi = await r.json();
        const loaderFields = {
          UNETLoader: 'unet_name',
          CheckpointLoaderSimple: 'ckpt_name',
          CLIPLoader: 'clip_name',
          VAELoader: 'vae_name',
        };
        for (const [node, field] of Object.entries(loaderFields)) {
          const opts = oi?.[node]?.input?.required?.[field]?.[0];
          if (!Array.isArray(opts)) continue;
          installed = installed.concat(opts);
          if (node === 'UNETLoader' || node === 'CheckpointLoaderSimple') installedUnets = installedUnets.concat(opts);
        }
      }
    } catch { }

    const markInstalled = (v) => installed.some((f) => String(f).toLowerCase().includes(String(v).toLowerCase()));
    // 以生成模型中心（文件系统实检）为主：ComfyUI 未启动时也能正确显示「已装」并支持一键下载
    let genItems = [];
    try {
      genItems = listGenModels().items || [];
    } catch {
      genItems = [];
    }
    const genInstalled = (genIds) => {
      if (!Array.isArray(genIds) || genIds.length === 0) return false;
      return genIds.every((id) => !!genItems.find((g) => g.id === id)?.installed);
    };
    for (const m of models) {
      m.installed = genInstalled(m.genIds) || markInstalled(m.variant.split(' ')[0]);
    }
    for (const w of workflows) {
      const depsReady = Array.isArray(w.genIds) && w.genIds.length > 0 ? genInstalled(w.genIds) : comfyOnline && installed.length > 0;
      w.ready = w.level === 'ok' && depsReady;
    }

    if (!comfyOnline) notes.push('ComfyUI 当前未连接，实际可用性以连接后为准。');
    else if (installed.length === 0) notes.push('已连上 ComfyUI，但未检测到扩散模型权重。');

    notes.push('推荐仅依据本机显存/内存估算，实际以首次运行结果为准。');

    res.json({
      vramGB: Number(vramGB.toFixed(1)),
      ramGB: Number(ramGB.toFixed(1)),
      comfyOnline,
      installedCount: installedUnets.length,
      tier,
      label,
      maxSide,
      models,
      workflows,
      notes,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/vlm/status', (_req, res) => {
  res.json(localVlm.getStatus());
});

app.post('/api/vlm/unload', async (_req, res) => {
  res.json(await localVlm.unload());
});

app.get('/api/models/duplicates', (_req, res) => {
  try {
    res.json(scanDuplicateModels());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/models/duplicates/clean', (req, res) => {
  try {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    res.json(removeVerifiedDuplicates(files));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/queue/resume', (_req, res) => {
  res.json(queueManager.resumeRecovered());
});

app.post('/api/queue/clear-finished', (_req, res) => {
  res.json(queueManager.clearFinished());
});

app.get('/api/comfy/status', async (req, res) => {
  const preferred = req.query.url ? String(req.query.url) : undefined;
  const status = await comfyBridge.probe(preferred);
  res.json(status);
});

app.get('/api/comfy/endpoints', (_req, res) => {
  res.json(comfyBridge.getEndpointState());
});

app.post('/api/comfy/endpoints/test', async (req, res) => {
  try {
    const result = await comfyBridge.testProfile(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/comfy/endpoints/profile', async (req, res) => {
  try {
    const body = req.body || {};
    const saved = comfyBridge.saveProfile(body);
    if (body.activate) {
      const state = await comfyBridge.activateProfile(saved.id);
      return res.json({ ok: true, profile: saved, state });
    }
    res.json({ ok: true, profile: saved, state: comfyBridge.getEndpointState() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/comfy/endpoints/activate', async (req, res) => {
  try {
    const id = req.body?.id ? String(req.body.id) : 'local-default';
    const state = await comfyBridge.activateProfile(id);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/comfy/endpoints/profile/:id', async (req, res) => {
  try {
    const state = await comfyBridge.deleteProfile(req.params.id);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/loras/upload', loraUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择 .safetensors LoRA 权重文件' });
    const status = await comfyBridge.probe();
    const uploadedName = req.file.filename;
    const matched = (status.availableModels?.loras || []).find(
      (l) => String(l).replace(/\\/g, '/').split('/').pop()?.toLowerCase() === uploadedName.toLowerCase()
    ) || uploadedName;
    res.json({
      ok: true,
      loraName: matched,
      filename: uploadedName,
      sizeGB: Number((req.file.size / (1024 ** 3)).toFixed(2)),
      lorasDir: LORA_MODELS_DIR,
      availableLoras: status.availableModels?.loras || [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comfy/start', async (_req, res) => {
  try {
    const result = await comfyBridge.startLocalComfy();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comfy/free', async (req, res) => {
  const ok = await comfyBridge.freeVram({
    unloadModels: Boolean(req.body?.unloadModels),
    freeMemory: true,
  });
  res.json({ ok });
});

app.post('/api/comfy/interrupt', async (req, res) => {
  const nodeId = req.body?.nodeId ? String(req.body.nodeId) : undefined;
  const jobId = req.body?.jobId ? String(req.body.jobId) : undefined;
  const cancelAll = Boolean(req.body?.cancelAll);
  const result = await queueManager.cancel({ jobId, nodeId, cancelAll });
  res.json(result);
});

// ---- Desktop App Runtime Logs & Safe Full Shutdown ----
const LOGS_DIR = path.join(DATA_DIR, 'logs');
function readLogTail(filePath, maxLines = 120) {
  try {
    if (!fs.existsSync(filePath)) return '';
    const txt = fs.readFileSync(filePath, 'utf8');
    const lines = txt.split(/\r?\n/);
    return lines.slice(-maxLines).join('\n');
  } catch {
    return '';
  }
}

app.get('/api/system/logs', (_req, res) => {
  res.json({
    logsDir: LOGS_DIR,
    comfyLog: readLogTail(path.join(LOGS_DIR, 'comfyui.log'), 120),
    studioLog: readLogTail(path.join(LOGS_DIR, 'studio.log'), 120),
  });
});

// ---- 数据/缓存目录查询与切换（写 .env，重启生效） ----
const ENV_PATH = path.join(PROJECT_ROOT, '.env');

function readEnvValue(key) {
  // 包内 .env 先读、用户级 studio.env 后读（后者优先，覆盖 Program Files 下无法写入的情况）
  let found = '';
  for (const file of [ENV_PATH, USER_ENV_PATH]) {
    try {
      const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const eq = t.indexOf('=');
        if (eq <= 0) continue;
        if (t.slice(0, eq).trim() === key) {
          found = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          break;
        }
      }
    } catch {
      /* 无 .env 属正常 */
    }
  }
  return found;
}

function writeEnvValue(key, value) {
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
  if (!hit) out.push(`${key}=${value}`);
  fs.mkdirSync(path.dirname(ENV_PATH), { recursive: true });
  try {
    fs.writeFileSync(ENV_PATH, out.join('\n').replace(/\n{3,}/g, '\n\n'), 'utf8');
  } catch (err) {
    // 装到 Program Files 时安装目录只读：改由用户级 studio.env 持久化（重启后由 config.js 加载）
    console.warn(`[Studio] 无法写入 ${ENV_PATH}（${err.code || err.message}），已改存用户级 ${USER_ENV_PATH}`);
  }
  writeUserEnvValue(key, value);
}

app.get('/api/system/paths', (_req, res) => {
  res.json({
    dataDir: DATA_DIR,
    mediaDir: assetStore.mediaDir,
    exportsDir: assetStore.exportsDir,
    envDataDir: readEnvValue('STUDIO_DATA_DIR'),
    defaultDataDir: path.join(PROJECT_ROOT, 'server', 'data'),
    platform: process.platform,
  });
});

app.post('/api/system/paths', (req, res) => {
  const raw = String(req.body?.dataDir || '').trim();
  if (!raw) return res.status(400).json({ error: '请填写目录路径' });
  const target = path.resolve(raw);
  if (target.length < 4) return res.status(400).json({ error: '路径太短，已拒绝' });
  try {
    fs.mkdirSync(target, { recursive: true });
    // 可写性检查（建一个临时文件再删）
    const probe = path.join(target, `.write-test-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
  } catch (err) {
    return res.status(400).json({ error: `目录不可写：${err.message}` });
  }
  try {
    writeEnvValue('STUDIO_DATA_DIR', target.replace(/\\/g, '/'));
  } catch (err) {
    return res.status(500).json({ error: `写入 .env 失败：${err.message}` });
  }
  res.json({ ok: true, saved: target, current: DATA_DIR, requiresRestart: target !== DATA_DIR });
});

// ---- MCP 预留配置（仅保存，不建立连接；后续自行接入） ----
app.get('/api/mcp/config', (_req, res) => {
  res.json({ config: assetStore.getMcpConfig() });
});

app.post('/api/mcp/config', (req, res) => {
  res.json({ config: assetStore.saveMcpConfig(req.body || {}) });
});

// ---- 运行依赖一键安装（ffmpeg / Python / ComfyUI） ----
app.get('/api/deps/status', async (_req, res) => {
  try {
    res.json(await detectAll());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/deps/install', (req, res) => {
  try {
    const dep = String(req.body?.dep || '').trim();
    const job = startInstall(dep, { torchCuda: Boolean(req.body?.torchCuda) });
    res.json({ ok: true, jobId: job.id, dep });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/deps/job/:id', (req, res) => {
  const job = getDepJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在或已过期' });
  res.json(job);
});

// ---- 系统信息 / 缓存审计（设置页「缓存」「关于」分区使用） ----
function dirStats(dir) {
  let count = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { count, bytes };
  for (const f of fs.readdirSync(dir)) {
    try {
      const st = fs.statSync(path.join(dir, f));
      if (st.isFile()) {
        count += 1;
        bytes += st.size;
      }
    } catch {
      /* 忽略不可读项 */
    }
  }
  return { count, bytes };
}

// 只统计「media 目录里没有任何资产 / 画布节点引用」的文件，绝不触碰 exports 与用户目录
function collectMediaOrphans() {
  const dir = assetStore.mediaDir;
  if (!fs.existsSync(dir)) return [];
  const dbText = JSON.stringify(assetStore.db || {});
  return fs
    .readdirSync(dir)
    .filter((f) => !dbText.includes(f))
    .map((f) => {
      try {
        return { name: f, bytes: fs.statSync(path.join(dir, f)).size };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

app.get('/api/system/info', (_req, res) => {
  const media = dirStats(assetStore.mediaDir);
  const exportsStat = dirStats(assetStore.exportsDir);
  const orphans = collectMediaOrphans();
  let appVersion = '1.1.0';
  try {
    appVersion = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version || appVersion;
  } catch {
    /* 使用默认版本号 */
  }
  res.json({
    ok: true,
    appVersion,
    dataDir: assetStore.dataDir,
    mediaDir: assetStore.mediaDir,
    exportsDir: assetStore.exportsDir,
    logsDir: LOGS_DIR,
    media: { ...media, mb: Number((media.bytes / 1048576).toFixed(1)) },
    exports: { ...exportsStat, mb: Number((exportsStat.bytes / 1048576).toFixed(1)) },
    assets: assetStore.db.assets?.length || 0,
    orphan: {
      count: orphans.length,
      mb: Number((orphans.reduce((n, o) => n + o.bytes, 0) / 1048576).toFixed(1)),
      files: orphans.sort((a, b) => b.bytes - a.bytes).slice(0, 200).map((o) => ({ name: o.name, mb: Number((o.bytes / 1048576).toFixed(2)) })),
    },
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    uptimeSec: Math.round(process.uptime()),
  });
});

app.post('/api/system/cache/clean', (req, res) => {
  const requested = Array.isArray(req.body?.files) ? req.body.files : [];
  // 服务端二次校验：只允许删除当前仍处于孤儿状态的文件，路径仅取 basename
  const stillOrphan = new Set(collectMediaOrphans().map((o) => o.name));
  const deleted = [];
  let freedBytes = 0;
  for (const raw of requested) {
    const name = path.basename(String(raw || ''));
    if (!name || !stillOrphan.has(name)) continue;
    try {
      const full = path.join(assetStore.mediaDir, name);
      const size = fs.statSync(full).size;
      fs.unlinkSync(full);
      deleted.push(name);
      freedBytes += size;
    } catch {
      /* 单个失败不影响其它 */
    }
  }
  res.json({
    deleted,
    freedMB: Number((freedBytes / 1048576).toFixed(1)),
    remaining: collectMediaOrphans().length,
  });
});

app.post('/api/system/shutdown', async (_req, res) => {
  try {
    // 1. Unload local Qwen2.5-VL-3B worker and flush local ComfyUI GPU VRAM (skip remote cloud instances!)
    await localVlm.unload().catch(() => {});
    if (comfyBridge.mode !== 'cloud') {
      await comfyBridge.freeVram({ unloadModels: true, freeMemory: true }).catch(() => {});
    }

    // 2. Gracefully stop local ComfyUI listening on 8189 (if owned locally)
    try {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-WindowStyle', 'Hidden',
        '-Command',
        "$pids = (Get-NetTCPConnection -LocalPort 8189 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique); foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }",
      ], { timeout: 5000, windowsHide: true });
    } catch {
      // ignore if ComfyUI was already stopped
    }

    res.json({ ok: true, message: '已卸载本地 VLM 与 ComfyUI 显存，后台服务即将安全退出' });
    setTimeout(() => {
      try { server.close(); } catch {}
      process.exit(0);
    }, 550);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Standardized Native ComfyUI Workflows ----
app.get('/api/workflows', (_req, res) => {
  const files = fs
    .readdirSync(WORKFLOWS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((filename) => {
      const raw = JSON.parse(fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8'));
      return {
        filename,
        nodeCount: (raw.nodes || []).length,
        linkCount: (raw.links || []).length,
        groups: (raw.groups || []).map((g) => g.title),
      };
    });
  res.json({ workflows: files });
});

app.get('/api/workflows/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const full = path.join(WORKFLOWS_DIR, safeName);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Workflow not found' });
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.json(JSON.parse(fs.readFileSync(full, 'utf8')));
});

app.post('/api/workflows/validate', async (_req, res) => {
  const files = fs.readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.json')).sort();
  const reports = [];
  for (const filename of files) {
    const wf = JSON.parse(fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8'));
    const report = await comfyBridge.validateWorkflowFile(wf);
    reports.push({ filename, ...report });
  }
  res.json({ connected: comfyBridge.connected, comfyUrl: comfyBridge.baseUrl, reports });
});

// ---- User Custom ComfyUI API Workflows (Import / Smart Map / Switch / Share Pack) ----
app.get('/api/custom-workflows', (_req, res) => {
  res.json({ workflows: customWorkflowStore.list() });
});

app.post('/api/custom-workflows/analyze', async (req, res) => {
  try {
    const raw = req.body?.promptGraph ?? req.body?.json ?? req.body;
    const { promptGraph, convertedFromUi, missingNodes, embeddedModels } = await convertUiWorkflowToApi(raw, comfyBridge);
    const analysis = analyzeComfyApiWorkflow(promptGraph);
    res.json({ ok: true, convertedFromUi, missingNodes, embeddedModels: embeddedModels || [], promptGraph, analysis });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/custom-workflows', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    let convertedFromUi = false;
    let missingNodes = [];
    if (body.promptGraph && isUiWorkflowGraph(body.promptGraph)) {
      const conv = await convertUiWorkflowToApi(body.promptGraph, comfyBridge);
      body.promptGraph = conv.promptGraph;
      convertedFromUi = conv.convertedFromUi;
      missingNodes = conv.missingNodes;
      if (conv.embeddedModels?.length) body.embeddedModels = conv.embeddedModels;
    }
    const saved = customWorkflowStore.upsert(body);
    res.json({ ok: true, convertedFromUi, missingNodes, workflow: saved, workflows: customWorkflowStore.list() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/custom-workflows/:id/deps', async (req, res) => {
  try {
    const wf = customWorkflowStore.getByIdOrPreset(req.params.id);
    if (!wf) return res.status(404).json({ error: '未找到该自定义工作流' });
    const report = await inspectWorkflowDeps(wf, comfyBridge);
    res.json({ ok: true, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/install-plugins', async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，不支持直接安装到远程服务器，请在云端控制台安装插件' });
    }
    const repoUrls = Array.isArray(req.body?.repoUrls) ? req.body.repoUrls : [];
    if (!repoUrls.length) return res.status(400).json({ error: '请提供要安装的插件仓库地址' });
    const result = await installComfyPlugins(repoUrls);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/download-model', async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，请在云端环境下载模型' });
    }
    const { url, filename, targetDir } = req.body || {};
    const result = await downloadModelFile({ url, filename, targetDir });
    await comfyBridge.probe().catch(() => {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/upload-model', workflowModelUpload.single('file'), async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，不支持上传到本地模型目录' });
    }
    if (!req.file) return res.status(400).json({ error: '请选择要归位的模型权重文件' });
    await comfyBridge.probe().catch(() => {});
    res.json({
      ok: true,
      filename: req.file.filename,
      destPath: req.file.path,
      sizeMB: Number((req.file.size / (1024 * 1024)).toFixed(1)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/custom-workflows/:id', (req, res) => {
  const removed = customWorkflowStore.remove(req.params.id);
  res.json({ ok: removed, workflows: customWorkflowStore.list() });
});

app.get('/api/custom-workflows/export', (req, res) => {
  const id = req.query.id ? String(req.query.id) : undefined;
  const pack = customWorkflowStore.exportPack(id);
  const safeName = id ? `workflow_${id}.json` : `qiyu_custom_workflows_${Date.now()}.json`;
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.json(pack);
});

app.post('/api/custom-workflows/import-pack', (req, res) => {
  try {
    const imported = customWorkflowStore.importPack(req.body?.pack ?? req.body);
    res.json({ ok: true, count: imported.length, imported, workflows: customWorkflowStore.list() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Generation & Preview Compile ----
app.post('/api/generate/preview-graph', async (req, res) => {
  try {
    const spec = req.body || {};
    let effectiveSpec = { ...spec };
    let skillSummary = null;
    if (Array.isArray(spec.skillRefs) && spec.skillRefs.length > 0) {
      const compiledSkills = await skillManager.compileForGeneration({
        basePrompt: spec.prompt || '',
        negativePrompt: spec.negativePrompt || '',
        kind: spec.kind || 'video',
        mode: spec.mode || (spec.kind === 'image' ? 't2i' : 't2v'),
        skillRefs: spec.skillRefs,
        llmConfig: assetStore.getLlmConfig(),
        callLLM: callConfiguredLLM,
      });
      effectiveSpec = {
        ...effectiveSpec,
        prompt: compiledSkills.prompt,
        negativePrompt: compiledSkills.negativePrompt || effectiveSpec.negativePrompt,
        ...(compiledSkills.paramOverrides.loraName && !effectiveSpec.loraName
          ? {
              loraName: compiledSkills.paramOverrides.loraName,
              loraStrength: compiledSkills.paramOverrides.loraStrength ?? effectiveSpec.loraStrength ?? 1.0,
            }
          : {}),
        ...(compiledSkills.paramOverrides.cfg !== undefined ? { cfg: compiledSkills.paramOverrides.cfg } : {}),
        ...(compiledSkills.paramOverrides.steps !== undefined ? { steps: compiledSkills.paramOverrides.steps } : {}),
        ...(compiledSkills.paramOverrides.shiftVideo !== undefined ? { shiftVideo: compiledSkills.paramOverrides.shiftVideo } : {}),
        ...(compiledSkills.paramOverrides.shiftAudio !== undefined ? { shiftAudio: compiledSkills.paramOverrides.shiftAudio } : {}),
      };
      skillSummary = {
        appliedSkills: compiledSkills.appliedSkills,
        compilerMode: compiledSkills.compilerMode,
        compiledPrompt: compiledSkills.prompt,
      };
    }
    // Preview uses placeholder filenames; rendering uploads real files to ComfyUI.
    const previewName = (url) => typeof url === 'string' && url ? path.basename(url) : null;
    effectiveSpec = {
      ...effectiveSpec,
      firstFrameComfyName: effectiveSpec.firstFrameComfyName || previewName(effectiveSpec.firstFrameUrl),
      lastFrameComfyName: effectiveSpec.lastFrameComfyName || previewName(effectiveSpec.lastFrameUrl),
      refImageComfyNames: effectiveSpec.refImageComfyNames || (effectiveSpec.refImageUrls || []).map(previewName).filter(Boolean),
      refAudioComfyName: effectiveSpec.refAudioComfyName || previewName(effectiveSpec.refAudioUrl),
    };
    const isCustomPreset = typeof effectiveSpec.modelPreset === 'string' && effectiveSpec.modelPreset.startsWith('custom:');
    const compiled = isCustomPreset
      ? customWorkflowStore.buildPrompt(effectiveSpec.modelPreset, effectiveSpec)
      : effectiveSpec.kind === 'image'
        ? buildImageApiPrompt(effectiveSpec, comfyBridge.availableModels)
        : buildVideoApiPrompt(effectiveSpec, comfyBridge.availableModels);
    const vramGB = estimateVramGB(effectiveSpec);
    res.json({ ...compiled, estimatedVramGB: vramGB, skillSummary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/generate', (req, res) => {
  const spec = req.body || {};
  const job = queueManager.enqueue(spec);
  res.json({ job, estimatedVramGB: estimateVramGB(spec) });
});

app.post('/api/generate/batch', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const jobs = items.map((item) => queueManager.enqueue(item));
  res.json({ jobs, count: jobs.length });
});

app.post('/api/generate/chain', (req, res) => {
  const steps = Array.isArray(req.body?.steps) ? req.body.steps : [];
  if (!steps.length) return res.status(400).json({ error: '串行链路为空，请至少选中 1 个图片或视频节点' });
  const { chainId, jobs } = queueManager.enqueueChain(steps);
  res.json({ chainId, jobs, count: jobs.length });
});

app.get('/api/queue', (_req, res) => {
  res.json({ jobs: queueManager.list() });
});

app.post('/api/estimate-vram', (req, res) => {
  const { kind, aspect = '16:9', resolution = '544P', duration = 5, mode = 't2v', latentUpscale = false } = req.body || {};
  const [width, height] = resolveDimensions(aspect, resolution);
  const frames = alignMiniMaxFrames(duration);
  res.json({
    width,
    height,
    frames,
    actualDurationSec: Number((frames / 24).toFixed(2)),
    estimatedVramGB: estimateVramGB({ kind, resolutionTier: resolution, duration, mode, latentUpscale }),
  });
});

// ---- Media Upload & Director Snapshot Save ----
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '缺少上传文件' });
    const originalName = decodeUploadName(req.file.originalname);
    const url = `/media/${req.file.filename}`;
    const mime = req.file.mimetype || '';
    const ext = path.extname(originalName).toLowerCase();
    const type = mime.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/.test(ext)
      ? 'video'
      : mime.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a)$/.test(ext)
        ? 'audio'
        : 'image';

    let meta = null;
    let peaks = null;
    if (type === 'video' || type === 'audio') {
      try {
        meta = await probeMedia(req.file.path);
      } catch {}
    }
    if (type === 'audio') {
      peaks = await computeWaveformPeaks(req.file.path, 140);
    }

    const asset = assetStore.addAsset({
      name: originalName,
      type,
      url,
      source: 'upload',
      projectName: req.body?.projectName || undefined,
      duration: meta?.duration || 0,
      resolution: meta?.width ? `${meta.width}×${meta.height}` : undefined,
      hasAudio: meta?.hasAudio,
      peaks,
    });
    res.json({ asset, meta, peaks });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/data-url', (req, res) => {
  try {
    const { dataUrl, name = 'director_frame.png', source = 'director' } = req.body || {};
    const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(dataUrl || '');
    if (!m) return res.status(400).json({ error: '无效的图像 DataURL' });
    const ext = m[1] === 'jpeg' ? '.jpg' : `.${m[1]}`;
    const filename = `snap_${uuidv4().slice(0, 8)}${ext}`;
    const dest = path.join(assetStore.mediaDir, filename);
    fs.writeFileSync(dest, Buffer.from(m[2], 'base64'));
    const asset = assetStore.addAsset({
      name,
      type: 'image',
      url: `/media/${filename}`,
      source,
    });
    res.json({ asset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Audio & Video Utilities (FFmpeg) ----
app.post('/api/audio/extract', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await extractAudio32kHz(src, assetStore.mediaDir);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: req.body?.name || `原生32kHz立体声 · ${out.filename}`,
      type: 'audio',
      url,
      source: 'h3-native-audio',
      duration: out.meta.duration,
      sampleRate: out.meta.audioSampleRate || 32000,
      channels: out.meta.audioChannels || 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/audio/trim', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.audioUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源音频文件不存在' });
    const out = await trimAudioFile(src, assetStore.mediaDir, {
      startSec: Number(req.body?.startSec || 0),
      endSec: Number(req.body?.endSec || 0),
      volumeDb: Number(req.body?.volumeDb || 0),
    });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: req.body?.name || `裁剪音频 · ${out.filename}`,
      type: 'audio',
      url,
      source: 'audio-trim',
      duration: out.meta.duration,
      sampleRate: out.meta.audioSampleRate || 32000,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/last-frame', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await extractLastFrame(src, assetStore.mediaDir);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: `尾帧锚点 · ${out.filename}`,
      type: 'image',
      url,
      source: 'last-frame',
    });
    res.json({ asset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/trim', async (req, res) => {
  try {
    const { videoUrl, startSec = 0, endSec = 0, name } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await trimVideoClip(src, assetStore.mediaDir, { startSec, endSec });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `片段截取 (${out.meta.duration.toFixed(1)}s)`,
      type: 'video',
      url,
      source: 'ffmpeg-trim',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ asset, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/crop', async (req, res) => {
  try {
    const { videoUrl, aspect = '9:16', position = 'center', name } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await cropVideoAspect(src, assetStore.mediaDir, aspect, position);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `画面裁切 ${aspect} · ${out.meta.width}×${out.meta.height}`,
      type: 'video',
      url,
      source: 'ffmpeg-crop',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ asset, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/keyframes', async (req, res) => {
  try {
    const { videoUrl, count = 8 } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const result = await extractKeyframesStrip(src, assetStore.mediaDir, count);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/audio/tts/voices', async (_req, res) => {
  try {
    const engine = await detectTtsEngine();
    res.json({
      voices: TTS_VOICES,
      engine: engine.ok ? 'edge-tts' : 'sapi',
      engineWarning: engine.ok
        ? null
        : '神经配音引擎 edge-tts 不可用（未安装或断网），当前会降级为 Windows 离线语音，清晰度差。请在设置→运行依赖里修复或联网后重试。',
    });
  } catch {
    res.json({ voices: TTS_VOICES });
  }
});

app.post('/api/audio/tts', async (req, res) => {
  try {
    const { text = '', voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', pitch = '+0Hz', fx = 'none', name } = req.body || {};
    const out = await synthesizeVoiceover({ text, voice, rate, pitch, fx, outDir: assetStore.mediaDir });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `AI配音 · ${String(text).trim().slice(0, 14)}`,
      type: 'audio',
      url,
      source: 'tts',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta, provider: out.provider });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/audio/tts/batch', async (req, res) => {
  try {
    const { lines = [], voice = 'zh-CN-YunxiNeural', rate = '+0%', pitch = '+0Hz', fx = 'cinema_warm', gapSec = 0.35, name } = req.body || {};
    const out = await synthesizeBatchVoiceover({ lines, voice, rate, pitch, fx, gapSec, outDir: assetStore.mediaDir });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `批量AI配音 (${out.subtitles.length}句 · ${out.meta.duration.toFixed(1)}s)`,
      type: 'audio',
      url,
      source: 'tts-batch',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta, subtitles: out.subtitles, provider: out.provider });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- 短剧流水线：制作计划 / 资产锚点（规则来自 MiniMax Design drama-series） ----
app.post('/api/pipeline/plan', async (req, res) => {
  const { story = '', styleHint = '', answers = {}, assets = {} } = req.body || {};
  try {
    const cfg = assetStore.getLlmConfig();
    if (!cfg || !cfg.enabled || !cfg.model) throw new Error('尚未启用大模型');
    const { system, user } = buildProductionPlanMessages({ story, styleHint, answers, assets });
    const r = await chatComplete(cfg, { system, user, maxTokens: 2400, temperature: 0.35, timeoutMs: 150000 });
    const jsonText = extractJsonObject(r?.text || '');
    if (!jsonText) throw new Error('模型没有返回 JSON 制作计划');
    const parsed = JSON.parse(jsonText);
    const plan = normalizeProductionPlan(parsed, { story, styleHint, answers });
    res.json({ ...plan, provider: r?.provider || 'llm', modeUsed: 'llm' });
  } catch (err) {
    const plan = fallbackProductionPlan({ story, styleHint, assets });
    res.json({ ...plan, modeUsed: 'rules', warning: `大模型制作计划不可用，已按规则推导：${err.message}` });
  }
});

app.post('/api/pipeline/assets', async (req, res) => {
  const { story = '', shots = [], plan = null, assets = {} } = req.body || {};
  const fbList = (key) =>
    (assets?.[key] || []).map((a) => ({
      name: a.name,
      prompt: a.prompt || composeAnchorPrompt(key, a, plan),
    }));
  const fb = {
    plan,
    assets: {
      characters: fbList('characters'),
      scenes: fbList('scenes'),
      props: fbList('props'),
    },
  };
  try {
    const cfg = assetStore.getLlmConfig();
    if (!cfg || !cfg.enabled || !cfg.model) throw new Error('尚未启用大模型');
    const { system, user } = buildAssetAnchorMessages({ story, shots, plan });
    // 资产锚点输出较长（角色/场景/道具各含完整生图提示词），思考型模型还要占用 reasoning 预算，
    // 3200 tokens 实测会在 JSON 结尾前被截断（finish_reason=length），因此给到 5600。
    const r = await chatComplete(cfg, { system, user, maxTokens: 5600, temperature: 0.35, timeoutMs: 240000 });
    const jsonText = extractJsonObject(r?.text || '');
    if (!jsonText) {
      const tail = String(r?.text || '').slice(-120);
      throw new Error(`模型没有返回完整 JSON 资产锚点（输出末尾：${tail || '空'}）`);
    }
    const out = normalizeAnchors(JSON.parse(jsonText), fb);
    res.json({ ...out, provider: r?.provider || 'llm', modeUsed: 'llm' });
  } catch (err) {
    const out = normalizeAnchors({}, fb);
    res.json({ ...out, modeUsed: 'rules', warning: `大模型资产锚点不可用，已按规则模板生成：${err.message}` });
  }
});

// ---- 本地程序化配乐（一条完整 BGM，intro → build-up → climax → outro） ----
app.post('/api/audio/music', async (req, res) => {
  try {
    const { durationSec = 60, mood = '', prompt = '', title = '配乐', seed } = req.body || {};
    const out = await synthesizeBgm({
      durationSec,
      mood,
      prompt,
      title,
      outDir: assetStore.mediaDir,
      seed: seed ? Number(seed) : 0,
    });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: `配乐 · ${title} (${out.moodLabel} · ${Math.round(out.durationSec)}s)`,
      type: 'audio',
      url,
      source: 'bgm-synth',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({
      asset,
      url,
      peaks: out.peaks,
      meta: out.meta,
      mood: out.mood,
      moodLabel: out.moodLabel,
      bpm: out.bpm,
      sections: out.sections,
      durationSec: out.durationSec,
      provider: out.provider,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- 按镜头时间轴对齐的配音轨（一句台词对齐所在镜头起点） ----
app.post('/api/audio/voice-track', async (req, res) => {
  try {
    const {
      lines = [],
      totalDurationSec = 0,
      voice = 'zh-CN-YunxiNeural',
      voicesByCharacter = {},
      rate = '+0%',
      pitch = '+0Hz',
      fx = 'cinema_warm',
      name,
    } = req.body || {};
    const out = await synthesizeTimedVoiceover({
      lines,
      totalDurationSec,
      voice,
      voicesByCharacter,
      rate,
      pitch,
      fx,
      outDir: assetStore.mediaDir,
    });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `配音 · 按镜头对齐 (${out.subtitles.length}句 · ${out.meta.duration.toFixed(1)}s)`,
      type: 'audio',
      url,
      source: 'tts-timed',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({
      asset,
      url,
      peaks: out.peaks,
      meta: out.meta,
      subtitles: out.subtitles,
      totalDurationSec: out.totalDurationSec,
      provider: out.provider,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Multi-track Long Video Export (with optional SRT subtitle burn-in) ----
app.post('/api/editor/export', async (req, res) => {
  try {
    const { clips = [], audioTracks = [], subtitles = [], width = 1280, height = 720, fps = 24, title = 'libtv_long_film' } = req.body || {};
    const out = await exportTimelineVideo({
      clips,
      audioTracks,
      subtitles,
      width: Number(width),
      height: Number(height),
      fps: Number(fps),
      outDir: assetStore.exportsDir,
      title,
      resolvePath: (u) => assetStore.resolveMediaPath(u),
    });
    const url = `/exports/${out.filename}`;
    const asset = assetStore.addAsset({
      name: `成片导出 · ${title} (${Math.round(out.meta.duration)}s)`,
      type: 'video',
      url,
      source: 'editor-export',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ url, asset, ...out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Script, Prompt & Creation Agent ----
function getActiveAgentSkills() {
  const cfg = assetStore.getLlmConfig();
  const ids = Array.isArray(cfg.activeAgentSkillIds) ? cfg.activeAgentSkillIds : [];
  if (!ids.length) return [];
  const all = skillManager.listSkills();
  return all.filter((s) => ids.includes(s.id));
}

// ---- 大模型写剧本 / 分镜表 + 资产抽取（本地 LLM） ----
app.post('/api/script/write', async (req, res) => {
  try {
    const cfg = assetStore.getLlmConfig();
    if (!cfg || !cfg.enabled || !cfg.model) {
      return res.status(400).json({ error: '尚未启用大模型：请先在 设置 → 模型 → 大模型 选择本地或远程模型' });
    }
    const result = await writeScriptLlm({
      idea: req.body && req.body.idea ? req.body.idea : '',
      durationSec: Number(req.body && req.body.durationSec) || 60,
      styleHint: req.body && req.body.styleHint ? req.body.styleHint : '',
      llmConfig: cfg,
      activeSkills: getActiveAgentSkills(),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/script/storyboard', async (req, res) => {
  try {
    const cfg = assetStore.getLlmConfig();
    const result = await buildStoryboard({
      story: req.body && req.body.story ? req.body.story : '',
      shotCount: Number(req.body && req.body.shotCount) || 6,
      targetDurationSec: Number(req.body && req.body.targetDurationSec) || 60,
      llmConfig: cfg && cfg.enabled ? cfg : null,
      activeSkills: getActiveAgentSkills(),
      characters: assetStore.listCharacters(),
      plan: req.body && req.body.plan ? req.body.plan : null,
      styleHint: req.body && req.body.styleHint ? String(req.body.styleHint) : '',
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/script/breakdown', async (req, res) => {
  const result = await breakdownScript({
    ...(req.body || {}),
    characters: assetStore.listCharacters(),
    llmConfig: assetStore.getLlmConfig(),
    activeSkills: getActiveAgentSkills(),
  });
  res.json(result);
});

// ---- Universal Script Document Import / Export (.xlsx, .xls, .csv, .docx, .pdf, .txt, .md) ----
const DOC_SCRIPT_PY = path.join(__dirname, '..', 'scripts', 'doc_script_io.py');
const scriptDocUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const tmpDir = path.join(DATA_DIR, 'tmp_docs');
      fs.mkdirSync(tmpDir, { recursive: true });
      cb(null, tmpDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `doc_${uuidv4().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

app.post('/api/script/import-doc', scriptDocUpload.single('file'), async (req, res) => {
  const tmpPath = req.file?.path;
  try {
    if (!req.file || !tmpPath) return res.status(400).json({ error: '请选择 Excel / Word / PDF / 文本剧本文件' });
    const origName = Buffer.from(req.file.originalname || 'script', 'latin1').toString('utf8');
    const { stdout } = await execFileAsync(PYTHON_EXE, [DOC_SCRIPT_PY, 'import', tmpPath, origName], {
      timeout: 60000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim());
    if (!parsed.ok) return res.status(400).json({ error: parsed.error || '文档解析失败' });
    res.json(parsed);
  } catch (err) {
    let msg = err.message;
    try {
      const p = JSON.parse(String(err.stdout || '').trim());
      if (p?.error) msg = p.error;
    } catch {}
    res.status(400).json({ error: msg || '文档解析失败' });
  } finally {
    if (tmpPath) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
});

app.post('/api/script/export-doc', async (req, res) => {
  const tmpDir = path.join(DATA_DIR, 'tmp_docs');
  fs.mkdirSync(tmpDir, { recursive: true });
  const token = uuidv4().slice(0, 8);
  const fmt = String(req.body?.format || 'xlsx').toLowerCase();
  if (!['xlsx', 'docx', 'pdf'].includes(fmt)) {
    return res.status(400).json({ error: '仅支持导出 xlsx / docx / pdf 格式' });
  }
  const payloadPath = path.join(tmpDir, `exp_${token}.json`);
  const outPath = path.join(tmpDir, `exp_${token}.${fmt}`);
  try {
    const title = String(req.body?.title || 'Qiyu_Studio_分镜脚本').trim() || 'Qiyu_Studio_分镜脚本';
    fs.writeFileSync(
      payloadPath,
      JSON.stringify({
        title,
        story: String(req.body?.story || ''),
        shots: Array.isArray(req.body?.shots) ? req.body.shots : [],
      }),
      'utf8'
    );
    await execFileAsync(PYTHON_EXE, [DOC_SCRIPT_PY, 'export', fmt, payloadPath, outPath], {
      timeout: 60000,
      windowsHide: true,
    });
    const buf = fs.readFileSync(outPath);
    const mimeMap = {
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pdf: 'application/pdf',
    };
    const safeTitle = title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 48);
    const filename = `${safeTitle}.${fmt}`;
    res.setHeader('Content-Type', mimeMap[fmt]);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err.message || '导出分镜文档失败' });
  } finally {
    try { fs.unlinkSync(payloadPath); } catch {}
    try { fs.unlinkSync(outPath); } catch {}
  }
});

app.post('/api/prompt/enhance', async (req, res) => {
  res.json(
    await enhancePrompt({
      ...(req.body || {}),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    })
  );
});

app.post('/api/prompt/translate', async (req, res) => {
  res.json(await translatePrompt({ ...(req.body || {}), llmConfig: assetStore.getLlmConfig() }));
});

app.post('/api/prompt/reverse-image', async (req, res) => {
  try {
    const { imageUrl, targetKind = 'video' } = req.body || {};
    const imgPath = assetStore.resolveMediaPath(imageUrl);
    if (!imgPath || !fs.existsSync(imgPath)) {
      return res.status(404).json({ error: '未找到参考图片文件，请先连接一张已生成或已上传的图片节点' });
    }
    const result = await reversePromptFromImage({
      imagePath: imgPath,
      llmConfig: assetStore.getLlmConfig(),
      targetKind,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Full Project Backup Export & Import (Lightweight JSON + Full Portable Media ZIP) ----
app.get('/api/backup/export', (_req, res) => {
  const bundle = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project: assetStore.getProject(),
    characters: assetStore.listCharacters(),
    workflowSkills: assetStore.listSkills(),
    promptSkills: skillManager.listSkills().map((s) => ({ filename: s.filename, name: s.name, content: s.raw })),
  };
  res.setHeader('Content-Disposition', `attachment; filename="libtv_h3_backup_${Date.now()}.json"`);
  res.json(bundle);
});

const zipUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, assetStore.exportsDir),
    filename: (_req, _file, cb) => cb(null, `_import_${uuidv4().slice(0, 8)}.zip`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
});

app.get('/api/backup/export-zip', async (_req, res) => {
  const tmpId = uuidv4().slice(0, 8);
  const zipPath = path.join(assetStore.exportsDir, `_archive_${tmpId}.zip`);
  const manifestPath = path.join(assetStore.exportsDir, `_manifest_${tmpId}.json`);
  try {
    const project = assetStore.getProject();
    const assets = assetStore.listAssets('all');
    const bundle = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      project,
      assets,
      characters: assetStore.listCharacters(),
      workflowSkills: assetStore.listSkills(),
      promptSkills: skillManager.listSkills().map((s) => ({ filename: s.filename, name: s.name, content: s.raw })),
    };

    // Collect all referenced media & export files from project + assets
    const urls = new Set();
    const scanObj = (obj) => {
      if (!obj) return;
      if (typeof obj === 'string') {
        if (obj.startsWith('/media/') || obj.startsWith('/exports/')) urls.add(obj);
      } else if (Array.isArray(obj)) {
        obj.forEach(scanObj);
      } else if (typeof obj === 'object') {
        Object.values(obj).forEach(scanObj);
      }
    };
    scanObj(project);
    scanObj(bundle.characters);
    assets.forEach((a) => {
      if (a.url) urls.add(a.url);
      if (a.lastFrameUrl) urls.add(a.lastFrameUrl);
    });

    const filesToPack = [];
    for (const u of urls) {
      const abs = assetStore.resolveMediaPath(u);
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const arcName = u.replace(/^\/+/, '');
        filesToPack.push({ abs, arcName });
      }
    }

    fs.writeFileSync(manifestPath, JSON.stringify({ bundle, filesToPack }, null, 2), 'utf8');
    const pyZip = `
import json, sys, zipfile
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    cfg = json.load(f)
with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_STORED) as zf:
    zf.writestr('backup.json', json.dumps(cfg['bundle'], ensure_ascii=False, indent=2))
    seen = set()
    for item in cfg['filesToPack']:
        arc = item['arcName']
        if arc in seen: continue
        seen.add(arc)
        try:
            zf.write(item['abs'], arc)
        except Exception:
            pass
`;
    await execFileAsync(PYTHON_EXE, ['-c', pyZip, manifestPath, zipPath], { timeout: 120000 });
    fs.rmSync(manifestPath, { force: true });

    res.download(zipPath, `libtv_h3_full_archive_${Date.now()}.zip`, () => {
      fs.rmSync(zipPath, { force: true });
    });
  } catch (err) {
    fs.rmSync(manifestPath, { force: true });
    fs.rmSync(zipPath, { force: true });
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/import-zip', zipUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择 .zip 完整工程归档包' });
  const zipPath = req.file.path;
  try {
    const pyUnzip = `
import json, os, sys, zipfile
zip_path, media_dir, exports_dir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(media_dir, exist_ok=True)
os.makedirs(exports_dir, exist_ok=True)
restored_media = 0
backup_data = None
with zipfile.ZipFile(zip_path, 'r') as zf:
    if 'backup.json' in zf.namelist():
        backup_data = json.loads(zf.read('backup.json').decode('utf-8'))
    for info in zf.infolist():
        if info.is_dir(): continue
        name = info.filename.replace('\\\\', '/')
        if '..' in name: continue
        if name.startswith('media/'):
            out = os.path.join(media_dir, os.path.basename(name))
            with zf.open(info) as src, open(out, 'wb') as dst:
                dst.write(src.read())
            restored_media += 1
        elif name.startswith('exports/'):
            out = os.path.join(exports_dir, os.path.basename(name))
            with zf.open(info) as src, open(out, 'wb') as dst:
                dst.write(src.read())
            restored_media += 1
print(json.dumps({'restoredMedia': restored_media, 'backup': backup_data}, ensure_ascii=False))
`;
    const { stdout } = await execFileAsync(PYTHON_EXE, ['-c', pyUnzip, zipPath, assetStore.mediaDir, assetStore.exportsDir], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120000,
    });
    const parsed = JSON.parse(stdout.trim());
    const bundle = parsed.backup || {};
    if (bundle.project) assetStore.saveProject(bundle.project);
    if (Array.isArray(bundle.characters)) {
      for (const c of bundle.characters) assetStore.upsertCharacter(c);
    }
    if (Array.isArray(bundle.workflowSkills)) {
      for (const sk of bundle.workflowSkills) assetStore.upsertSkill(sk);
    }
    if (Array.isArray(bundle.promptSkills)) {
      for (const ps of bundle.promptSkills) {
        if (ps.content) skillManager.saveSkillFile({ filename: ps.filename, name: ps.name, content: ps.content });
      }
    }
    if (Array.isArray(bundle.assets)) {
      const existingUrls = new Set(assetStore.listAssets('all').map((a) => a.url));
      for (const a of bundle.assets) {
        if (a.url && !existingUrls.has(a.url)) {
          assetStore.addAsset(a);
          existingUrls.add(a.url);
        }
      }
    }
    res.json({ ok: true, restoredMedia: parsed.restoredMedia || 0, project: assetStore.getProject() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
});

app.post('/api/backup/import', (req, res) => {
  try {
    const bundle = req.body || {};
    if (bundle.project) assetStore.saveProject(bundle.project);
    if (Array.isArray(bundle.characters)) {
      for (const c of bundle.characters) assetStore.upsertCharacter(c);
    }
    if (Array.isArray(bundle.workflowSkills)) {
      for (const sk of bundle.workflowSkills) assetStore.upsertSkill(sk);
    }
    if (Array.isArray(bundle.promptSkills)) {
      for (const ps of bundle.promptSkills) {
        if (ps.content) skillManager.saveSkillFile({ filename: ps.filename, name: ps.name, content: ps.content });
      }
    }
    res.json({ ok: true, project: assetStore.getProject() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/agent/chat', async (req, res) => {
  res.json(
    await runCreationAgent({
      ...(req.body || {}),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    })
  );
});

// ---- 创作 Agent 角色目录（总导演 / 编剧 / 分镜师 / 提示词 / 剪辑 / 技能助手） ----
app.get('/api/agent/roles', (_req, res) => {
  res.json({ roles: listAgentRoles() });
});

// ---- Hot-Reload External Prompt/Generation Skills (`skills/*.md|txt|json`) & Custom LLM API ----
app.get('/api/prompt-skills', (_req, res) => {
  res.json({ skillsDir: SKILLS_DIR, skills: skillManager.listSkills() });
});

app.post('/api/prompt-skills', (req, res) => {
  try {
    const { filename, name, content } = req.body || {};
    if (!content && !name) return res.status(400).json({ error: '请提供 Skill 内容或名称' });
    const saved = skillManager.saveSkillFile({ filename, name, content: content || `# ${name}\n` });
    res.json({ skill: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/prompt-skills/upload', skillUpload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择 .md / .txt / .json / .docx 格式的 Skill 文件' });
    const rawName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const pickedName = /[\u4e00-\u9fa5]/.test(req.file.originalname) ? req.file.originalname : rawName;

    let safeName = pickedName;
    let text = '';
    if (/\.docx$/i.test(safeName)) {
      text = docxToSkillMarkdown(safeName, extractDocxText(req.file.buffer));
      safeName = safeName.replace(/\.docx$/i, '.md');
    } else if (/\.(md|markdown|txt|json)$/i.test(safeName)) {
      text = req.file.buffer.toString('utf8');
    } else if (/\.doc$/i.test(safeName)) {
      return res.status(400).json({ error: '不支持旧版 .doc，请用 Word 另存为 .docx 后再导入' });
    } else {
      return res.status(400).json({ error: '仅支持 .md / .txt / .json / .docx' });
    }

    const saved = skillManager.saveSkillFile({ filename: safeName, content: text });
    res.json({ skill: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/prompt-skills/:id', (req, res) => {
  const ok = skillManager.deleteSkillFile(req.params.id);
  res.json({ ok });
});

// ---- 批量导入：把网盘下载的整个提示词文件夹一次性灌进 skills/（支持 .docx 抽取正文）----
app.post('/api/prompt-skills/import', skillUpload.array('files', 60), (req, res) => {
  try {
    const files = Array.isArray(req.files) ? req.files : [];
    if (!files.length) return res.status(400).json({ error: '请选择要导入的 .md / .txt / .json / .docx 文件' });

    const imported = [];
    const skipped = [];
    for (const file of files) {
      const rawName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const pickedName = /[\u4e00-\u9fa5]/.test(file.originalname) ? file.originalname : rawName;
      const base = path.basename(pickedName);

      let filename = base;
      let content = '';
      try {
        if (/\.docx$/i.test(base)) {
          content = docxToSkillMarkdown(base, extractDocxText(file.buffer));
          filename = base.replace(/\.docx$/i, '.md');
        } else if (/\.(md|markdown|txt|json)$/i.test(base)) {
          content = file.buffer.toString('utf8');
        } else if (/\.doc$/i.test(base)) {
          skipped.push({ filename: base, reason: '旧版 .doc 不支持，请另存为 .docx' });
          continue;
        } else {
          skipped.push({ filename: base, reason: '仅支持 .md / .txt / .json / .docx' });
          continue;
        }
        const saved = skillManager.saveSkillFile({ filename, content });
        imported.push({ id: saved.id, filename: saved.filename, name: saved.name });
      } catch (err) {
        skipped.push({ filename: base, reason: err.message });
      }
    }
    res.json({ imported, skipped, count: imported.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/llm/config', (_req, res) => {
  res.json({ config: assetStore.getLlmConfig() });
});

app.post('/api/llm/config', (req, res) => {
  const config = assetStore.saveLlmConfig(req.body || {});
  res.json({ config });
});

// ---- 本地 LLM 探测：Ollama / LM Studio（仅在真正检测到时返回，未运行则返回空数组） ----
app.get('/api/llm/local-models', async (_req, res) => {
  const providers = [];
  const probe = async (id, label, listUrl, baseUrl, parse) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const r = await fetch(listUrl, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return;
      const data = await r.json();
      const models = Array.from(new Set((parse(data) || []).map((m) => String(m || '').trim()).filter(Boolean)));
      if (models.length) providers.push({ id, label, baseUrl, models: models.slice(0, 40) });
    } catch {
      // 服务未启动：不报错，不展示
    }
  };
  await probe(
    'ollama',
    '本地 Ollama',
    'http://127.0.0.1:11434/api/tags',
    'http://127.0.0.1:11434/v1',
    (d) => (d.models || []).map((m) => String(m.name || '').replace(/:latest$/, ''))
  );
  await probe(
    'lmstudio',
    'LM Studio',
    'http://127.0.0.1:1234/v1/models',
    'http://127.0.0.1:1234/v1',
    (d) => (d.data || []).map((m) => m.id)
  );
  res.json({ providers });
});

// ---- 内置推理引擎（llama.cpp）：状态 / 启动 / 停止 ----
app.get('/api/local-engine/status', async (_req, res) => {
  res.json(await getLocalEngineStatus());
});

app.post('/api/local-engine/start', async (req, res) => {
  const result = await startEngine(req.body || {});
  res.json({ ...result, status: await getLocalEngineStatus() });
});

app.post('/api/local-engine/stop', async (_req, res) => {
  stopEngine();
  res.json({ ok: true, status: await getLocalEngineStatus() });
});

// ---- 模型中心：国内镜像直下 + 多模型切换 ----
app.get('/api/models', (_req, res) => {
  res.json(getModelCatalog());
});

app.post('/api/models/download', (req, res) => {
  try {
    res.json(downloadModel(String(req.body?.id || '')));
  } catch (err) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post('/api/models/activate', async (req, res) => {
  try {
    res.json(await activateModel(String(req.body?.id || '')));
  } catch (err) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

app.delete('/api/models/:id', (req, res) => {
  try {
    res.json(removeModel(String(req.params.id || '')));
  } catch (err) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

// ---- 生成模型中心：Wan2.2 等生图/生视频权重（落位到 ComfyUI 的 models 目录） ----
app.get('/api/gen-models', (_req, res) => {
  try {
    res.json(listGenModels());
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.post('/api/gen-models/download', (req, res) => {
  try {
    res.json(downloadGenModel(String(req.body?.id || '')));
  } catch (err) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post('/api/llm/test', async (req, res) => {
  const cfg = req.body && Object.keys(req.body).length > 0 ? req.body : assetStore.getLlmConfig();
  res.json(await testLlmConnection(cfg));
});

// ---- 拉取服务商模型列表（设置页「刷新模型列表」） ----
app.post('/api/llm/models', async (req, res) => {
  const { baseUrl = '', apiKey = '', protocol = 'openai' } = req.body || {};
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return res.status(400).json({ error: '缺少 baseUrl' });
  const isLocal = /^(https?:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])/i.test(base);
  if (!isLocal && !apiKey) return res.status(400).json({ error: '该服务商需要 API Key' });

  const headers = protocol === 'anthropic' ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } : {};
  if (protocol !== 'anthropic' && apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const url = protocol === 'anthropic' ? `${base}/v1/models` : `${base}/models`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(url, { headers, signal: ctrl.signal });
    clearTimeout(timer);
    if (!r.ok) {
      return res.status(502).json({ error: `服务商返回 HTTP ${r.status}（${url}）` });
    }
    const data = await r.json();
    const ids = (data.data || data.models || [])
      .map((m) => m.id || m.name || m.model)
      .filter(Boolean)
      .map(String);
    res.json({ models: Array.from(new Set(ids)), url });
  } catch (err) {
    res.status(502).json({ error: `拉取模型列表失败：${err.message}` });
  }
});

// ---- Persistent Assets, Characters, Skills & Canvas Project ----
app.get('/api/assets', (req, res) => {
  res.json({ assets: assetStore.listAssets(req.query.type) });
});

app.post('/api/assets/:id/save', (req, res) => {
  const updated = assetStore.toggleAssetSaved(req.params.id, req.body?.saved);
  if (!updated) return res.status(404).json({ error: '资产不存在' });
  res.json({ asset: updated });
});

app.delete('/api/assets/:id', (req, res) => {
  const removed = assetStore.deleteAsset(req.params.id);
  if (!removed) return res.status(404).json({ error: '资产不存在' });
  res.json({ ok: true, removed });
});

app.post('/api/assets/bookmark', (req, res) => {
  const { name, type = 'video', url, resolution, duration, prompt } = req.body || {};
  if (!url) return res.status(400).json({ error: '缺少素材链接' });
  const existing = assetStore.listAssets('all').find((a) => a.url === url);
  if (existing) {
    const updated = assetStore.toggleAssetSaved(existing.id, true);
    return res.json({ asset: updated });
  }
  const created = assetStore.addAsset({ name: name || '画布收藏素材', type, url, resolution, duration, prompt, source: 'canvas-save', saved: true });
  res.json({ asset: created });
});

app.get('/api/skills', (_req, res) => {
  res.json({ skills: assetStore.listSkills() });
});

app.post('/api/skills', (req, res) => {
  const skill = assetStore.upsertSkill(req.body || {});
  res.json({ skill });
});

app.delete('/api/skills/:id', (req, res) => {
  assetStore.deleteSkill(req.params.id);
  res.json({ ok: true });
});

app.get('/api/characters', (_req, res) => {
  res.json({ characters: assetStore.listCharacters() });
});

app.post('/api/characters', (req, res) => {
  res.json({ character: assetStore.upsertCharacter(req.body || {}) });
});

app.delete('/api/characters/:id', (req, res) => {
  assetStore.deleteCharacter(req.params.id);
  res.json({ ok: true });
});

app.get('/api/project', (_req, res) => {
  res.json({ project: assetStore.getProject(), revision: assetStore.getProjectRevision() });
});

app.post('/api/project', (req, res) => {
  const body = req.body || {};
  const { baseRevision, ...project } = body;
  try {
    const saved = assetStore.saveProject(project, { baseRevision });
    res.json({ project: saved, revision: assetStore.getProjectRevision() });
  } catch (err) {
    if (err.code === 'PROJECT_CONFLICT') {
      return res.status(409).json({
        error: 'conflict',
        message: '项目已在其他窗口被更新，请刷新后再保存',
        project: err.current,
        revision: err.revision,
      });
    }
    throw err;
  }
});

// Serve built frontend in production
// 缓存策略：入口 html 必须每次校验（否则浏览器缓存住旧版本，更新后看不到变化）；
// 带内容指纹的 /assets/ 构建产物可以长缓存。
if (fs.existsSync(WEB_DIST_DIR)) {
  app.use(
    express.static(WEB_DIST_DIR, {
      setHeaders(res, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/media') || req.path.startsWith('/exports')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
  });
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', connected: comfyBridge.connected, comfyUrl: comfyBridge.baseUrl, jobs: queueManager.list() }));
});

server.listen(PORT, '127.0.0.1', async () => {
  const status = await comfyBridge.probe();
  console.log(`[LibTV H3 Studio Server] Listening on http://127.0.0.1:${PORT}`);
  console.log(`[ComfyUI Bridge] ${status.connected ? `Connected to ${status.baseUrl}` : `Idle (will connect when ComfyUI starts on 8189/8190/8188)`}`);

  // 内置引擎自启（可用 STUDIO_LLM_AUTOSTART=0 关闭）
  // 注意 getLocalEngineStatus 是 async：此前没 await 直接取 .engineInstalled 永远是 undefined，
  // 导致每次启动工作台后本地大模型都没被拉起，一键成片第 1 步只能退化到规则引擎。
  if (process.env.STUDIO_LLM_AUTOSTART !== '0') {
    getLocalEngineStatus()
      .then((st) => {
        if (st.running) {
          console.log(`[Local Engine] 已在运行 ${st.baseUrl} (${st.model})`);
          return null;
        }
        if (!st.engineInstalled || !st.modelPresent) return null;
        console.log('[Local Engine] 自动启动内置推理引擎…');
        return startEngine().then((r) => {
          console.log(r.ok ? `[Local Engine] 就绪 ${r.baseUrl} (${r.model})` : `[Local Engine] 启动失败：${r.error}`);
        });
      })
      .catch((err) => {
        console.warn(`[Local Engine] 自动启动检查失败：${err?.message || err}`);
      });
  }
});

// 退出时回收引擎子进程，避免残留占用显存
function shutdownEngine() {
  try { stopEngine(); } catch { /* ignore */ }
}
process.on('SIGINT', () => { shutdownEngine(); process.exit(0); });
process.on('SIGTERM', () => { shutdownEngine(); process.exit(0); });
process.on('exit', shutdownEngine);
