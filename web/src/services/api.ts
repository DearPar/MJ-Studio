import type {
  AssetItem,
  CharacterItem,
  ComfyEndpointProfile,
  ComfyStatus,
  CustomWorkflowAnalysis,
  CustomWorkflowItem,
  CustomWorkflowMappings,
  HardwareInfo,
  LlmConfig,
  PromptSkillItem,
  QueueJobItem,
  RecommendResult,
  RemoteGpuInfo,
  SkillTemplate,
  WorkflowDepsReport,
} from '../types/canvas';

async function jsonReq<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.message || data.error || `HTTP ${res.status}`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export const api = {
  getHardware: () => jsonReq<HardwareInfo>('/api/hardware'),
  getRecommend: () => jsonReq<RecommendResult>('/api/recommend'),
  getComfyStatus: (url?: string) => jsonReq<ComfyStatus>(`/api/comfy/status${url ? `?url=${encodeURIComponent(url)}` : ''}`),
  startComfy: () => jsonReq<{ started: boolean; alreadyRunning?: boolean; baseUrl: string }>('/api/comfy/start', { method: 'POST' }),
  freeVram: (unloadModels = false) => jsonReq<{ ok: boolean }>('/api/comfy/free', { method: 'POST', body: JSON.stringify({ unloadModels }) }),
  interruptComfy: (opts?: string | { nodeId?: string; jobId?: string; cancelAll?: boolean }) => {
    const body = typeof opts === 'string' ? { nodeId: opts } : (opts || {});
    return jsonReq<{ ok: boolean; interruptedRunning?: boolean }>('/api/comfy/interrupt', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  getQueue: () => jsonReq<{ jobs: QueueJobItem[] }>('/api/queue'),
  resumeQueue: () => jsonReq<{ resumed: number; jobs: QueueJobItem[] }>('/api/queue/resume', { method: 'POST' }),
  clearFinishedQueue: () => jsonReq<{ removed: number; jobs: QueueJobItem[] }>('/api/queue/clear-finished', { method: 'POST' }),
  getVlmStatus: () => jsonReq<{ model: string; downloaded: boolean; workerAlive: boolean; loadedInVram: boolean }>('/api/vlm/status'),
  unloadVlm: () => jsonReq<{ ok: boolean; loaded: boolean }>('/api/vlm/unload', { method: 'POST' }),
  getDuplicateModels: () =>
    jsonReq<{
      root: string;
      totalReclaimableGB: number;
      groups: Array<{
        fingerprint: string;
        basename: string;
        category: string;
        sizeGB: number;
        keep: { rel: string; sizeGB: number };
        duplicates: Array<{ rel: string; sizeGB: number }>;
      }>;
    }>('/api/models/duplicates'),
  cleanDuplicateModels: (files: string[]) =>
    jsonReq<{ deleted: string[]; freedGB: number }>('/api/models/duplicates/clean', {
      method: 'POST',
      body: JSON.stringify({ files }),
    }),

  getWorkflows: () => jsonReq<{ workflows: Array<{ filename: string; nodeCount: number; linkCount: number; groups: string[] }> }>('/api/workflows'),
  validateWorkflows: () => jsonReq<{ connected: boolean; comfyUrl: string; reports: Array<{ filename: string; nodeCount: number; linkCount: number; missingNodes: string[] }> }>('/api/workflows/validate', { method: 'POST' }),

  estimateVram: (payload: Record<string, unknown>) =>
    jsonReq<{ width: number; height: number; frames: number; actualDurationSec: number; estimatedVramGB: number }>('/api/estimate-vram', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  previewGraph: (payload: Record<string, unknown>) =>
    jsonReq<{ prompt: Record<string, unknown>; meta: Record<string, unknown>; estimatedVramGB: number }>('/api/generate/preview-graph', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generate: (payload: Record<string, unknown>) =>
    jsonReq<{ job: QueueJobItem; estimatedVramGB: number }>('/api/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateBatch: (items: Array<Record<string, unknown>>) =>
    jsonReq<{ jobs: QueueJobItem[]; count: number }>('/api/generate/batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  generateChain: (steps: Array<Record<string, unknown>>) =>
    jsonReq<{ chainId: string; jobs: QueueJobItem[]; count: number }>('/api/generate/chain', {
      method: 'POST',
      body: JSON.stringify({ steps }),
    }),

  uploadFile: async (file: File, projectName?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (projectName) form.append('projectName', projectName);
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    return data as { asset: AssetItem; meta?: Record<string, unknown>; peaks?: number[] };
  },

  saveDataUrl: (dataUrl: string, name: string, source = 'director') =>
    jsonReq<{ asset: AssetItem }>('/api/media/data-url', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, name, source }),
    }),

  extractAudio32k: (videoUrl: string, name?: string) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number; audioSampleRate: number; audioChannels: number } }>('/api/audio/extract', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, name }),
    }),

  trimAudio: (audioUrl: string, startSec: number, endSec: number, volumeDb: number, name?: string) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number; audioSampleRate: number } }>('/api/audio/trim', {
      method: 'POST',
      body: JSON.stringify({ audioUrl, startSec, endSec, volumeDb, name }),
    }),

  extractLastFrame: (videoUrl: string) =>
    jsonReq<{ asset: AssetItem }>('/api/video/last-frame', {
      method: 'POST',
      body: JSON.stringify({ videoUrl }),
    }),

  trimVideo: (videoUrl: string, startSec: number, endSec: number, name?: string) =>
    jsonReq<{ asset: AssetItem; meta: { duration: number; width: number; height: number } }>('/api/video/trim', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, startSec, endSec, name }),
    }),

  cropVideo: (videoUrl: string, aspect: '9:16' | '16:9' | '1:1' | '21:9', name?: string, position: 'left' | 'center' | 'right' = 'center') =>
    jsonReq<{ asset: AssetItem; meta: { duration: number; width: number; height: number } }>('/api/video/crop', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, aspect, name, position }),
    }),

  extractVideoKeyframes: (videoUrl: string, count = 8) =>
    jsonReq<{ duration: number; width: number; height: number; frames: Array<{ index: number; timeSec: number; filename: string; url: string }> }>('/api/video/keyframes', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, count }),
    }),

  getTtsVoices: () =>
    jsonReq<{
      voices: Array<{ id: string; label: string; lang: string }>;
      engine?: 'edge-tts' | 'sapi';
      engineWarning?: string | null;
    }>('/api/audio/tts/voices'),

  generateTts: (payload: { text: string; voice?: string; rate?: string; pitch?: string; fx?: string; name?: string }) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number }; provider: string }>('/api/audio/tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateTtsBatch: (payload: { lines: Array<string | { text: string; voice?: string }>; voice?: string; rate?: string; pitch?: string; fx?: string; gapSec?: number; name?: string }) =>
    jsonReq<{
      asset: AssetItem;
      peaks: number[];
      meta: { duration: number };
      subtitles: Array<{ id: string; startSec: number; endSec: number; text: string }>;
      provider: string;
    }>('/api/audio/tts/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importBackupZip: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/backup/import-zip', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '归档导入失败');
    return data as { ok: boolean; restoredMedia: number; project: Record<string, unknown> | null };
  },

  reversePromptImage: (imageUrl: string, targetKind: 'video' | 'image' = 'video') =>
    jsonReq<{ prompt: string; provider: string; usedVisionModel: boolean }>('/api/prompt/reverse-image', {
      method: 'POST',
      body: JSON.stringify({ imageUrl, targetKind }),
    }),

  importBackup: (bundle: Record<string, unknown>) =>
    jsonReq<{ ok: boolean; project: Record<string, unknown> | null }>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  exportEditor: (payload: Record<string, unknown>) =>
    jsonReq<{ url: string; asset: AssetItem; filename: string; clipCount: number; meta: { duration: number; width: number; height: number; sizeBytes: number } }>('/api/editor/export', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  /** 大模型写剧本（本地 LLM）：一句话梗概 → 结构化剧本 + 角色/场景/道具 */
  writeScript: (payload: { idea: string; durationSec?: number; styleHint?: string }) =>
    jsonReq<{
      title: string;
      logline: string;
      style: string;
      durationSec: number;
      characters: Array<{ name: string; look: string; role: string }>;
      scenes: Array<{ name: string; look: string }>;
      props: Array<{ name: string; look: string }>;
      beats: Array<{ act: string; summary: string; dialogue: string }>;
      scriptText: string;
      provider: string;
    }>('/api/script/write', { method: 'POST', body: JSON.stringify(payload) }),

  /** 大模型分镜：剧本 → 分镜表 + 资产清单（失败自动回落规则引擎，warning 里带原因） */
  storyboardBreakdown: (payload: { story: string; shotCount?: number; targetDurationSec?: number; plan?: Record<string, unknown> | null; styleHint?: string }) =>
    jsonReq<{
      title: string;
      totalDurationSec: number;
      shotCount: number;
      shots: Array<Record<string, unknown>>;
      clipGroups?: Array<{ id: string; index: number; title: string; shotNumbers: number[]; duration: number; startSec: number }>;
      assets: {
        characters: Array<{ name: string; prompt: string }>;
        scenes: Array<{ name: string; prompt: string }>;
        props: Array<{ name: string; prompt: string }>;
      };
      provider: string;
      mode: 'llm' | 'rules';
      warning?: string;
    }>('/api/script/storyboard', { method: 'POST', body: JSON.stringify(payload) }),

  /** 短剧流水线 · 制作计划（锁项 / 风格锚点 / 资产清单），LLM 不可用时返回规则推导版 */
  pipelinePlan: (payload: { story: string; styleHint?: string; answers?: Record<string, string>; assets?: Record<string, unknown> }) =>
    jsonReq<Record<string, unknown>>('/api/pipeline/plan', { method: 'POST', body: JSON.stringify(payload) }),

  /** 短剧流水线 · 资产锚点（角色 16:9 设定图 / 场景 2×2 四视图 / 道具单物） */
  pipelineAssets: (payload: { story: string; shots: Array<Record<string, unknown>>; plan?: Record<string, unknown> | null; assets?: Record<string, unknown> }) =>
    jsonReq<{
      characters: Array<{ name: string; prompt: string; anchor?: string; voiceHint?: string }>;
      scenes: Array<{ name: string; prompt: string }>;
      props: Array<{ name: string; prompt: string }>;
      provider?: string;
      modeUsed?: string;
      warning?: string;
    }>('/api/pipeline/assets', { method: 'POST', body: JSON.stringify(payload) }),

  /** 本地程序化配乐（一整条 BGM：intro → build-up → climax → outro） */
  musicTrack: (payload: { durationSec: number; mood?: string; prompt?: string; title?: string; seed?: number }) =>
    jsonReq<{
      asset: AssetItem;
      url: string;
      peaks: number[];
      meta: { duration: number };
      mood: string;
      moodLabel: string;
      bpm: number;
      sections: string;
      durationSec: number;
      provider: string;
    }>('/api/audio/music', { method: 'POST', body: JSON.stringify(payload) }),

  /** 按镜头时间轴对齐的配音轨（每句台词对齐所在镜头起点）+ 逐句字幕 */
  voiceTrack: (payload: {
    lines: Array<{ text: string; startSec: number; shotNumber?: number; speaker?: string; character?: string; voice?: string }>;
    totalDurationSec?: number;
    voice?: string;
    voicesByCharacter?: Record<string, string>;
    rate?: string;
    pitch?: string;
    fx?: string;
    name?: string;
  }) =>
    jsonReq<{
      asset: AssetItem;
      url: string;
      peaks: number[];
      meta: { duration: number };
      subtitles: Array<{ id: string; startSec: number; endSec: number; text: string; shotNumber?: number; speaker?: string }>;
      totalDurationSec: number;
      provider: string;
    }>('/api/audio/voice-track', { method: 'POST', body: JSON.stringify(payload) }),

  breakdownScript: (payload: { story: string; targetDurationSec: number; shotCount?: number }) =>
    jsonReq<{ title: string; totalDurationSec: number; shotCount: number; provider: string; shots: Array<Record<string, unknown>> }>('/api/script/breakdown', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importScriptDoc: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/script/import-doc', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '剧本文档解析失败');
    return data as {
      ok: boolean;
      mode: 'storyboard_table' | 'text_script';
      sourceType: string;
      filename: string;
      title: string;
      pageCount: number;
      story: string;
      shots: Array<Record<string, unknown>>;
      totalDurationSec?: number;
      recommendedShotCount?: number;
      recommendedDurationSec?: number;
      summary: string;
    };
  },

  exportScriptDoc: async (
    format: 'xlsx' | 'docx' | 'pdf',
    payload: { title: string; story: string; shots: Array<Record<string, unknown>> }
  ) => {
    const res = await fetch('/api/script/export-doc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, ...payload }),
    });
    if (!res.ok) {
      let msg = '导出失败';
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(payload.title || 'Qiyu_Studio_分镜表').replace(/[<>:"/\\|?*]/g, '_')}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  enhancePrompt: (payload: { prompt: string; kind: 'video' | 'image'; presets?: Record<string, string | undefined>; duration?: number }) =>
    jsonReq<{ enhanced: string; provider: string }>('/api/prompt/enhance', { method: 'POST', body: JSON.stringify(payload) }),

  translatePrompt: (prompt: string) =>
    jsonReq<{ translated: string; direction: string; provider: string }>('/api/prompt/translate', { method: 'POST', body: JSON.stringify({ prompt }) }),

  generatePrompt: (payload: { topic: string; style?: string; shotType?: 'video' | 'image'; extra?: string; skillId?: string }) =>
    jsonReq<{ prompt: string; provider: string; protocol?: string | null; usedSkill: string }>('/api/prompt/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  agentChat: (
    message: string,
    canvasSummary: Record<string, unknown>,
    agentId = 'director',
    history: Array<{ role: 'user' | 'assistant'; text: string }> = []
  ) =>
    jsonReq<{
      reply: string;
      actions: Array<{ type: string; label: string; payload: Record<string, unknown> }>;
      provider?: string;
      mode?: 'orchestrated' | string;
    }>('/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify({ message, canvasSummary, agentId, history }),
    }),
  agentRoles: () =>
    jsonReq<{
      roles: Array<{
        id: string;
        name: string;
        short: string;
        tagline: string;
        desc: string;
        replyLead: string;
        capabilities: string[];
        recommendedSkills?: string[];
        dot: string;
      }>;
    }>('/api/agent/roles'),

  getAssets: (type = 'all') => jsonReq<{ assets: AssetItem[] }>(`/api/assets?type=${encodeURIComponent(type)}`),
  toggleAssetSaved: (id: string, saved?: boolean) =>
    jsonReq<{ asset: AssetItem }>(`/api/assets/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      body: JSON.stringify(saved === undefined ? {} : { saved }),
    }),
  bookmarkAsset: (payload: { name: string; type: 'image' | 'video' | 'audio'; url: string; resolution?: string; duration?: number; prompt?: string }) =>
    jsonReq<{ asset: AssetItem }>('/api/assets/bookmark', { method: 'POST', body: JSON.stringify(payload) }),
  deleteAsset: (id: string) =>
    jsonReq<{ ok: boolean }>(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSkills: () => jsonReq<{ skills: SkillTemplate[] }>('/api/skills'),
  saveSkill: (skill: Partial<SkillTemplate>) => jsonReq<{ skill: SkillTemplate }>('/api/skills', { method: 'POST', body: JSON.stringify(skill) }),
  deleteSkill: (id: string) => jsonReq<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getPromptSkills: () => jsonReq<{ skillsDir: string; skills: PromptSkillItem[] }>('/api/prompt-skills'),
  savePromptSkill: (payload: { filename?: string; name?: string; content: string }) =>
    jsonReq<{ skill: PromptSkillItem }>('/api/prompt-skills', { method: 'POST', body: JSON.stringify(payload) }),
  uploadPromptSkill: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/prompt-skills/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Skill 上传失败');
    return data as { skill: PromptSkillItem };
  },
  importPromptSkills: async (files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f, f.name));
    const res = await fetch('/api/prompt-skills/import', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '批量导入失败');
    return data as {
      imported: Array<{ id: string; filename: string; name: string }>;
      skipped: Array<{ filename: string; reason: string }>;
      count: number;
    };
  },
  deletePromptSkill: (id: string) => jsonReq<{ ok: boolean }>(`/api/prompt-skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getLlmConfig: () => jsonReq<{ config: LlmConfig }>('/api/llm/config'),
  saveLlmConfig: (cfg: Partial<LlmConfig>) =>
    jsonReq<{ config: LlmConfig }>('/api/llm/config', { method: 'POST', body: JSON.stringify(cfg) }),
  localEngineStatus: () =>
    jsonReq<{
      engineInstalled: boolean;
      modelPresent: boolean;
      running: boolean;
      starting: boolean;
      port: number;
      baseUrl: string;
      model: string;
      modelDir: string;
      modelFile: string;
      hint?: string;
      searchedEngineDirs?: string[];
      searchedModelDirs?: string[];
      error: string;
    }>('/api/local-engine/status'),
  localEngineStart: (opts?: { contextSize?: number; gpuLayers?: number }) =>
    jsonReq<{ ok: boolean; error?: string; port?: number; baseUrl?: string; model?: string; status: unknown }>('/api/local-engine/start', {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }),
  localEngineStop: () => jsonReq<{ ok: boolean; status: unknown }>('/api/local-engine/stop', { method: 'POST', body: '{}' }),

  // ---- 模型中心：国内镜像直下 + 多模型切换 ----
  getModels: () =>
    jsonReq<{
      dir: string;
      active: string;
      items: Array<{
        id: string;
        name: string;
        params: string;
        sizeGB: number | null;
        minVram: number | null;
        file: string;
        desc: string;
        tags?: string[];
        installed: boolean;
        localSizeGB: number | null;
        active: boolean;
        download: { status: string; received: number; total: number; percent: number | null; speedMBps: number | null; retried?: number; error: string | null } | null;
      }>;
    }>('/api/models'),
  downloadModel: (id: string) =>
    jsonReq<{ ok: boolean; started?: boolean; already?: boolean }>('/api/models/download', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  activateModel: (id: string) =>
    jsonReq<{ ok: boolean; result?: { ok?: boolean; error?: string }; active?: string }>('/api/models/activate', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  deleteModel: (id: string) => jsonReq<{ ok: boolean }>(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---- 生成模型中心（Wan2.2 等生图/生视频权重，落位到 ComfyUI models 目录） ----
  getGenModels: () =>
    jsonReq<{
      dir: string | null;
      items: Array<{
        id: string;
        name: string;
        desc: string;
        minVram: number | null;
        sizeGB: number;
        files: Array<{ dir: string; file: string; sizeGB: number; installed: boolean }>;
        installed: boolean;
        download: { status: string; received: number; total: number; percent: number | null; speedMBps: number | null; retried?: number; error: string | null } | null;
      }>;
    }>('/api/gen-models'),
  downloadGenModel: (id: string) =>
    jsonReq<{ ok: boolean; started?: boolean; already?: boolean; running?: boolean }>('/api/gen-models/download', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  localLlmModels: () =>
    jsonReq<{ providers: Array<{ id: string; label: string; baseUrl: string; models: string[] }> }>('/api/llm/local-models'),
  testLlmConnection: (cfg?: Partial<LlmConfig>) =>
    jsonReq<{ ok: boolean; provider?: string; latencyMs?: number; sampleReply?: string; error?: string }>('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify(cfg || {}),
    }),
  listProviderModels: (cfg: { baseUrl: string; apiKey?: string; protocol?: 'openai' | 'anthropic' }) =>
    jsonReq<{ models: string[]; url: string }>('/api/llm/models', { method: 'POST', body: JSON.stringify(cfg) }),

  getSystemInfo: () =>
    jsonReq<{
      ok: boolean;
      dataDir: string;
      mediaDir: string;
      exportsDir: string;
      logsDir: string;
      media: { count: number; bytes: number; mb: number };
      exports: { count: number; bytes: number; mb: number };
      assets: number;
      orphan: { count: number; mb: number; files: Array<{ name: string; mb: number }> };
      appVersion: string;
      node: string;
      platform: string;
      uptimeSec: number;
    }>('/api/system/info'),
  getSystemPaths: () =>
    jsonReq<{
      dataDir: string;
      mediaDir: string;
      exportsDir: string;
      envDataDir: string;
      defaultDataDir: string;
      platform: string;
    }>('/api/system/paths'),
  setSystemDataDir: (dataDir: string) =>
    jsonReq<{ ok: boolean; saved: string; current: string; requiresRestart: boolean }>('/api/system/paths', {
      method: 'POST',
      body: JSON.stringify({ dataDir }),
    }),
  /** 运行依赖（ffmpeg / Python / ComfyUI）状态与一键安装 */
  getDepsStatus: () =>
    jsonReq<{
      platform: string;
      depsDir: string;
      comfyUrl: string;
      deps: Array<{
        id: 'ffmpeg' | 'python' | 'comfyui';
        name: string;
        ready: boolean;
        version: string | null;
        path: string | null;
        bundled: boolean;
        detail: string;
      }>;
    }>('/api/deps/status'),
  installDep: (dep: 'ffmpeg' | 'python' | 'comfyui', torchCuda?: boolean) =>
    jsonReq<{ ok: boolean; jobId: string; dep: string }>('/api/deps/install', {
      method: 'POST',
      body: JSON.stringify({ dep, torchCuda: Boolean(torchCuda) }),
    }),
  getDepJob: (jobId: string) =>
    jsonReq<{
      id: string;
      dep: string;
      status: 'running' | 'done' | 'error';
      stage: string;
      percent: number;
      message: string;
      log: string[];
      error: string | null;
      startedAt: string;
      finishedAt: string | null;
    }>(`/api/deps/job/${jobId}`),
  getMcpConfig: () =>
    jsonReq<{ config: { enabled: boolean; transport: 'http' | 'sse'; host: string; port: number; note?: string } }>('/api/mcp/config'),
  saveMcpConfig: (cfg: { enabled?: boolean; transport?: 'http' | 'sse'; host?: string; port?: number; note?: string }) =>
    jsonReq<{ config: { enabled: boolean; transport: 'http' | 'sse'; host: string; port: number; note?: string } }>('/api/mcp/config', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  cleanMediaCache: (files: string[]) =>
    jsonReq<{ deleted: string[]; freedMB: number; remaining: number }>('/api/system/cache/clean', {
      method: 'POST',
      body: JSON.stringify({ files }),
    }),

  getCharacters: () => jsonReq<{ characters: CharacterItem[] }>('/api/characters'),
  saveCharacter: (char: Partial<CharacterItem>) => jsonReq<{ character: CharacterItem }>('/api/characters', { method: 'POST', body: JSON.stringify(char) }),
  deleteCharacter: (id: string) => jsonReq<{ ok: boolean }>(`/api/characters/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getProject: () =>
    jsonReq<{ project: Record<string, unknown> | null; revision: number }>('/api/project'),
  saveProject: (project: Record<string, unknown>, baseRevision?: number) =>
    jsonReq<{ project: Record<string, unknown>; revision: number }>('/api/project', {
      method: 'POST',
      body: JSON.stringify(baseRevision === undefined ? project : { ...project, baseRevision }),
    }),

  getSystemLogs: () => jsonReq<{ logsDir: string; comfyLog: string; studioLog: string }>('/api/system/logs'),
  shutdownStudio: () => jsonReq<{ ok: boolean; message: string }>('/api/system/shutdown', { method: 'POST' }),
  uploadLora: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/loras/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'LoRA 上传失败');
    return data as { ok: boolean; loraName: string; filename: string; sizeGB: number; lorasDir: string; availableLoras: string[] };
  },

  getCustomWorkflows: () => jsonReq<{ workflows: CustomWorkflowItem[] }>('/api/custom-workflows'),
  analyzeCustomWorkflow: (promptGraph: unknown) =>
    jsonReq<{
      ok: boolean;
      convertedFromUi?: boolean;
      missingNodes?: string[];
      promptGraph?: unknown;
      analysis: CustomWorkflowAnalysis;
    }>('/api/custom-workflows/analyze', {
      method: 'POST',
      body: JSON.stringify({ promptGraph }),
    }),
  saveCustomWorkflow: (payload: {
    id?: string;
    kind: 'image' | 'video';
    label: string;
    tag?: string;
    desc?: string;
    defaultSteps?: number;
    mappings?: CustomWorkflowMappings;
    promptGraph?: unknown;
  }) =>
    jsonReq<{ ok: boolean; workflow: CustomWorkflowItem; workflows: CustomWorkflowItem[] }>('/api/custom-workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteCustomWorkflow: (id: string) =>
    jsonReq<{ ok: boolean; workflows: CustomWorkflowItem[] }>(`/api/custom-workflows/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  importCustomWorkflowPack: (pack: unknown) =>
    jsonReq<{ ok: boolean; count: number; imported: CustomWorkflowItem[]; workflows: CustomWorkflowItem[] }>(
      '/api/custom-workflows/import-pack',
      {
        method: 'POST',
        body: JSON.stringify({ pack }),
      }
    ),
  inspectCustomWorkflowDeps: (id: string) =>
    jsonReq<{ ok: boolean; report: WorkflowDepsReport }>(`/api/custom-workflows/${encodeURIComponent(id)}/deps`),
  installCustomWorkflowPlugins: (repoUrls: string[]) =>
    jsonReq<{ ok: boolean; results: Array<{ repoUrl: string; repoName: string; status: string; message: string }> }>(
      '/api/custom-workflows/install-plugins',
      {
        method: 'POST',
        body: JSON.stringify({ repoUrls }),
      }
    ),
  downloadCustomWorkflowModel: (payload: { url: string; filename: string; targetDir: string }) =>
    jsonReq<{ ok: boolean; filename: string; destPath: string; sizeMB: number }>(
      '/api/custom-workflows/download-model',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  uploadCustomWorkflowModel: async (file: File, targetDir: string, filename: string) => {
    const form = new FormData();
    form.append('file', file);
    const qs = new URLSearchParams({ targetDir, filename });
    const res = await fetch(`/api/custom-workflows/upload-model?${qs.toString()}`, {
      method: 'POST',
      body: form,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '模型权重归位失败');
    return data as { ok: boolean; filename: string; destPath: string; sizeMB: number };
  },

  getComfyEndpoints: () => jsonReq<ComfyStatus>('/api/comfy/endpoints'),
  testComfyEndpoint: (payload: {
    url: string;
    authType?: 'none' | 'bearer' | 'basic' | 'header';
    authToken?: string;
    customHeaderName?: string;
  }) =>
    jsonReq<{ ok: boolean; latencyMs?: number; url?: string; remoteGpu?: RemoteGpuInfo | null; unetCount?: number; error?: string }>(
      '/api/comfy/endpoints/test',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  saveComfyProfile: (payload: Partial<ComfyEndpointProfile> & { activate?: boolean }) =>
    jsonReq<{ ok: boolean; profile: ComfyEndpointProfile; state: ComfyStatus }>('/api/comfy/endpoints/profile', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  activateComfyProfile: (id: string) =>
    jsonReq<{ ok: boolean; state: ComfyStatus }>('/api/comfy/endpoints/activate', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  deleteComfyProfile: (id: string) =>
    jsonReq<{ ok: boolean; state: ComfyStatus }>(`/api/comfy/endpoints/profile/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
