import { create } from 'zustand';
import type {
  AssetItem,
  CanvasEdge,
  CanvasNode,
  CanvasTabPage,
  CharacterItem,
  ComfyStatus,
  CustomWorkflowItem,
  HardwareInfo,
  LlmConfig,
  NodeGroup,
  NodeKind,
  ProductionPlan,
  PromptSkillItem,
  QueueJobItem,
  ScriptAssets,
  ScriptSegment,
  ScriptShot,
  SkillTemplate,
  StoryboardData,
  TimelineAudioTrack,
  TimelineClip,
} from '../types/canvas';
import { NODE_DEFAULTS, VIDEO_MODEL_PRESETS, IMAGE_MODEL_PRESETS } from '../data/presets';
import { api } from '../services/api';
import {
  buildSubtitlesFromShots,
  ensureStyleLock,
  planFilmSegments,
  segmentNodeTitle,
  summarizeClipGroups,
  type FilmSegment,
} from '../utils/dramaCompiler';

/** 设置页七个分区（对齐 LibTV 的信息架构） */
export type SettingsSection = 'general' | 'models' | 'agent' | 'canvas' | 'cache' | 'notification' | 'about';
/** 「模型」分区内的二级页签 */
export type SettingsModelsTab = 'llm' | 'engine' | 'hardware';

let idSeq = 1;
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${idSeq++}`;

/** 预设自带的推荐步数：节点的 advanced.steps 默认 20 会把 turbo 预设拖成满血速度 */
const presetSteps = (presetId?: string): number | undefined => {
  if (!presetId) return undefined;
  const all = [...VIDEO_MODEL_PRESETS, ...IMAGE_MODEL_PRESETS] as Array<{ id: string; steps?: number }>;
  return all.find((p) => p.id === presetId)?.steps;
};

/**
 * 预设推荐的 cfg / shift 回退。
 * 之前前端把 cfg 写死 1.0、shiftVideo 写死 12.0，导致 wan22-14b-quality（官方 cfg4/shift8）
 * 实际以 cfg1/shift12 出片——低 CFG + 错误 shift 是「画面近乎静帧、人物木桩」的直接原因之一。
 * 节点显式设置过（advanced 里有值）仍以节点为准，这里只补预设缺省。
 */
const PRESET_SAMPLING: Record<string, { cfg: number; shiftVideo: number; shiftAudio: number }> = {
  'wan22-14b-fast': { cfg: 1.0, shiftVideo: 5.0, shiftAudio: 3.0 },
  'wan22-14b-quality': { cfg: 4.0, shiftVideo: 8.0, shiftAudio: 3.0 },
  'wan22-5b': { cfg: 5.0, shiftVideo: 8.0, shiftAudio: 3.0 },
  // H3 官方默认：video shift 12 / audio shift 3，cfg 走 turbo 蒸馏档 1.0
  'h3-cinema-pro': { cfg: 1.0, shiftVideo: 12.0, shiftAudio: 3.0 },
  'h3-fl2va-quality20': { cfg: 1.0, shiftVideo: 12.0, shiftAudio: 3.0 },
  'h3-ref2va-turbo4': { cfg: 1.0, shiftVideo: 12.0, shiftAudio: 3.0 },
  'h3-fl2va-turbo8': { cfg: 1.0, shiftVideo: 12.0, shiftAudio: 3.0 },
};

const presetSampling = (presetId?: string | null) =>
  (presetId && PRESET_SAMPLING[presetId]) || null;

export type ToolMode = 'select' | 'connect';
export type SidebarTab = null | 'nodes' | 'plaza' | 'assets' | 'add' | 'tools' | 'workflows' | 'cloud';

interface ToastMsg {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

interface HistorySnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
}

interface StudioState {
  projectName: string;
  canvases: CanvasTabPage[];
  activeCanvasId: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
  selectedNodeIds: string[];
  selectedEdgeId: string | null;
  historyPast: HistorySnapshot[];
  historyFuture: HistorySnapshot[];
  saveStatus: 'saved' | 'saving' | 'unsaved';
  /** 服务端项目版本号（乐观锁），保存时回传以拒绝旧状态覆盖 */
  projectRevision: number;

  // Viewport transform
  panX: number;
  panY: number;
  zoom: number;
  toolMode: ToolMode;
  snapToGrid: boolean;
  showGrid: boolean;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  setTheme: (theme: 'dark' | 'light') => void;

  // Sidebar, Editor Dock, Overlays & modals
  activeSidebarTab: SidebarTab;
  sidebarExpanded: boolean;
  editorDockOpen: boolean;
  queueDrawerOpen: boolean;
  minimapOpen: boolean;
  videoToolsModal: { open: boolean; initialTab: 'keyframes' | 'trim' | 'crop'; videoUrl?: string };
  compareModal: { beforeUrl: string; afterUrl: string; title: string; mediaType?: 'image' | 'video' } | null;
  agentAttachedNodeIds: string[];
  agentAttachedAssets: AssetItem[];
  expandedPanelNodeId: string | null;
  agentOpen: boolean;
  assetModalOpen: boolean;
  assetModalMode: 'history' | 'characters';
  assetModalCallbackNodeId: string | null;
  hardwareModalOpen: boolean;

  // Server data
  hardware: HardwareInfo | null;
  comfy: ComfyStatus;
  assets: AssetItem[];
  characters: CharacterItem[];
  skills: SkillTemplate[];
  promptSkills: PromptSkillItem[];
  customWorkflows: CustomWorkflowItem[];
  skillsDir: string;
  llmConfig: LlmConfig | null;
  queueJobs: QueueJobItem[];
  toasts: ToastMsg[];

  // Actions
  pushToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  bootstrap: () => Promise<void>;
  refreshHardware: () => Promise<void>;
  refreshComfy: () => Promise<void>;
  refreshAssets: () => Promise<void>;
  refreshCharacters: () => Promise<void>;
  refreshSkills: () => Promise<void>;
  refreshPromptSkills: () => Promise<void>;
  refreshCustomWorkflows: () => Promise<void>;
  refreshQueue: () => Promise<void>;
  saveLlmConfig: (patch: Partial<LlmConfig>) => Promise<void>;

  setProjectName: (name: string) => void;
  switchCanvas: (canvasId: string) => void;
  createCanvas: () => void;
  deleteCanvas: (canvasId: string) => void;
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setSidebarExpanded: (expanded: boolean) => void;
  setEditorDockOpen: (open: boolean) => void;
  setQueueDrawerOpen: (open: boolean) => void;
  toggleMinimap: () => void;
  openVideoToolsModal: (tab?: 'keyframes' | 'trim' | 'crop', videoUrl?: string) => void;
  closeVideoToolsModal: () => void;
  openCompareModal: (payload: { beforeUrl: string; afterUrl: string; title: string; mediaType?: 'image' | 'video' }) => void;
  closeCompareModal: () => void;
  runSelectedChain: (ids: string[]) => Promise<void>;
  setViewport: (panX: number, panY: number, zoom: number) => void;
  setZoom: (zoom: number, centerX?: number, centerY?: number) => void;
  fitView: (vw: number, vh: number) => void;
  focusNode: (id: string) => void;
  setToolMode: (mode: ToolMode) => void;
  toggleSnapGrid: () => void;

  addNode: (kind: NodeKind, x: number, y: number, overrides?: Partial<CanvasNode>) => CanvasNode;
  updateNode: (id: string, patch: Partial<CanvasNode>) => void;
  moveNodes: (ids: string[], dx: number, dy: number) => void;
  duplicateNodes: (ids: string[]) => void;
  alignSelected: (mode: 'left' | 'top' | 'centerX' | 'row' | 'grid') => void;
  deleteSelected: () => void;
  deleteNodeById: (id: string) => void;
  /** 把超长的视频节点按模型/质量建议时长一键拆成多个串行节点（继承连线与参数） */
  splitVideoNode: (nodeId: string, segSec?: number) => number;
  selectNodes: (ids: string[]) => void;
  selectEdge: (id: string | null) => void;
  addEdge: (sourceId: string, targetId: string, role?: CanvasEdge['role'], label?: string) => void;
  deleteEdge: (id: string) => void;
  groupSelected: () => void;
  ungroupSelected: () => void;
  autoLayout: () => void;

  attachNodesToAgent: (ids: string[]) => void;
  attachAssetToAgent: (asset: AssetItem) => void;
  removeAttachedAsset: (id: string) => void;
  clearAgentAttachments: () => void;
  sendSelectedToEditor: (ids: string[], openFull?: boolean) => void;
  saveSelectionAsSkill: (name: string, ids: string[]) => Promise<void>;
  instantiateSkill: (skill: SkillTemplate) => void;

  spawnStoryboardPipeline: (story: string, shots: ScriptShot[], originNodeId?: string) => void;
  /** 在画布生成分镜表节点；若该脚本节点已有分镜表节点则同步更新并选中 */
  spawnStoryboardNode: (payload: {
    shots?: ScriptShot[];
    story?: string;
    sourceNodeId?: string;
    title?: string;
    x?: number;
    y?: number;
  }) => CanvasNode;
  /** 把某个剧本节点的全部资产图（按标题匹配 角色/场景/道具 · 名字）一次性提交生成；可限定只提交本次新建的节点 */
  generateAssetImages: (scriptNodeId: string, targetNodeIds?: string[]) => Promise<number>;
  /** 生成全部镜头：chain=true 走串行链路（上一镜末帧=下一镜首帧），否则并行；可限定只提交本次新建的节点 */
  generateShotVideos: (scriptNodeId: string, linkMode: 'ref' | 'chain', targetNodeIds?: string[]) => Promise<number>;
  /** 带资产的故事板流水线：剧本节点 + 角色/场景/道具图节点 + 每段视频（镜组/单镜）+ 剪辑器；返回本次新建的节点 id */
  spawnAssetPipeline: (payload: {
    story: string;
    shots: ScriptShot[];
    assets: ScriptAssets;
    title?: string;
    originNodeId?: string;
    /** ref=多图参考保持一致；chain=承接上一段结尾状态 */
    linkMode?: 'ref' | 'chain';
    /** 资产生图模型（本地），默认 h3-image-int8 */
    assetModelPreset?: string;
    /** 分镜视频模型（本地），默认 h3-cinema-pro */
    videoModelPreset?: string;
  }) => {
    scriptNodeId: string;
    assetNodeIds: string[];
    videoNodeIds: string[];
    editorNodeId: string;
    segments: ScriptSegment[];
    nativeAudio: boolean;
    videoCount: number;
  };
  /** 短剧流水线运行状态（一键成片时的阶段进度） */
  pipelineRun: { running: boolean; stage: string; step: number; total: number; message: string } | null;
  /** 生成「配音」节点：按镜头时间轴对齐台词，输出配音轨 + 字幕 */
  generateVoiceTrack: (scriptNodeId: string, opts?: { voice?: string; fx?: string }) => Promise<string | null>;
  /** 生成「配乐」节点：一整条 BGM（intro → build-up → climax → outro） */
  generateMusicTrack: (scriptNodeId: string, opts?: { mood?: string; prompt?: string }) => Promise<string | null>;
  /** 按时间轴合并视频段 + 配音/原生音轨 + 配乐 → 导出成片并在画布生成「成片」节点 */
  assembleFinalFilm: (scriptNodeId: string, opts?: { editorNodeId?: string }) => Promise<string | null>;
  /** 一键成片：剧本 → 制作计划 → 分镜 → 资产锚点 → 资产图 → 分段视频 → 配音配乐 → 成片（全部落画布节点） */
  runAutoFilm: (payload: {
    scriptNodeId?: string;
    story: string;
    styleHint?: string;
    shotCount?: number;
    targetDurationSec?: number;
    linkMode?: 'ref' | 'chain';
    voice?: string;
    skipVideo?: boolean;
    /** 本地资产生图模型，默认 h3-image-int8 */
    assetModelPreset?: string;
    /** 本地视频模型：h3-*（带原生音轨 5–15s）或 wan22-*（无音轨 5s） */
    videoModelPreset?: string;
  }) => Promise<{ ok: boolean; scriptNodeId?: string; finalNodeId?: string | null; message: string }>;
  setExpandedPanelNode: (id: string | null) => void;
  setAgentOpen: (open: boolean) => void;
  openAssetModal: (mode: 'history' | 'characters', targetNodeId?: string | null) => void;
  closeAssetModal: () => void;
  setHardwareModalOpen: (open: boolean, tab?: SettingsSection | 'engine' | 'check' | 'llm') => void;
  hardwareModalTab: SettingsSection;
  settingsSubTab: SettingsModelsTab;
  setSettingsSubTab: (t: SettingsModelsTab) => void;
  clearCanvas: () => void;
  saveToServer: () => Promise<void>;
}

function createInitialNode(kind: NodeKind, x: number, y: number, existingNodes: CanvasNode[], overrides?: Partial<CanvasNode>): CanvasNode {
  const def = NODE_DEFAULTS[kind];
  const sameCount = existingNodes.filter((n) => n.kind === kind).length + 1;
  const base: CanvasNode = {
    id: uid(kind),
    kind,
    title: `${def.title} ${sameCount}`,
    x: Math.round(x),
    y: Math.round(y),
    width: def.width,
    height: def.height,
    status: 'idle',
    progress: 0,
    presets: {},
    advanced: {
      steps: 20,
      cfg: 1.0,
      seed: Math.floor(Math.random() * 99999999),
      seedLocked: false,
      shiftVideo: 12.0,
      shiftAudio: 3.0,
      loraName: '',
      loraStrength: 1.0,
      latentUpscale: false,
      upscaleTarget: '768P',
      upscaleScale: 2,
      kandinskyCreativity: 4,
      seedvrColorCorrection: 'none',
      autoFreeVram: true,
    },
  };

  if (kind === 'video') {
    base.modelPreset = 'h3-cinema-pro';
    base.videoMode = 't2v';
    base.aspect = '16:9';
    base.resolutionTier = '768P';
    base.clipDuration = 5;
    base.batchCount = 1;
    base.nativeAudio = true;
    base.prompt = '';
  } else if (kind === 'image') {
    base.modelPreset = 'moss-sft-int8';
    base.imageMode = 't2i';
    base.aspect = '16:9';
    base.resolutionTier = '1K';
    base.batchCount = 1;
    base.prompt = '';
    base.advanced!.steps = 24;
    base.advanced!.cfg = 3.0;
    base.advanced!.loraName = '';
  } else if (kind === 'text') {
    base.text = '';
  } else if (kind === 'skill') {
    base.skillData = {
      name: '未选择 Skill（点击上传或选择）',
      description: '上传 .md/.txt/.json 技能文件并连线到文生图/图生图/视频节点，直接增强最终生成效果',
      rawContent: '',
      strength: 1.0,
      enabled: true,
      useLlmRewrite: true,
    };
  } else if (kind === 'lora') {
    base.loraData = {
      loraName: '',
      strength: 0.85,
      triggerWord: '',
      enabled: true,
    };
  } else if (kind === 'script') {
    base.scriptData = {
      story: '',
      targetDurationSec: 30,
      shotCount: 6,
      shots: [],
    };
  } else if (kind === 'storyboard') {
    base.storyboardData = {
      shots: [],
      story: '',
      layout: 'screenplay',
      linked: true,
      updatedAt: new Date().toISOString(),
    };
  } else if (kind === 'script_legacy') {
    base.text = '场景 1 · 雨夜旧城天台\n主角站在霓虹广告牌前，收起手中的旧胶片盒，回身望向远方来车。\n[声音] 细雨敲打铁皮棚，远处低沉雷声与电子合成器铺底。';
  } else if (kind === 'director') {
    base.directorData = {
      cameraAzimuth: 28,
      cameraElevation: 16,
      cameraDistance: 5.2,
      targetX: 0,
      targetY: 1.05,
      targetZ: 0,
      fov: 38,
      cameraMotion: 'push_in',
      lightingPreset: 'noir_cyan',
      renderStyle: 'studio',
      actors: [
        { id: 'a1', name: '骨骼角色 A', color: '#38bdf8', x: -0.75, y: 0, z: 0.15, rotationY: 18, scale: 1.0, posePreset: 'hero_stand', boneRotations: {} },
        { id: 'a2', name: '骨骼角色 B', color: '#f59e0b', x: 0.85, y: 0, z: -0.35, rotationY: -28, scale: 1.02, posePreset: 'a_pose', boneRotations: {} },
      ],
    };
  } else if (kind === 'editor') {
    base.editorData = {
      projectTitle: 'MiniMax_H3_长视频成片',
      exportResolution: '1280x720',
      fps: 24,
      clips: [],
      audioTracks: [],
    };
  } else if (kind === 'audio') {
    base.audioData = {
      url: '',
      name: '未加载音轨',
      duration: 0,
      sampleRate: 32000,
      channels: 2,
      peaks: [],
      trimStart: 0,
      trimEnd: 0,
      volumeDb: 0,
    };
  }

  const node = { ...base, ...overrides };
  const sampling = kind === 'video' ? presetSampling(node.modelPreset) : null;
  if (sampling && node.advanced && !overrides?.advanced) {
    node.advanced = { ...node.advanced, ...sampling };
  }
  return node;
}

let wsRef: WebSocket | null = null;
type RemoteProject = {
  projectName?: string;
  activeCanvasId?: string;
  canvases?: CanvasTabPage[];
  nodes?: CanvasNode[];
  edges?: CanvasEdge[];
  groups?: NodeGroup[];
};

let autoSaveTimer: number | null = null;
let isBootstrapped = false;
const pendingSubmitNodeIds = new Set<string>();

export function setNodesSubmitting(ids: string[], submitting: boolean) {
  for (const id of ids) {
    if (submitting) pendingSubmitNodeIds.add(id);
    else pendingSubmitNodeIds.delete(id);
  }
}

function applyCompletedJobToNode(n: CanvasNode, job: QueueJobItem): CanvasNode {
  return {
    ...n,
    status: 'completed',
    progress: 100,
    statusMessage: '本地渲染完成',
    activeJobId: null,
    mediaUrl: job.result?.url || n.mediaUrl,
    sourceMediaUrl: job.result?.sourceMediaUrl || n.sourceMediaUrl,
    lastFrameUrl: job.result?.lastFrameUrl || n.lastFrameUrl,
    duration: job.result?.mediaMeta?.duration || job.result?.meta?.durationSec || n.duration,
    resolution: job.result?.mediaMeta?.width
      ? `${job.result.mediaMeta.width}×${job.result.mediaMeta.height}`
      : job.result?.meta?.width && job.result?.meta?.height
        ? `${job.result.meta.width}×${job.result.meta.height}`
        : n.resolution,
  };
}

function reconcileNodeList(
  nodes: CanvasNode[],
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null
): { nodes: CanvasNode[]; changed: boolean; newlyCompleted: number } {
  if (!nodes.length || (!jobs.length && !forceJob)) {
    return { nodes, changed: false, newlyCompleted: 0 };
  }

  const jobById = new Map<string, QueueJobItem>();
  const latestJobByNodeId = new Map<string, QueueJobItem>();

  const registerJob = (j: QueueJobItem) => {
    if (!j || !j.id) return;
    jobById.set(j.id, j);
    if (!j.nodeId) return;
    const prev = latestJobByNodeId.get(j.nodeId);
    if (!prev || (j.createdAt || '') >= (prev.createdAt || '')) {
      latestJobByNodeId.set(j.nodeId, j);
    }
  };

  for (const j of jobs) registerJob(j);
  if (forceJob) registerJob(forceJob);

  let changed = false;
  let newlyCompleted = 0;

  const nextNodes: CanvasNode[] = nodes.map((n): CanvasNode => {
    if (pendingSubmitNodeIds.has(n.id)) return n;

    const isPendingOnCanvas = n.status === 'queued' || n.status === 'running' || Boolean(n.activeJobId);
    const isForcedTarget = Boolean(forceJob && forceJob.nodeId === n.id);
    if (!isPendingOnCanvas && !isForcedTarget) return n;

    let job: QueueJobItem | undefined;
    if (isForcedTarget && forceJob) {
      job = forceJob;
    } else if (n.activeJobId) {
      const exact = jobById.get(n.activeJobId);
      const latest = latestJobByNodeId.get(n.id);
      if (exact && latest && latest.id !== exact.id && (latest.createdAt || '') > (exact.createdAt || '')) {
        job = latest;
      } else {
        job = exact || latest;
      }
    } else {
      job = latestJobByNodeId.get(n.id);
    }

    if (!job) return n;

    if (job.status === 'completed') {
      const updated = applyCompletedJobToNode(n, job);
      if (
        n.status !== 'completed' ||
        n.mediaUrl !== updated.mediaUrl ||
        n.lastFrameUrl !== updated.lastFrameUrl ||
        n.activeJobId
      ) {
        changed = true;
        if (n.status !== 'completed') newlyCompleted += 1;
        return updated;
      }
      return n;
    }

    if (job.status === 'failed') {
      const errMsg = job.error || job.message || '生成失败';
      if (n.status !== 'failed' || n.statusMessage !== errMsg || n.activeJobId) {
        changed = true;
        return { ...n, status: 'failed', progress: 0, statusMessage: errMsg, activeJobId: null };
      }
      return n;
    }

    if (job.status === 'cancelled') {
      const nextStatus: CanvasNode['status'] = n.mediaUrl ? 'completed' : 'idle';
      const nextProgress = n.mediaUrl ? 100 : 0;
      if (n.status !== nextStatus || n.progress !== nextProgress || n.statusMessage !== '' || n.activeJobId) {
        changed = true;
        return { ...n, status: nextStatus, progress: nextProgress, statusMessage: '', activeJobId: null };
      }
      return n;
    }

    if (job.status === 'paused_recovery') {
      const msg = job.message || '上次服务重启中断，请在队列顶部恢复';
      if (n.status !== 'idle' || n.statusMessage !== msg || n.activeJobId !== job.id) {
        changed = true;
        return { ...n, status: 'idle', progress: 0, statusMessage: msg, activeJobId: job.id };
      }
      return n;
    }

    if (job.status === 'running') {
      const nextProgress =
        n.status === 'running' ? Math.max(n.progress || 0, job.progress || 0) : job.progress || 5;
      const nextMsg = job.message || n.statusMessage;
      if (
        n.status !== 'running' ||
        n.progress !== nextProgress ||
        n.statusMessage !== nextMsg ||
        n.activeJobId !== job.id
      ) {
        changed = true;
        return { ...n, status: 'running', progress: nextProgress, statusMessage: nextMsg, activeJobId: job.id };
      }
      return n;
    }

    if (job.status === 'queued') {
      const nextMsg = job.message || n.statusMessage;
      const nextProgress = job.progress || n.progress || 0;
      if (n.status !== 'queued' || n.statusMessage !== nextMsg || n.activeJobId !== job.id) {
        changed = true;
        return { ...n, status: 'queued', progress: nextProgress, statusMessage: nextMsg, activeJobId: job.id };
      }
      return n;
    }

    return n;
  });

  return { nodes: changed ? nextNodes : nodes, changed, newlyCompleted };
}

function reconcileAllCanvases(
  nodes: CanvasNode[],
  canvases: CanvasTabPage[],
  activeCanvasId: string,
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null
): { nodes: CanvasNode[]; canvases: CanvasTabPage[]; changed: boolean; newlyCompleted: number } {
  const activeRes = reconcileNodeList(nodes, jobs, forceJob);
  let anyChanged = activeRes.changed;
  let totalCompleted = activeRes.newlyCompleted;

  let canvasesChanged = false;
  const nextCanvases = canvases.map((c) => {
    if (c.id === activeCanvasId) {
      if (activeRes.changed) {
        canvasesChanged = true;
        return { ...c, nodes: activeRes.nodes };
      }
      return c;
    }
    const r = reconcileNodeList(c.nodes || [], jobs, forceJob);
    if (r.changed) {
      canvasesChanged = true;
      anyChanged = true;
      totalCompleted += r.newlyCompleted;
      return { ...c, nodes: r.nodes };
    }
    return c;
  });

  return {
    nodes: activeRes.nodes,
    canvases: canvasesChanged ? nextCanvases : canvases,
    changed: anyChanged,
    newlyCompleted: totalCompleted,
  };
}

function hasAnyPendingNodes(nodes: CanvasNode[], canvases: CanvasTabPage[], activeCanvasId: string): boolean {
  if (nodes.some((n) => n.status === 'queued' || n.status === 'running')) return true;
  for (const c of canvases) {
    if (c.id === activeCanvasId) continue;
    if ((c.nodes || []).some((n) => n.status === 'queued' || n.status === 'running')) return true;
  }
  return false;
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 轮询队列直到指定节点全部结束（completed / failed），返回最终节点列表 */
async function waitForNodesSettled(
  get: () => StudioState,
  ids: string[],
  onTick?: (done: number, total: number) => void,
  timeoutMs = 45 * 60 * 1000
): Promise<CanvasNode[]> {
  if (!ids.length) return [];
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await get()
      .refreshQueue()
      .catch(() => undefined);
    const nodes = get().nodes.filter((n) => ids.includes(n.id));
    const done = nodes.filter((n) => n.status === 'completed' || n.status === 'failed').length;
    onTick?.(done, ids.length);
    if (done >= ids.length) return nodes;
    await sleepMs(3500);
  }
  return get().nodes.filter((n) => ids.includes(n.id));
}

/** 从分镜里提取可配音台词；按实际视频段（segments）起点对齐（没有 segments 时按镜头累计时长） */
function clientVoiceLines(shots: ScriptShot[], segments?: ScriptSegment[]) {
  const ordered = [...shots].sort((a, b) => a.shotNumber - b.shotNumber);
  const startByShot = new Map<number, number>();
  let totalSec = 0;
  if (segments?.length) {
    for (const seg of segments) {
      let cursor = Number(seg.startSec) || 0;
      for (const s of ordered.filter((x) => seg.shotNumbers.includes(x.shotNumber))) {
        startByShot.set(s.shotNumber, cursor);
        cursor += Math.max(1, Math.min(15, Number(s.duration) || 5));
      }
      totalSec = Math.max(totalSec, Number(seg.startSec) + Number(seg.duration));
    }
  } else {
    let cursor = 0;
    for (const s of ordered) {
      startByShot.set(s.shotNumber, cursor);
      cursor += Math.max(1, Math.min(15, Number(s.duration) || 5));
    }
    totalSec = cursor;
  }
  const lines: Array<{ text: string; startSec: number; shotNumber?: number; speaker?: string; character?: string }> = [];
  for (const s of ordered) {
    const dur = Math.max(1, Math.min(15, Number(s.duration) || 5));
    const raw = String((s.dialogue && s.dialogue !== '无' ? s.dialogue : s.dialogueAudio) || '').trim();
    const text = raw
      .split(/\n+/)
      .map((l) => l.replace(/^[^：:]{1,12}[：:]\s*/, '').trim())
      .filter((l) => l && l !== '无' && !/^(环境|音效|配乐|sfx|music)/i.test(l))
      .join(' ');
    if (text) {
      const speaker = (raw.match(/^([^：:]{1,12})[：:]/) || [])[1] || '';
      lines.push({
        text,
        startSec: Number(((startByShot.get(s.shotNumber) ?? 0) + 0.2).toFixed(2)),
        shotNumber: s.shotNumber,
        speaker: speaker.trim(),
        character: (s.characters && s.characters[0]) || s.character || '',
      });
    }
    void dur;
  }
  return { lines, totalSec: Number(totalSec.toFixed(2)) };
}

/** 画布阶段分组：按 id 合并成员节点（流水线铺完后的可视化分区，参考 LibTV 分组排版） */
function mergeStageGroup(
  get: () => StudioState,
  set: (partial: Partial<StudioState>) => void,
  id: string,
  title: string,
  nodeIds: string[],
  color: string
) {
  if (!nodeIds.length) return;
  const { groups, nodes } = get();
  const existing = groups.find((g) => g.id === id);
  const merged = Array.from(new Set([...(existing?.nodeIds || []), ...nodeIds]));
  const nextGroups = existing
    ? groups.map((g) => (g.id === id ? { ...g, title, nodeIds: merged } : g))
    : [...groups, { id, title, nodeIds: merged, color }];
  const idSet = new Set(nodeIds);
  set({
    groups: nextGroups,
    nodes: nodes.map((n) => (idSet.has(n.id) ? { ...n, groupId: id } : n)),
  });
}

/** 当前画布上与某个剧本节点相关的视频镜头节点（旧数据兜底：按「镜头 N ·」标题配对） */
function collectShotVideoNodes(nodes: CanvasNode[], shots: ScriptShot[]) {
  return [...shots]
    .sort((a, b) => a.shotNumber - b.shotNumber)
    .map((shot) => ({
      shot,
      node: nodes.find((n) => n.kind === 'video' && n.title.startsWith(`镜头 ${shot.shotNumber} ·`)),
    }))
    .filter((x): x is { shot: ScriptShot; node: CanvasNode } => Boolean(x.node && x.node.mediaUrl));
}

/** 按 scriptData.segments 顺序取视频段节点（每段 = 一次视频生成）；旧数据无 segments 时返回 null */
function collectSegmentVideoNodes(nodes: CanvasNode[], scriptNode?: CanvasNode) {
  const segments = scriptNode?.scriptData?.segments || [];
  if (!segments.length) return null;
  return segments
    .map((seg) => ({ seg, node: nodes.find((n) => n.id === seg.nodeId) }))
    .filter((x): x is { seg: ScriptSegment; node: CanvasNode } => Boolean(x.node && x.node.mediaUrl));
}

/** 把视频段 + 配音/配乐节点组装成编辑器时间轴 */
function buildEditorTimeline(get: () => StudioState, scriptNodeId: string) {
  const state = get();
  const scriptNode = state.nodes.find((n) => n.id === scriptNodeId);
  const sd = scriptNode?.scriptData;
  const shots = sd?.shots || [];
  const plan = sd?.productionPlan;
  const title = (plan?.title || scriptNode?.title || '未命名短片').replace(/^剧本\s*[·-]\s*/, '');

  const segPairs = collectSegmentVideoNodes(state.nodes, scriptNode);
  let clips: TimelineClip[];
  if (segPairs) {
    clips = segPairs.map(({ seg, node }) => {
      const dur = Number(node.duration || seg.duration || 5);
      return {
        id: `clip-${node.id}`,
        sourceNodeId: node.id,
        title: `镜组 ${seg.index} · ${seg.title}`,
        url: node.mediaUrl as string,
        duration: dur,
        trimStart: 0,
        trimEnd: dur,
        speed: 1,
        fadeIn: 0,
        fadeOut: 0,
        nativeVolume: 1,
        muteNative: false,
      };
    });
  } else {
    clips = collectShotVideoNodes(state.nodes, shots).map(({ shot, node }) => {
      const dur = Number(node.duration || shot.duration || 5);
      return {
        id: `clip-${node.id}`,
        sourceNodeId: node.id,
        title: `镜头 ${shot.shotNumber} · ${shot.arc}`,
        url: node.mediaUrl as string,
        duration: dur,
        trimStart: 0,
        trimEnd: dur,
        speed: 1,
        fadeIn: 0,
        fadeOut: 0,
        nativeVolume: 1,
        muteNative: false,
      };
    });
  }

  const audioTracks: TimelineAudioTrack[] = [];
  const voiceNode =
    (sd?.voiceNodeId ? state.nodes.find((n) => n.id === sd.voiceNodeId) : undefined) ||
    state.nodes.find((n) => n.kind === 'audio' && n.audioData?.role === 'voice' && n.audioData?.url);
  if (voiceNode?.audioData?.url) {
    audioTracks.push({
      id: `voice-${voiceNode.id}`,
      kind: 'voiceover',
      title: voiceNode.title,
      url: voiceNode.audioData.url,
      startTime: 0,
      duration: voiceNode.audioData.duration || 0,
      volume: 0.95,
      muted: false,
    });
  }
  const musicNode =
    (sd?.bgmNodeId ? state.nodes.find((n) => n.id === sd.bgmNodeId) : undefined) ||
    state.nodes.find((n) => n.kind === 'audio' && n.audioData?.role === 'music' && n.audioData?.url);
  if (musicNode?.audioData?.url && plan?.meta?.bgmPolicy !== 'off') {
    audioTracks.push({
      id: `bgm-${musicNode.id}`,
      kind: 'bgm',
      title: musicNode.title,
      url: musicNode.audioData.url,
      startTime: 0,
      duration: musicNode.audioData.duration || 0,
      // BGM 比对白低约 10dB（0.32 ≈ -10dB）
      volume: 0.32,
      muted: false,
    });
  }

  let subtitles = (sd?.subtitles || []).filter((s) => String(s.text || '').trim());
  if (!subtitles.length && shots.length) {
    // 原生音轨模型不跑 TTS 时，时间轴仍按分镜台词生成字幕
    const segShots = (sd?.segments || []).map((seg) => ({
      startSec: seg.startSec,
      shots: shots.filter((s) => seg.shotNumbers.includes(s.shotNumber)),
    }));
    subtitles = buildSubtitlesFromShots(shots, segShots.length ? segShots : undefined);
  }
  return { scriptNode, plan, title, clips, audioTracks, subtitles };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  projectName: '未命名项目',
  canvases: [{ id: 'canvas-1', name: '画布 1', nodes: [], edges: [], groups: [], panX: 0, panY: 0, zoom: 1 }],
  activeCanvasId: 'canvas-1',
  nodes: [],
  edges: [],
  groups: [],
  selectedNodeIds: [],
  selectedEdgeId: null,
  historyPast: [],
  historyFuture: [],
  saveStatus: 'saved',
  projectRevision: 0,

  panX: 0,
  panY: 0,
  zoom: 1,
  hardwareModalTab: 'general' as SettingsSection,
  settingsSubTab: 'llm' as SettingsModelsTab,
  setSettingsSubTab: (settingsSubTab) => set({ settingsSubTab }),
  toolMode: 'select',
  snapToGrid: true,
  showGrid: true,
  theme: (typeof localStorage !== 'undefined' && localStorage.getItem('qiyu-theme') === 'light' ? 'light' : 'dark') as 'dark' | 'light',
  toggleTheme: () =>
    set((s) => {
      const next = s.theme === 'dark' ? 'light' : 'dark';
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = next;
      try { localStorage.setItem('qiyu-theme', next); } catch { /* 忽略 */ }
      return { theme: next };
    }),
  setTheme: (next) =>
    set(() => {
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = next;
      try { localStorage.setItem('qiyu-theme', next); } catch { /* 忽略 */ }
      return { theme: next };
    }),

  activeSidebarTab: null,
  sidebarExpanded: false,
  editorDockOpen: false,
  queueDrawerOpen: false,
  minimapOpen: false,
  videoToolsModal: { open: false, initialTab: 'keyframes' },
  compareModal: null,
  agentAttachedNodeIds: [],
  agentAttachedAssets: [],
  expandedPanelNodeId: null,
  agentOpen: false,
  assetModalOpen: false,
  assetModalMode: 'history',
  assetModalCallbackNodeId: null,
  hardwareModalOpen: false,

  hardware: null,
  comfy: { connected: false, baseUrl: 'http://127.0.0.1:8189' },
  assets: [],
  characters: [],
  skills: [],
  promptSkills: [],
  customWorkflows: [],
  skillsDir: '',
  llmConfig: null,
  queueJobs: [],
  pipelineRun: null,
  toasts: [],

  pushToast: (text, tone = 'info') => {
    const id = uid('toast');
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  bootstrap: async () => {
    try {
      const [hw, comfy, assetRes, charRes, skillRes, pSkillRes, customWfRes, llmRes, projRes, queueRes] = await Promise.all([
        api.getHardware().catch(() => null),
        api.getComfyStatus().catch(() => ({ connected: false, baseUrl: 'http://127.0.0.1:8189' })),
        api.getAssets().catch(() => ({ assets: [] })),
        api.getCharacters().catch(() => ({ characters: [] })),
        api.getSkills().catch(() => ({ skills: [] })),
        api.getPromptSkills().catch(() => ({ skillsDir: '', skills: [] })),
        api.getCustomWorkflows().catch(() => ({ workflows: [] })),
        api.getLlmConfig().catch(() => ({ config: null })),
        api.getProject().catch(() => ({ project: null, revision: 0 })),
        api.getQueue().catch(() => ({ jobs: [] })),
      ]);

      const patch: Partial<StudioState> = {
        hardware: hw,
        comfy,
        assets: assetRes.assets || [],
        characters: charRes.characters || [],
        skills: skillRes.skills || [],
        promptSkills: pSkillRes.skills || [],
        customWorkflows: customWfRes.workflows || [],
        skillsDir: pSkillRes.skillsDir || '',
        llmConfig: llmRes.config || null,
        queueJobs: queueRes.jobs || [],
      };

      // Restore auto-saved canvases & project cleanly on reload
      const savedProj = projRes?.project as Record<string, unknown> | null;
      if (typeof projRes?.revision === 'number') patch.projectRevision = projRes.revision;
      if (savedProj && get().nodes.length === 0) {
        if (typeof savedProj.projectName === 'string' && savedProj.projectName) {
          patch.projectName = savedProj.projectName;
        }
        if (Array.isArray(savedProj.canvases) && savedProj.canvases.length > 0) {
          const canvases = savedProj.canvases as CanvasTabPage[];
          const activeId = (savedProj.activeCanvasId as string) || canvases[0].id;
          const active = canvases.find((c) => c.id === activeId) || canvases[0];
          patch.canvases = canvases;
          patch.activeCanvasId = active.id;
          patch.nodes = Array.isArray(active.nodes) ? active.nodes : [];
          patch.edges = Array.isArray(active.edges) ? active.edges : [];
          patch.groups = Array.isArray(active.groups) ? active.groups : [];
          patch.panX = active.panX || 0;
          patch.panY = active.panY || 0;
          patch.zoom = active.zoom || 1;
        } else if (Array.isArray(savedProj.nodes) && (savedProj.nodes as CanvasNode[]).length > 0) {
          const restoredNodes = savedProj.nodes as CanvasNode[];
          const restoredEdges = (savedProj.edges as CanvasEdge[]) || [];
          const restoredGroups = (savedProj.groups as NodeGroup[]) || [];
          patch.nodes = restoredNodes;
          patch.edges = restoredEdges;
          patch.groups = restoredGroups;
          patch.canvases = [{ id: 'canvas-1', name: '画布 1', nodes: restoredNodes, edges: restoredEdges, groups: restoredGroups, panX: 0, panY: 0, zoom: 1 }];
          patch.activeCanvasId = 'canvas-1';
        }
      }

      // Reconcile restored nodes & canvases immediately with latest server queue results
      const restoredJobs = (queueRes.jobs || []) as QueueJobItem[];
      const targetNodes = patch.nodes ?? get().nodes;
      const targetCanvases = patch.canvases ?? get().canvases;
      const targetActiveId = patch.activeCanvasId ?? get().activeCanvasId;
      const rec = reconcileAllCanvases(targetNodes, targetCanvases, targetActiveId, restoredJobs);
      if (rec.changed) {
        patch.nodes = rec.nodes;
        patch.canvases = rec.canvases;
      }

      set(patch);
      isBootstrapped = true;
    } catch {
      isBootstrapped = true;
    }

    const connectWs = () => {
      if (wsRef && (wsRef.readyState === WebSocket.OPEN || wsRef.readyState === WebSocket.CONNECTING)) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef = ws;
      ws.onclose = () => {
        wsRef = null;
        window.setTimeout(() => {
          connectWs();
          get().refreshComfy();
          get().refreshQueue();
        }, 3000);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'hello' && Array.isArray(msg.jobs)) {
            let completedNow = 0;
            set((s) => {
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, msg.jobs);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: msg.jobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if (msg.type === 'comfy_progress') {
            set((s) => {
              const matchedJob = msg.promptId
                ? s.queueJobs.find((j) => j.promptId === msg.promptId && j.status === 'running')
                : null;
              const targetNodeId = matchedJob?.nodeId;
              const updateProgress = (list: CanvasNode[]) =>
                list.map((n) =>
                  (targetNodeId ? n.id === targetNodeId : n.status === 'running') && n.status === 'running'
                    ? { ...n, progress: Math.max(n.progress || 15, Math.min(95, msg.percent || 45)), statusMessage: `扩散采样 ${msg.value}/${msg.max} 步…` }
                    : n
                );
              return { nodes: updateProgress(s.nodes) };
            });
          } else if (msg.type === 'comfy_executing' && msg.label) {
            set((s) => {
              const matchedJob = msg.promptId
                ? s.queueJobs.find((j) => j.promptId === msg.promptId && j.status === 'running')
                : null;
              const targetNodeId = matchedJob?.nodeId;
              return {
                nodes: s.nodes.map((n) =>
                  (targetNodeId ? n.id === targetNodeId : n.status === 'running') && n.status === 'running'
                    ? { ...n, progress: Math.max(n.progress || 12, msg.percent || n.progress || 18), statusMessage: msg.label }
                    : n
                ),
              };
            });
          } else if (msg.type === 'queue_update') {
            let completedNow = 0;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, msg.activeJob || null);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if (msg.type === 'job_cancelled' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().pushToast(`已停止「${job.title}」的本地渲染`, 'info');
          } else if (msg.type === 'job_completed' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().refreshAssets();
            get().pushToast(`「${job.title}」生成完成，已自动释放显存缓存`, 'success');
          } else if (msg.type === 'job_failed' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().pushToast(job.error || '本地生成失败', 'error');
          } else if (msg.type === 'comfy_status' && msg.status) {
            set({ comfy: msg.status });
          }
        } catch {
          // ignore
        }
      };
    };
    connectWs();

    // Live 6-second RTX 4080 SUPER VRAM & VLM telemetry poller (non-blocking)
    if (!(window as unknown as { __libtvHwTimer?: number }).__libtvHwTimer) {
      (window as unknown as { __libtvHwTimer?: number }).__libtvHwTimer = window.setInterval(() => {
        if (!document.hidden) {
          get().refreshHardware();
        }
      }, 6000);
    }

    // Safety-net 2.5s queue reconciliation poller (active ONLY while any canvas node is queued/running)
    if (!(window as unknown as { __libtvQueueSyncTimer?: number }).__libtvQueueSyncTimer) {
      (window as unknown as { __libtvQueueSyncTimer?: number }).__libtvQueueSyncTimer = window.setInterval(() => {
        const s = get();
        if (!document.hidden && hasAnyPendingNodes(s.nodes, s.canvases, s.activeCanvasId)) {
          s.refreshQueue();
        }
      }, 2500);
    }

    // Re-sync immediately when returning to the tab if any node is still showing loading
    if (!(window as unknown as { __libtvVisBound?: boolean }).__libtvVisBound) {
      (window as unknown as { __libtvVisBound?: boolean }).__libtvVisBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          const s = get();
          if (hasAnyPendingNodes(s.nodes, s.canvases, s.activeCanvasId)) {
            s.refreshQueue();
          }
        }
      });
    }
  },

  refreshHardware: async () => {
    const hw = await api.getHardware().catch(() => null);
    if (hw) set({ hardware: hw });
  },

  refreshComfy: async () => {
    const comfy = await api.getComfyStatus().catch(() => ({ connected: false, baseUrl: 'http://127.0.0.1:8189' }));
    set({ comfy });
  },

  refreshAssets: async () => {
    const res = await api.getAssets().catch(() => ({ assets: [] }));
    set({ assets: res.assets || [] });
  },

  refreshCharacters: async () => {
    const res = await api.getCharacters().catch(() => ({ characters: [] }));
    set({ characters: res.characters || [] });
  },

  refreshSkills: async () => {
    const res = await api.getSkills().catch(() => ({ skills: [] }));
    set({ skills: res.skills || [] });
  },

  refreshPromptSkills: async () => {
    const res = await api.getPromptSkills().catch(() => ({ skillsDir: '', skills: [] }));
    set({ promptSkills: res.skills || [], skillsDir: res.skillsDir || '' });
  },

  refreshCustomWorkflows: async () => {
    const res = await api.getCustomWorkflows().catch(() => ({ workflows: [] }));
    set({ customWorkflows: res.workflows || [] });
  },

  refreshQueue: async () => {
    const res = await api.getQueue().catch(() => null);
    if (!res) return;
    const jobs = res.jobs || [];
    let completedNow = 0;
    set((s) => {
      const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, jobs);
      completedNow = rec.newlyCompleted;
      return {
        queueJobs: jobs,
        ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
      };
    });
    if (completedNow > 0) {
      get().refreshAssets();
    }
  },

  saveLlmConfig: async (patch) => {
    const res = await api.saveLlmConfig(patch);
    set({ llmConfig: res.config });
  },

  setProjectName: (projectName) => set({ projectName }),

  pushHistory: () => {
    const { nodes, edges, groups, historyPast } = get();
    const snap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({ historyPast: [...historyPast.slice(-39), snap], historyFuture: [] });
  },

  undo: () => {
    const { historyPast, historyFuture, nodes, edges, groups } = get();
    if (!historyPast.length) return;
    const prev = historyPast[historyPast.length - 1];
    const currentSnap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({
      nodes: prev.nodes,
      edges: prev.edges,
      groups: prev.groups,
      historyPast: historyPast.slice(0, -1),
      historyFuture: [currentSnap, ...historyFuture.slice(0, 39)],
      selectedNodeIds: [],
      selectedEdgeId: null,
    });
    get().pushToast('已撤销上一步操作 (Ctrl+Z)', 'info');
  },

  redo: () => {
    const { historyPast, historyFuture, nodes, edges, groups } = get();
    if (!historyFuture.length) return;
    const next = historyFuture[0];
    const currentSnap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({
      nodes: next.nodes,
      edges: next.edges,
      groups: next.groups,
      historyPast: [...historyPast.slice(-39), currentSnap],
      historyFuture: historyFuture.slice(1),
      selectedNodeIds: [],
      selectedEdgeId: null,
    });
    get().pushToast('已重做操作 (Ctrl+Y)', 'info');
  },

  switchCanvas: (canvasId) => {
    const s = get();
    if (canvasId === s.activeCanvasId) return;
    const updatedCanvases = s.canvases.map((c) =>
      c.id === s.activeCanvasId
        ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
        : c
    );
    const target = updatedCanvases.find((c) => c.id === canvasId);
    if (!target) return;
    set({
      canvases: updatedCanvases,
      activeCanvasId: target.id,
      nodes: target.nodes,
      edges: target.edges,
      groups: target.groups,
      panX: target.panX,
      panY: target.panY,
      zoom: target.zoom,
      selectedNodeIds: [],
      selectedEdgeId: null,
      historyPast: [],
      historyFuture: [],
    });
  },

  createCanvas: () => {
    const s = get();
    const updatedCanvases = s.canvases.map((c) =>
      c.id === s.activeCanvasId
        ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
        : c
    );
    const newId = uid('canvas');
    const newPage: CanvasTabPage = {
      id: newId,
      name: `画布 ${updatedCanvases.length + 1}`,
      nodes: [],
      edges: [],
      groups: [],
      panX: 0,
      panY: 0,
      zoom: 1,
    };
    set({
      canvases: [...updatedCanvases, newPage],
      activeCanvasId: newId,
      nodes: [],
      edges: [],
      groups: [],
      panX: 0,
      panY: 0,
      zoom: 1,
      selectedNodeIds: [],
      selectedEdgeId: null,
      historyPast: [],
      historyFuture: [],
    });
    get().pushToast(`已新建「${newPage.name}」`, 'success');
  },

  deleteCanvas: (canvasId) => {
    const s = get();
    if (s.canvases.length <= 1) {
      get().pushToast('至少保留一个画布', 'info');
      return;
    }
    const remaining = s.canvases.filter((c) => c.id !== canvasId);
    if (canvasId === s.activeCanvasId) {
      const next = remaining[0];
      set({
        canvases: remaining,
        activeCanvasId: next.id,
        nodes: next.nodes,
        edges: next.edges,
        groups: next.groups,
        panX: next.panX,
        panY: next.panY,
        zoom: next.zoom,
        selectedNodeIds: [],
        selectedEdgeId: null,
        historyPast: [],
        historyFuture: [],
      });
    } else {
      set({ canvases: remaining });
    }
  },

  setSidebarTab: (tab) =>
    set((s) => ({
      activeSidebarTab: s.activeSidebarTab === tab ? null : tab,
      sidebarExpanded: s.activeSidebarTab === tab || tab !== 'assets' ? false : s.sidebarExpanded,
    })),
  setSidebarExpanded: (sidebarExpanded) => set({ sidebarExpanded }),
  setEditorDockOpen: (editorDockOpen) => set({ editorDockOpen }),
  setQueueDrawerOpen: (queueDrawerOpen) => set({ queueDrawerOpen }),
  toggleMinimap: () => set((s) => ({ minimapOpen: !s.minimapOpen })),
  openVideoToolsModal: (initialTab = 'keyframes', videoUrl) =>
    set({ videoToolsModal: { open: true, initialTab, videoUrl } }),
  closeVideoToolsModal: () => set((s) => ({ videoToolsModal: { ...s.videoToolsModal, open: false } })),
  openCompareModal: (compareModal) => set({ compareModal }),
  closeCompareModal: () => set({ compareModal: null }),

  runSelectedChain: async (ids) => {
    const s = get();
    const targetSet = new Set(ids);
    const renderNodes = s.nodes.filter((n) => targetSet.has(n.id) && (n.kind === 'image' || n.kind === 'video'));
    if (!renderNodes.length) {
      get().pushToast('请框选至少 1 个图片或视频节点以启动一键串行渲染', 'info');
      return;
    }

    // Topological sort respecting directed edges among selected render nodes (tie-break left-to-right)
    const idSet = new Set(renderNodes.map((n) => n.id));
    const inDeg = new Map<string, number>();
    renderNodes.forEach((n) => inDeg.set(n.id, 0));
    s.edges.forEach((e) => {
      if (idSet.has(e.sourceId) && idSet.has(e.targetId)) {
        inDeg.set(e.targetId, (inDeg.get(e.targetId) || 0) + 1);
      }
    });
    const ordered: CanvasNode[] = [];
    const ready = renderNodes.filter((n) => (inDeg.get(n.id) || 0) === 0).sort((a, b) => a.x - b.x || a.y - b.y);
    const visited = new Set<string>();
    while (ready.length > 0) {
      const cur = ready.shift()!;
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      ordered.push(cur);
      for (const e of s.edges) {
        if (e.sourceId === cur.id && idSet.has(e.targetId)) {
          const nextDeg = (inDeg.get(e.targetId) || 1) - 1;
          inDeg.set(e.targetId, nextDeg);
          if (nextDeg === 0) {
            const tn = renderNodes.find((x) => x.id === e.targetId);
            if (tn) ready.push(tn);
          }
        }
      }
      ready.sort((a, b) => a.x - b.x || a.y - b.y);
    }
    renderNodes.forEach((n) => {
      if (!visited.has(n.id)) ordered.push(n);
    });

    const steps = ordered.map((node) => {
      const isVideo = node.kind === 'video';
      const upIds = s.edges.filter((e) => e.targetId === node.id).map((e) => e.sourceId);
      const upNodes = s.nodes.filter((n) => upIds.includes(n.id));
      const dependsOnNodeIds = upIds.filter((uidVal) => idSet.has(uidVal));

      const textParts: string[] = [];
      let firstFrameUrl: string | undefined;
      let lastFrameUrl: string | undefined;
      const refImageUrls: string[] = [];
      let refAudioUrl: string | undefined;
      const skillRefs: Array<Record<string, unknown>> = [];
      const extraLoras: Array<{ name: string; strength: number; triggerWord?: string; enabled: boolean }> = [];

      for (const up of upNodes) {
        if (up.kind === 'text' && up.text) textParts.push(up.text);
        if (up.kind === 'lora' && up.loraData && up.loraData.enabled !== false && up.loraData.loraName) {
          extraLoras.push({
            name: up.loraData.loraName,
            strength: up.loraData.strength ?? 0.85,
            triggerWord: up.loraData.triggerWord || '',
            enabled: true,
          });
        }
        if (up.kind === 'skill' && up.skillData && up.skillData.enabled !== false) {
          skillRefs.push({
            skillId: up.skillData.skillId,
            filename: up.skillData.filename,
            name: up.skillData.name || up.title,
            rawContent: up.skillData.rawContent,
            strength: up.skillData.strength ?? 1.0,
            enabled: true,
            useLlmRewrite: up.skillData.useLlmRewrite !== false,
          });
        }
        if (up.kind === 'image' && up.mediaUrl) {
          const edge = s.edges.find((e) => e.sourceId === up.id && e.targetId === node.id);
          if (edge?.role === 'first_frame') firstFrameUrl = up.mediaUrl;
          else if (edge?.role === 'last_frame') lastFrameUrl = up.mediaUrl;
          else refImageUrls.push(up.mediaUrl);
        }
        if (up.kind === 'director' && up.directorData?.snapshotUrl) {
          refImageUrls.push(up.directorData.snapshotUrl);
        }
        if (up.kind === 'video' && up.lastFrameUrl && !firstFrameUrl) {
          firstFrameUrl = up.lastFrameUrl;
        }
        if (up.kind === 'audio' && up.audioData?.url) {
          refAudioUrl = up.audioData.url;
        }
      }
      for (const pin of node.pinnedRefUrls || []) {
        if (pin.role === 'first' && !firstFrameUrl) firstFrameUrl = pin.url;
        else if (pin.role === 'last' && !lastFrameUrl) lastFrameUrl = pin.url;
        if (!pin.role || (pin.role !== 'first' && pin.role !== 'last')) refImageUrls.push(pin.url);
      }
      const videoMode = node.videoMode || 't2v';
      if (isVideo && (videoMode === 'i2v' || videoMode === 'flf2v')) {
        firstFrameUrl ||= refImageUrls[0];
        if (videoMode === 'flf2v') lastFrameUrl ||= refImageUrls[1];
      }
      const prompt =
        [node.prompt || '', ...textParts].filter(Boolean).join('\n').trim() ||
        'Cinematic live-action film shot, natural daylight, smooth camera movement, native 32kHz stereo ambience.';
      const presetId = node.modelPreset || (isVideo ? 'h3-fl2va-turbo8' : 'moss-sft-int8');
      const sampling = isVideo ? presetSampling(presetId) : null;
      const chainedPrompt = prompt;

      return {
        nodeId: node.id,
        kind: isVideo ? 'video' : 'image',
        title: node.title,
        prompt: chainedPrompt,
        mode: isVideo
          ? presetId.startsWith('wan22') && firstFrameUrl ? 'i2v'
            : (node.videoMode === 't2v' || !node.videoMode) && firstFrameUrl ? 'i2v'
              : (node.videoMode === 't2v' || !node.videoMode) && refImageUrls.length
                ? (presetId.startsWith('wan22') ? 'i2v' : 'ref2va')
                : node.videoMode || 't2v'
          : node.imageMode || 't2i',
        modelPreset: presetId,
        aspect: node.aspect || '16:9',
        resolution: node.resolutionTier || (isVideo ? '544P' : '1K'),
        duration: node.clipDuration || 5,
        nativeAudio: node.nativeAudio !== false,
        steps: presetSteps(presetId) ?? (node.advanced?.steps || (isVideo ? 8 : 24)),
        cfg: node.advanced?.cfg ?? sampling?.cfg ?? (isVideo ? 1.0 : 2.5),
        seed: node.advanced?.seedLocked ? node.advanced.seed : Math.floor(Math.random() * 99999999),
        shiftVideo: node.advanced?.shiftVideo ?? sampling?.shiftVideo ?? 12.0,
        shiftAudio: node.advanced?.shiftAudio ?? sampling?.shiftAudio ?? 3.0,
        loraName: node.advanced?.loraName,
        loraStrength: node.advanced?.loraStrength ?? 1.0,
        upscaleScale: node.advanced?.upscaleScale || 2,
        creativity: node.advanced?.kandinskyCreativity ?? 4,
        colorCorrection: node.advanced?.seedvrColorCorrection || 'none',
        autoFreeVram: true,
        sourceMediaUrl: node.mediaUrl || firstFrameUrl,
        depthMapUrl: node.depthMapUrl,
        controlImageUrl: node.controlImageUrl,
        firstFrameUrl: firstFrameUrl || (presetId.startsWith('wan22') ? refImageUrls[0] : undefined),
        lastFrameUrl,
        refImageUrls: presetId.startsWith('wan22') ? [] : refImageUrls,
        refAudioUrl,
        skillRefs,
        extraLoras,
        dependsOnNodeIds,
      };
    });

    const targetNodeIds = Array.from(idSet);
    setNodesSubmitting(targetNodeIds, true);
    try {
      set((st) => ({
        queueDrawerOpen: true,
        nodes: st.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, status: 'queued', progress: 4, statusMessage: '已加入串行接力队列…', activeJobId: null } : n
        ),
      }));
      const res = await api.generateChain(steps);
      const jobByNode = new Map<string, QueueJobItem>();
      for (const j of res.jobs || []) {
        if (j.nodeId) jobByNode.set(j.nodeId, j);
      }
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const j = jobByNode.get(n.id);
          return j ? { ...n, activeJobId: j.id } : n;
        }),
      }));
      setNodesSubmitting(targetNodeIds, false);
      await get().refreshQueue();
      get().pushToast(`已启动 ${res.count} 个节点的拓扑串行渲染（自动尾帧接力 + 显存清理）`, 'success');
    } catch (err) {
      setNodesSubmitting(targetNodeIds, false);
      set((st) => ({
        nodes: st.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, status: 'failed', progress: 0, statusMessage: (err as Error).message, activeJobId: null } : n
        ),
      }));
      get().pushToast((err as Error).message, 'error');
    }
  },

  setViewport: (panX, panY, zoom) => set({ panX, panY, zoom: Math.max(0.2, Math.min(2.2, zoom)) }),

  setZoom: (nextZoom, centerX, centerY) => {
    const clamped = Math.max(0.2, Math.min(2.2, Number(nextZoom.toFixed(2))));
    const { panX, panY, zoom } = get();
    if (centerX !== undefined && centerY !== undefined) {
      const wx = (centerX - panX) / zoom;
      const wy = (centerY - panY) / zoom;
      set({ zoom: clamped, panX: centerX - wx * clamped, panY: centerY - wy * clamped });
    } else {
      set({ zoom: clamped });
    }
  },

  fitView: (vw, vh) => {
    const { nodes } = get();
    if (!nodes.length) {
      set({ panX: 0, panY: 0, zoom: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((n) => n.x)) - 56;
    const minY = Math.min(...nodes.map((n) => n.y)) - 64;
    const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + 56;
    const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + 84;
    const bw = Math.max(300, maxX - minX);
    const bh = Math.max(240, maxY - minY);
    const z = Math.max(0.18, Math.min(1.15, Math.min((vw - 140) / bw, (vh - 150) / bh)));
    const panX = (vw - bw * z) / 2 - minX * z + 30;
    const panY = (vh - bh * z) / 2 - minY * z;
    set({ panX, panY, zoom: Number(z.toFixed(2)) });
  },

  focusNode: (id) => {
    const { nodes, zoom } = get();
    const target = nodes.find((n) => n.id === id);
    if (!target) return;
    const cx = window.innerWidth / 2 + 120;
    const cy = window.innerHeight / 2 - 40;
    const targetZoom = Math.max(0.75, Math.min(1.1, zoom));
    set({
      selectedNodeIds: [id],
      selectedEdgeId: null,
      zoom: targetZoom,
      panX: cx - (target.x + target.width / 2) * targetZoom,
      panY: cy - (target.y + target.height / 2) * targetZoom,
    });
  },

  setToolMode: (toolMode) => set({ toolMode }),
  toggleSnapGrid: () => set((s) => ({ snapToGrid: !s.snapToGrid, showGrid: true })),

  addNode: (kind, x, y, overrides) => {
    const state = get();
    state.pushHistory();
    const snappedX = state.snapToGrid ? Math.round(x / 16) * 16 : x;
    const snappedY = state.snapToGrid ? Math.round(y / 16) * 16 : y;
    const node = createInitialNode(kind, snappedX, snappedY, state.nodes, overrides);
    set((s) => ({
      nodes: [...s.nodes, node],
      selectedNodeIds: [node.id],
      selectedEdgeId: null,
    }));
    return node;
  },

  updateNode: (id, patch) =>
    set((s) => ({
      nodes: s.nodes.map((n) => {
        if (n.id === id) return { ...n, ...patch };
        // 剧本节点更新后，画布上跟随它的分镜表节点同步快照（保存/刷新后也不丢）
        const sd = n.kind === 'storyboard' ? n.storyboardData : undefined;
        if (sd && sd.sourceNodeId === id && sd.linked !== false && patch.scriptData) {
          return {
            ...n,
            storyboardData: {
              ...sd,
              story: patch.scriptData.story ?? sd.story,
              shots: patch.scriptData.shots ?? sd.shots,
              updatedAt: new Date().toISOString(),
            },
          };
        }
        return n;
      }),
    })),

  moveNodes: (ids, dx, dy) =>
    set((s) => ({
      nodes: s.nodes.map((n) => (ids.includes(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
    })),

  duplicateNodes: (ids) => {
    const { nodes, edges } = get();
    const picked = nodes.filter((n) => ids.includes(n.id));
    if (!picked.length) return;
    get().pushHistory();
    const idMap = new Map<string, string>();
    const clones: CanvasNode[] = picked.map((n) => {
      const nextId = uid(n.kind);
      idMap.set(n.id, nextId);
      return {
        ...JSON.parse(JSON.stringify(n)),
        id: nextId,
        title: `${n.title} 副本`,
        x: n.x + 48,
        y: n.y + 48,
        groupId: null,
        status: n.mediaUrl ? 'completed' : 'idle',
        progress: n.mediaUrl ? 100 : 0,
      };
    });
    const clonedEdges: CanvasEdge[] = edges
      .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
      .map((e) => ({
        ...e,
        id: uid('edge'),
        sourceId: idMap.get(e.sourceId)!,
        targetId: idMap.get(e.targetId)!,
      }));
    set((s) => ({
      nodes: [...s.nodes, ...clones],
      edges: [...s.edges, ...clonedEdges],
      selectedNodeIds: clones.map((c) => c.id),
    }));
    get().pushToast(`已创建 ${clones.length} 个节点副本`, 'success');
  },

  alignSelected: (mode) => {
    const { nodes, selectedNodeIds } = get();
    const picked = nodes.filter((n) => selectedNodeIds.includes(n.id));
    if (picked.length < 2) return;
    get().pushHistory();
    const pos = new Map<string, { x: number; y: number }>();
    if (mode === 'left') {
      const minX = Math.min(...picked.map((n) => n.x));
      picked.forEach((n) => pos.set(n.id, { x: minX, y: n.y }));
    } else if (mode === 'top') {
      const minY = Math.min(...picked.map((n) => n.y));
      picked.forEach((n) => pos.set(n.id, { x: n.x, y: minY }));
    } else if (mode === 'centerX') {
      const avgCx = picked.reduce((acc, n) => acc + n.x + n.width / 2, 0) / picked.length;
      picked.forEach((n) => pos.set(n.id, { x: Math.round(avgCx - n.width / 2), y: n.y }));
    } else if (mode === 'row') {
      const sorted = [...picked].sort((a, b) => a.x - b.x);
      let cx = sorted[0].x;
      const baseY = Math.min(...sorted.map((n) => n.y));
      sorted.forEach((n) => {
        pos.set(n.id, { x: cx, y: baseY });
        cx += n.width + 64;
      });
    } else if (mode === 'grid') {
      const cols = Math.max(2, Math.ceil(Math.sqrt(picked.length)));
      const baseX = Math.min(...picked.map((n) => n.x));
      const baseY = Math.min(...picked.map((n) => n.y));
      picked.forEach((n, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        pos.set(n.id, { x: baseX + col * 390, y: baseY + row * 280 });
      });
    }
    set((s) => ({
      nodes: s.nodes.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n)),
    }));
    get().pushToast('已完成选中节点对齐排版', 'success');
  },

  deleteNodeById: (id) => {
    get().pushHistory();
    set((s) => ({
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.sourceId !== id && e.targetId !== id),
      groups: s.groups
        .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => nid !== id) }))
        .filter((g) => g.nodeIds.length > 1),
      selectedNodeIds: s.selectedNodeIds.filter((nid) => nid !== id),
      expandedPanelNodeId: s.expandedPanelNodeId === id ? null : s.expandedPanelNodeId,
    }));
  },

  /**
   * 一键切分视频节点：单一模型一次只能生成有限时长（H3 建议单段 5–8s、Wan ≤5s），
   * 超过建议时长的镜组节点必须拆成多个串行节点，否则人脸误差累积、画面木桩。
   * 拆分后：继承原节点全部参数与入边（参考图/剧本），原节点保留为第 1 段，
   * 后续段依次横向排开并串行连线（上一段 → 下一段），chain 语义由串行渲染保证。
   */
  splitVideoNode: (nodeId, segSec) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node || node.kind !== 'video') return 0;
    const preset = node.modelPreset || 'h3-cinema-pro';
    const isWan = preset.startsWith('wan22');
    const hardMax = isWan ? 5 : 15;
    const target = Math.max(2, Math.min(hardMax, Number(segSec) || (isWan ? 5 : 8)));
    const total = Math.max(1, Math.round(Number(node.clipDuration || 5)));
    if (total <= target + 1e-6) return 0;

    // 均分成 parts 段（每段 ≤ target，0.5s 粒度）
    const parts = Math.ceil(total / target);
    const per = Math.max(1, Math.floor((total / parts) * 2) / 2);
    const durs: number[] = [];
    for (let p = 0; p < parts; p += 1) {
      durs.push(p === parts - 1 ? Math.max(1, Number((total - p * per).toFixed(1))) : per);
    }

    get().pushHistory();
    // 原节点成为第 1 段：继承原 prompt，时长改为 per
    const firstPrompt = `${node.prompt || ''}`;
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === nodeId
          ? { ...n, clipDuration: durs[0], prompt: firstPrompt, status: 'idle', progress: 0, statusMessage: '', mediaUrl: undefined }
          : n
      ),
    }));

    // 后续段：横向排开，继承入边（参考图/剧本上下文），串行连线
    const inEdges = state.edges.filter((e) => e.targetId === nodeId);
    const outEdges = state.edges.filter((e) => e.sourceId === nodeId);
    let prevId = nodeId;
    const created: string[] = [];
    for (let p = 1; p < parts; p += 1) {
      const isNew = get().addNode('video', node.x + p * 430, node.y, {
        title: `${node.title.replace(/·\s*\d+$/, '')} · ${p + 1}`,
        prompt: `${firstPrompt}\n【续接第 ${p} 段】承接上一段结尾的动作、站位与光线，立即继续运动，禁止静止画面。`,
        modelPreset: preset,
        videoMode: node.videoMode,
        aspect: node.aspect,
        resolutionTier: node.resolutionTier,
        clipDuration: durs[p],
        nativeAudio: node.nativeAudio,
        groupId: node.groupId ?? undefined,
      });
      created.push(isNew.id);
      // 继承原节点入边（剧本/参考图/技能等），保持 <Picture n> 绑定一致
      for (const e of inEdges) get().addEdge(e.sourceId, isNew.id, e.role, e.label);
      // 串行：上一段 → 本段（串行渲染时上一段尾帧自动作下一段首帧）
      get().addEdge(prevId, isNew.id, 'context', '尾帧接续');
      prevId = isNew.id;
    }
    // 原节点的出边（如汇入剪辑器）改接到最后一段
    for (const e of outEdges) get().addEdge(prevId, e.targetId, e.role, e.label);

    get().pushToast(
      `已把「${node.title}」${total}s 一键拆成 ${parts} 段（每段约 ${per}s），串行接续渲染即可`,
      'success'
    );
    return parts;
  },

  deleteSelected: () => {
    const cur = get();
    if (!cur.selectedEdgeId && !cur.selectedNodeIds.length) return;
    cur.pushHistory();
    set((s) => {
      if (s.selectedEdgeId) {
        return { edges: s.edges.filter((e) => e.id !== s.selectedEdgeId), selectedEdgeId: null };
      }
      if (!s.selectedNodeIds.length) return s;
      const drop = new Set(s.selectedNodeIds);
      return {
        nodes: s.nodes.filter((n) => !drop.has(n.id)),
        edges: s.edges.filter((e) => !drop.has(e.sourceId) && !drop.has(e.targetId)),
        groups: s.groups
          .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => !drop.has(nid)) }))
          .filter((g) => g.nodeIds.length > 1),
        selectedNodeIds: [],
        expandedPanelNodeId: drop.has(s.expandedPanelNodeId || '') ? null : s.expandedPanelNodeId,
      };
    });
  },

  selectNodes: (selectedNodeIds) => set({ selectedNodeIds, selectedEdgeId: null }),
  selectEdge: (selectedEdgeId) => set({ selectedEdgeId, selectedNodeIds: selectedEdgeId ? [] : get().selectedNodeIds }),

  addEdge: (sourceId, targetId, role = 'context', label) => {
    if (sourceId === targetId) return;
    if (get().edges.some((e) => e.sourceId === sourceId && e.targetId === targetId)) return;
    get().pushHistory();

    const state = get();
    const srcNode = state.nodes.find((n) => n.id === sourceId);
    const dstNode = state.nodes.find((n) => n.id === targetId);
    const newEdge: CanvasEdge = { id: uid('edge'), sourceId, targetId, role, label };
    const nextEdges = [...state.edges, newEdge];

    // Smart Multi-Reference Auto-Upgrade: when 2+ image nodes connect into a Video node still in t2v/i2v,
    // automatically upgrade to Ref2VA (Multi-Character Reference) + Singularity+Pika Ref2VA model & label <Picture 1/2>!
    if (srcNode?.kind === 'image' && dstNode?.kind === 'video') {
      const imgEdges = nextEdges.filter((e) => {
        if (e.targetId !== targetId) return false;
        const n = state.nodes.find((x) => x.id === e.sourceId);
        return n?.kind === 'image';
      });
      if (imgEdges.length >= 2 && (dstNode.videoMode === 't2v' || !dstNode.videoMode) && newEdge.role === 'ref_image' && !String(dstNode.modelPreset || '').startsWith('wan22')) {
        const relabeledEdges = nextEdges.map((e) => {
          const idx = imgEdges.findIndex((ie) => ie.id === e.id);
          if (idx >= 0) return { ...e, role: 'ref_image' as const, label: `<Picture ${idx + 1}>` };
          return e;
        });
        const shouldUpgradePreset = !dstNode.modelPreset || dstNode.modelPreset.startsWith('h3-fl2va') || dstNode.modelPreset === 'h3-singularity-pika';
        set((s) => ({
          edges: relabeledEdges,
          nodes: s.nodes.map((n) =>
            n.id === targetId
              ? {
                  ...n,
                  videoMode: 'ref2va',
                  modelPreset: shouldUpgradePreset ? 'h3-cinema-pro' : n.modelPreset,
                  advanced: n.advanced
                    ? { ...n.advanced, steps: shouldUpgradePreset ? 20 : n.advanced.steps, loraName: '' }
                    : n.advanced,
                }
              : n
          ),
        }));
        get().pushToast(
          `已连入 ${imgEdges.length} 张参考图，自动切换为「多图参考 Ref2VA + 20步电影满血 1080P」（支持 <Picture 1> / <Picture 2> 同框）`,
          'success'
        );
        return;
      }
    }

    set({ edges: nextEdges });
  },

  deleteEdge: (id) => {
    get().pushHistory();
    set((s) => ({ edges: s.edges.filter((e) => e.id !== id), selectedEdgeId: null }));
  },

  groupSelected: () => {
    const { selectedNodeIds, groups } = get();
    if (selectedNodeIds.length < 2) {
      get().pushToast('请先框选或 Shift 多选至少 2 个节点再按 Ctrl+G 打组', 'info');
      return;
    }
    get().pushHistory();
    const newGroup: NodeGroup = {
      id: uid('grp'),
      title: `分镜工作流组 ${groups.length + 1}`,
      nodeIds: [...selectedNodeIds],
      color: 'rgba(56, 189, 248, 0.14)',
    };
    set((s) => ({
      groups: [...s.groups, newGroup],
      nodes: s.nodes.map((n) => (selectedNodeIds.includes(n.id) ? { ...n, groupId: newGroup.id } : n)),
    }));
    get().pushToast(`已将 ${selectedNodeIds.length} 个节点打组`, 'success');
  },

  ungroupSelected: () => {
    const { selectedNodeIds } = get();
    get().pushHistory();
    const drop = new Set(selectedNodeIds);
    set((s) => ({
      groups: s.groups
        .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => !drop.has(nid)) }))
        .filter((g) => g.nodeIds.length > 1),
      nodes: s.nodes.map((n) => (drop.has(n.id) ? { ...n, groupId: null } : n)),
    }));
    get().pushToast('已取消选中节点打组', 'info');
  },

  attachNodesToAgent: (ids) => {
    set({ agentAttachedNodeIds: ids, agentOpen: true });
    get().pushToast(`已将 ${ids.length} 个选中节点添加到创作Agent 上下文`, 'success');
  },

  attachAssetToAgent: (asset) => {
    set((s) => ({
      agentAttachedAssets: s.agentAttachedAssets.some((a) => a.id === asset.id)
        ? s.agentAttachedAssets
        : [...s.agentAttachedAssets, asset],
      agentOpen: true,
    }));
    get().pushToast(`已将资产「${asset.name.slice(0, 18)}」添加到创作Agent Chat`, 'success');
  },

  removeAttachedAsset: (id) =>
    set((s) => ({ agentAttachedAssets: s.agentAttachedAssets.filter((a) => a.id !== id) })),

  clearAgentAttachments: () => set({ agentAttachedNodeIds: [], agentAttachedAssets: [] }),

  sendSelectedToEditor: (ids, openFull = false) => {
    const state = get();
    const picked = state.nodes.filter((n) => ids.includes(n.id));
    const mediaVideos = picked.filter((n) => n.kind === 'video' && n.mediaUrl);
    const mediaAudios = picked.filter((n) => n.kind === 'audio' && n.audioData?.url);

    let editorNode = state.nodes.find((n) => n.kind === 'editor');
    if (!editorNode) {
      const maxX = picked.length ? Math.max(...picked.map((n) => n.x + n.width)) + 110 : 520;
      const avgY = picked.length ? picked.reduce((a, b) => a + b.y, 0) / picked.length : 180;
      editorNode = state.addNode('editor', maxX, avgY, { title: '剪辑预览' });
    }

    const existingClips = editorNode.editorData?.clips || [];
    const newClips = mediaVideos
      .filter((v) => !existingClips.some((c) => c.sourceNodeId === v.id))
      .map((v) => ({
        id: uid('clip'),
        sourceNodeId: v.id,
        title: v.title,
        url: v.mediaUrl!,
        duration: v.duration || v.clipDuration || 5,
        trimStart: 0,
        trimEnd: v.duration || v.clipDuration || 5,
        speed: 1,
        fadeIn: 0.25,
        fadeOut: 0.25,
        nativeVolume: 1,
        muteNative: false,
      }));

    const existingAudios = editorNode.editorData?.audioTracks || [];
    const newAudios = mediaAudios
      .filter((a) => !existingAudios.some((t) => t.url === a.audioData!.url))
      .map((a) => ({
        id: uid('aud'),
        kind: 'bgm' as const,
        title: a.audioData!.name || a.title,
        url: a.audioData!.url,
        startTime: 0,
        duration: a.audioData!.duration || 10,
        volume: 0.85,
        muted: false,
      }));

    picked.forEach((p) => {
      if (p.id !== editorNode!.id && (p.kind === 'video' || p.kind === 'audio')) {
        state.addEdge(p.id, editorNode!.id, 'timeline', '去剪辑');
      }
    });

    state.updateNode(editorNode.id, {
      editorData: {
        projectTitle: editorNode.editorData?.projectTitle || state.projectName || 'MiniMax_H3_成片',
        exportResolution: editorNode.editorData?.exportResolution || '1280x720',
        fps: editorNode.editorData?.fps || 24,
        clips: [...existingClips, ...newClips],
        audioTracks: [...existingAudios, ...newAudios],
        exportedUrl: editorNode.editorData?.exportedUrl,
        exportedDuration: editorNode.editorData?.exportedDuration,
      },
    });

    if (openFull) {
      set({ expandedPanelNodeId: editorNode.id, editorDockOpen: false });
    } else {
      set({ editorDockOpen: true, selectedNodeIds: [editorNode.id] });
    }
    state.pushToast(
      newClips.length > 0
        ? `已将 ${newClips.length} 条镜头送入剪辑器轨道`
        : '已打开剪辑器时间线（支持一键汇总全部已生成镜头）',
      'success'
    );
  },

  saveSelectionAsSkill: async (name, ids) => {
    const { nodes, edges } = get();
    const picked = nodes.filter((n) => ids.includes(n.id));
    if (!picked.length) return;
    const minX = Math.min(...picked.map((n) => n.x));
    const minY = Math.min(...picked.map((n) => n.y));
    const relNodes = picked.map((n) => ({
      ...JSON.parse(JSON.stringify(n)),
      x: n.x - minX,
      y: n.y - minY,
    }));
    const idSet = new Set(ids);
    const relEdges = edges.filter((e) => idSet.has(e.sourceId) && idSet.has(e.targetId));
    await api.saveSkill({
      name: name.trim() || `自定义 Skill (${picked.length}节点)`,
      description: `包含 ${picked.map((n) => n.title).slice(0, 4).join(' → ')}`,
      nodes: relNodes,
      edges: relEdges,
    });
    await get().refreshSkills();
    get().pushToast(`已保存为本地 Skill「${name.trim() || '自定义 Skill'}」，可在左侧「素材广场 → 我的Skill」一键复用`, 'success');
  },

  instantiateSkill: (skill) => {
    const state = get();
    const cx = (window.innerWidth / 2 - state.panX) / state.zoom - 180;
    const cy = (window.innerHeight / 2 - state.panY) / state.zoom - 120;
    const idMap = new Map<string, string>();
    const spawned: CanvasNode[] = skill.nodes.map((n) => {
      const nextId = uid(n.kind);
      idMap.set(n.id, nextId);
      return {
        ...JSON.parse(JSON.stringify(n)),
        id: nextId,
        x: Math.round(cx + n.x),
        y: Math.round(cy + n.y),
        status: n.mediaUrl ? 'completed' : 'idle',
      };
    });
    const spawnedEdges: CanvasEdge[] = (skill.edges || [])
      .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
      .map((e) => ({
        ...e,
        id: uid('edge'),
        sourceId: idMap.get(e.sourceId)!,
        targetId: idMap.get(e.targetId)!,
      }));
    set((s) => ({
      nodes: [...s.nodes, ...spawned],
      edges: [...s.edges, ...spawnedEdges],
      selectedNodeIds: spawned.map((n) => n.id),
    }));
    get().pushToast(`已从 Skill「${skill.name}」一键生成 ${spawned.length} 个连线节点`, 'success');
  },

  autoLayout: () => {
    const { nodes, edges } = get();
    if (!nodes.length) return;
    get().pushHistory();
    const inDeg = new Map<string, number>();
    nodes.forEach((n) => inDeg.set(n.id, 0));
    edges.forEach((e) => inDeg.set(e.targetId, (inDeg.get(e.targetId) || 0) + 1));

    const layer = new Map<string, number>();
    const queue = nodes.filter((n) => (inDeg.get(n.id) || 0) === 0).map((n) => n.id);
    queue.forEach((id) => layer.set(id, 0));
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const l = layer.get(cur) || 0;
      for (const e of edges) {
        if (e.sourceId === cur) {
          layer.set(e.targetId, Math.max(layer.get(e.targetId) || 0, l + 1));
          queue.push(e.targetId);
        }
      }
    }
    nodes.forEach((n) => {
      if (!layer.has(n.id)) layer.set(n.id, 0);
    });

    const cols = new Map<number, CanvasNode[]>();
    nodes.forEach((n) => {
      const c = layer.get(n.id) || 0;
      if (!cols.has(c)) cols.set(c, []);
      cols.get(c)!.push(n);
    });

    const positioned = new Map<string, { x: number; y: number }>();
    const sortedCols = [...cols.keys()].sort((a, b) => a - b);
    let cursorX = 110;
    for (const colIdx of sortedCols) {
      const list = cols.get(colIdx)!;
      let cursorY = 148;
      let maxW = 320;
      for (const n of list) {
        positioned.set(n.id, { x: cursorX, y: cursorY });
        cursorY += n.height + 72;
        maxW = Math.max(maxW, n.width);
      }
      cursorX += maxW + 140;
    }

    set((s) => ({
      nodes: s.nodes.map((n) => {
        const pos = positioned.get(n.id);
        return pos ? { ...n, x: pos.x, y: pos.y } : n;
      }),
    }));
    get().pushToast('已按数据流拓扑自动排版', 'success');
  },

  spawnStoryboardNode: (payload) => {
    const state = get();
    const src = payload.sourceNodeId ? state.nodes.find((n) => n.id === payload.sourceNodeId) : null;
    const shots = payload.shots ?? src?.scriptData?.shots ?? [];
    const story = payload.story ?? src?.scriptData?.story ?? '';
    const existing = payload.sourceNodeId
      ? state.nodes.find(
          (n) => n.kind === 'storyboard' && n.storyboardData?.sourceNodeId === payload.sourceNodeId
        )
      : null;
    const data: StoryboardData = {
      sourceNodeId: payload.sourceNodeId,
      title: payload.title || src?.title || '手写分镜',
      story,
      shots,
      layout: existing?.storyboardData?.layout || 'screenplay',
      linked: true,
      updatedAt: new Date().toISOString(),
    };
    if (existing) {
      get().updateNode(existing.id, { storyboardData: { ...existing.storyboardData, ...data } });
      get().selectNodes([existing.id]);
      get().pushToast(`分镜表已同步到画布（${shots.length} 个镜头）`, 'success');
      return { ...existing, storyboardData: { ...existing.storyboardData, ...data } };
    }
    const x = payload.x ?? (src ? src.x + src.width + 72 : 160);
    const y = payload.y ?? (src ? src.y : 140);
    const node = get().addNode('storyboard', x, y, {
      title: `分镜表 · ${payload.title || src?.title || '手写分镜'}`,
      storyboardData: data,
    });
    if (src) {
      get().addEdge(src.id, node.id, 'context', '分镜表');
    }
    get().pushToast(`已生成分镜表节点（${shots.length} 个镜头）`, 'success');
    return node;
  },

  spawnStoryboardPipeline: (story, shots, originNodeId) => {
    const state = get();
    const baseNode = originNodeId ? state.nodes.find((n) => n.id === originNodeId) : null;
    const maxExistingY = state.nodes.length > 0 && !baseNode
      ? Math.max(...state.nodes.map((n) => n.y + n.height)) + 130
      : 96;
    const baseX = baseNode ? baseNode.x : 110;
    const baseY = baseNode ? baseNode.y : maxExistingY;

    const cleanTitle = (story || 'MiniMax_H3_长视频')
      .replace(/^(请|帮我|给我)?(写|生成|做)?(一个|一部)?(\d+\s*(分钟|分|秒))?(的)?/g, '')
      .replace(/(长视频|剧本)?(并)?(搭|搭建)?(流水线)?$/g, '')
      .trim()
      .slice(0, 14) || 'MiniMax_H3_长视频';

    let scriptNode = baseNode;
    if (!scriptNode) {
      scriptNode = get().addNode('script', baseX, baseY + 90, {
        title: '脚本 · 剧本分镜总控',
        scriptData: { story, targetDurationSec: shots.reduce((a, b) => a + b.duration, 0), shotCount: shots.length, shots },
      });
    }

    const primaryChar = state.characters[0];
    const charNode = get().addNode('image', baseX + 490, baseY + 140, {
      title: `角色锚点 · ${primaryChar?.name || '主角定妆'}`,
      prompt: primaryChar?.prompt || 'Cinematic character portrait anchor, sharp facial consistency, 35mm film photography',
      mediaUrl: primaryChar?.imageUrl || undefined,
      aspect: '16:9',
      resolutionTier: '1K',
    });
    get().addEdge(scriptNode.id, charNode.id, 'context', '角色设定');

    const visibleShots = shots.slice(0, 8);
    const half = Math.ceil(visibleShots.length / 2);
    const videoNodes: CanvasNode[] = [];

    visibleShots.forEach((shot, idx) => {
      const row = idx < half ? 0 : 1;
      const col = idx < half ? idx : idx - half;
      const vx = baseX + 890 + col * 400;
      const vy = baseY + row * 285;
      const vNode = get().addNode('video', vx, vy, {
        title: `镜头 ${shot.shotNumber} · ${shot.arc}`,
        prompt: shot.h3Prompt,
        videoMode: 'ref2va',
        modelPreset: 'h3-cinema-pro',
        clipDuration: Math.min(15, Math.max(5, shot.duration)),
        resolutionTier: '544P',
        aspect: '16:9',
        nativeAudio: true,
      });
      videoNodes.push(vNode);

      get().addEdge(charNode.id, vNode.id, 'ref_image', '<Picture 1>');
    });

    const editorX = baseX + 890 + half * 400 + 20;
    const editorNode = get().addNode('editor', editorX, baseY + 125, {
      title: '剪辑器 · 长视频合成导出',
      editorData: {
        projectTitle: cleanTitle,
        exportResolution: '1280x720',
        fps: 24,
        clips: [],
        audioTracks: [],
      },
    });
    videoNodes.forEach((video) => get().addEdge(video.id, editorNode.id, 'timeline', '汇入时间轴'));

    get().selectNodes([]);
    get().pushToast(`已自动生成 角色锚点 + ${videoNodes.length} 个 MiniMax H3 镜头 + 剪辑器完整流水线`, 'success');
  },

  generateAssetImages: async (scriptNodeId, targetNodeIds) => {
    const state = get();
    const scriptNode = state.nodes.find((n) => n.id === scriptNodeId);
    const assets = scriptNode?.scriptData?.assets;
    if (!assets) {
      get().pushToast('这个剧本还没有资产清单，请先拆解分镜', 'info');
      return 0;
    }
    const groups: Array<{ key: 'characters' | 'scenes' | 'props'; label: string }> = [
      { key: 'characters', label: '角色' },
      { key: 'scenes', label: '场景' },
      { key: 'props', label: '道具' },
    ];
    const wanted: Array<{ title: string; assetName: string }> = [];
    groups.forEach((g) => {
      (assets[g.key] || []).forEach((a) => wanted.push({ title: `${g.label} · ${a.name}`, assetName: a.name }));
    });

    const allMatched = state.nodes.filter(
      (n) => n.kind === 'image' && wanted.some((w) => n.title === w.title)
    );
    // 已经有图（资产库复用 / 之前生成过）的不重复渲染；
    // 一键成片时会传入本次刚铺下的节点 id，避免误把旧剧本遗留的同名节点一起提交
    const restrict = Array.isArray(targetNodeIds) && targetNodeIds.length ? new Set(targetNodeIds) : null;
    const targets = allMatched.filter((n) => !n.mediaUrl && (!restrict || restrict.has(n.id)));
    const skipped = allMatched.length - targets.length;
    if (!allMatched.length) {
      get().pushToast('画布上还没有资产图节点，请先点「按资产铺画布」', 'info');
      return 0;
    }
    if (!targets.length) {
      get().pushToast(`${skipped} 张资产图都已有图（含资产库复用），无需重新生成`, 'info');
      return 0;
    }

    const items = targets.map((node) => ({
      nodeId: node.id,
      kind: 'image',
      title: node.title,
      prompt: node.prompt || '',
      mode: node.imageMode || 't2i',
      modelPreset: node.modelPreset || 'h3-image-int8',
      aspect: node.aspect || (node.title.startsWith('场景') ? '16:9' : '1:1'),
      resolution: node.resolutionTier || '1K',
      duration: 5,
      nativeAudio: false,
      steps: presetSteps(node.modelPreset) ?? node.advanced?.steps ?? 20,
      cfg: node.advanced?.cfg ?? 1.0,
      seed: Math.floor(Math.random() * 99999999),
      shiftVideo: node.advanced?.shiftVideo ?? 12.0,
      shiftAudio: node.advanced?.shiftAudio ?? 3.0,
      loraName: node.advanced?.loraName,
      loraStrength: node.advanced?.loraStrength ?? 1.0,
      latentUpscale: Boolean(node.advanced?.latentUpscale),
      upscaleTarget: node.advanced?.upscaleTarget || '768P',
      upscaleScale: node.advanced?.upscaleScale || 2,
      creativity: node.advanced?.kandinskyCreativity ?? 4,
      colorCorrection: node.advanced?.seedvrColorCorrection || 'none',
      autoFreeVram: true,
      refImageUrls: [] as string[],
      skillRefs: [] as unknown[],
      extraLoras: [] as unknown[],
    }));

    // 先标记排队，避免用户重复点击
    targets.forEach((n) => {
      get().updateNode(n.id, { status: 'queued', progress: 3, statusMessage: '排队生成资产图…', activeJobId: null });
    });

    try {
      const res = await api.generateBatch(items);
      for (const job of res.jobs || []) {
        if (job?.nodeId && job?.id) get().updateNode(job.nodeId, { activeJobId: job.id, status: 'queued', progress: 5 });
      }
      await get().refreshQueue().catch(() => {});
      get().pushToast(
        `已提交 ${res.count || items.length} 张资产图生成任务${skipped ? `（跳过 ${skipped} 张已有图）` : ''}，可在队列里看进度`,
        'success'
      );
      return res.count || items.length;
    } catch (err) {
      targets.forEach((n) => get().updateNode(n.id, { status: 'failed', statusMessage: (err as Error).message }));
      get().pushToast(`资产图提交失败：${(err as Error).message}`, 'error');
      return 0;
    }
  },

  generateShotVideos: async (scriptNodeId, linkMode, targetNodeIds) => {
    const state = get();
    const scriptNode = state.nodes.find((n) => n.id === scriptNodeId);
    const sd = scriptNode?.scriptData;
    const shots = sd?.shots || [];
    if (!shots.length) {
      get().pushToast('这个剧本还没有分镜，请先拆解', 'info');
      return 0;
    }
    const restrict = Array.isArray(targetNodeIds) && targetNodeIds.length ? new Set(targetNodeIds) : null;

    // 按所选本地视频模型能力分段：H3 = 镜组 ≤15s（原生音轨+多图参考）；Wan2.2 A14B = 单镜 ≤5s（无音轨，首帧图生）
    let targets: Array<{ seg: ScriptSegment; node: CanvasNode }> = [];
    if (sd?.segments?.length) {
      targets = sd.segments
        .map((seg) => ({ seg, node: state.nodes.find((n) => n.id === seg.nodeId) }))
        .filter((x): x is { seg: ScriptSegment; node: CanvasNode } => Boolean(x.node && (!restrict || restrict.has(x.node.id))));
    } else {
      // 旧画布兜底：按「镜头 N ·」配对
      targets = [...shots]
        .sort((a, b) => a.shotNumber - b.shotNumber)
        .map((shot) => {
          const node = state.nodes.find(
            (n) =>
              n.kind === 'video' &&
              n.title.startsWith(`镜头 ${shot.shotNumber} ·`) &&
              (!restrict || restrict.has(n.id))
          );
          if (!node) return null;
          const seg: ScriptSegment = {
            id: `seg-${shot.shotNumber}`,
            index: shot.shotNumber,
            title: shot.arc || `镜头 ${shot.shotNumber}`,
            shotNumbers: [shot.shotNumber],
            duration: Number(node.clipDuration || shot.duration || 5),
            startSec: 0,
            nodeId: node.id,
            modelPreset: node.modelPreset,
            nativeAudio: node.nativeAudio !== false,
          };
          return { seg, node };
        })
        .filter(Boolean) as Array<{ seg: ScriptSegment; node: CanvasNode }>;
    }
    if (!targets.length) {
      get().pushToast('画布上还没有镜头节点，请先「按资产铺画布」', 'info');
      return 0;
    }

    const items = targets.map(({ seg, node }) => {
      // 参考图按节点入边顺序收集，与编译提示词里的 <Picture n> 一一对应
      const imageInputs = state.edges
        .filter((e) => e.targetId === node.id)
        .map((e) => ({ edge: e, node: state.nodes.find((n) => n.id === e.sourceId) }))
        .filter((x): x is { edge: CanvasEdge; node: CanvasNode } => Boolean(x.node && x.node.kind === 'image' && x.node.mediaUrl));
      const refImageUrls = imageInputs
        .filter(({ edge }) => edge.role !== 'first_frame' && edge.role !== 'last_frame')
        .map(({ node: image }) => image.mediaUrl as string);
      const firstImage = imageInputs.find(({ edge }) => edge.role === 'first_frame')?.node.mediaUrl || refImageUrls[0];
      const lastImage = imageInputs.find(({ edge }) => edge.role === 'last_frame')?.node.mediaUrl;
      const preset = node.modelPreset || seg.modelPreset || 'h3-cinema-pro';
      const isWan = preset.startsWith('wan22');
      const duration = isWan
        ? Math.min(5, Number(node.clipDuration || seg.duration || 5))
        : Number(node.clipDuration || seg.duration || 5);
      // 采样参数按预设推荐值回退：wan22-14b-quality 需要 cfg4/shift8，之前被硬编码成 cfg1/shift12
      const sampling = presetSampling(preset);
      return {
        nodeId: node.id,
        kind: 'video',
        title: node.title,
        prompt: node.prompt || '',
        mode: isWan
          ? (firstImage ? 'i2v' : 't2v')
          : node.videoMode === 'i2v' || node.videoMode === 'flf2v'
            ? node.videoMode
            : refImageUrls.length ? 'ref2va' : 't2v',
        modelPreset: preset,
        aspect: node.aspect || '16:9',
        resolution: node.resolutionTier || (isWan ? '480P' : '544P'),
        duration,
        nativeAudio: isWan ? false : node.nativeAudio !== false,
        steps: presetSteps(preset) ?? node.advanced?.steps ?? 20,
        cfg: node.advanced?.cfg ?? sampling?.cfg ?? 1.0,
        seed: Math.floor(Math.random() * 99999999),
        shiftVideo: node.advanced?.shiftVideo ?? sampling?.shiftVideo ?? 12.0,
        shiftAudio: node.advanced?.shiftAudio ?? sampling?.shiftAudio ?? 3.0,
        loraName: node.advanced?.loraName,
        loraStrength: node.advanced?.loraStrength ?? 1.0,
        latentUpscale: Boolean(node.advanced?.latentUpscale),
        upscaleTarget: node.advanced?.upscaleTarget || '768P',
        upscaleScale: node.advanced?.upscaleScale || 2,
        creativity: node.advanced?.kandinskyCreativity ?? 4,
        colorCorrection: node.advanced?.seedvrColorCorrection || 'none',
        autoFreeVram: false,
        // Wan 无多图参考：第一张参考图当首帧图生；H3 多图参考走 ref2va 的 <Picture 1..N>
        refImageUrls: isWan ? [] : refImageUrls,
        firstFrameUrl: isWan || node.videoMode === 'i2v' || node.videoMode === 'flf2v' ? firstImage : undefined,
        lastFrameUrl: !isWan && node.videoMode === 'flf2v' ? lastImage : undefined,
        refAudioUrl: undefined,
        skillRefs: [] as unknown[],
        extraLoras: [] as unknown[],
        dependsOnNodeIds: [] as string[],
      };
    });

    if (linkMode === 'chain') {
      items.forEach((item, index) => {
        if (!index) return;
        item.mode = 'i2v';
        item.firstFrameUrl = undefined;
        item.lastFrameUrl = undefined;
        item.refImageUrls = [];
        item.dependsOnNodeIds = [targets[index - 1].node.id];
      });
    }

    targets.forEach(({ node }) =>
      get().updateNode(node.id, { status: 'queued', progress: 2, statusMessage: '排队渲染视频段…', activeJobId: null })
    );

    try {
      const res = linkMode === 'chain'
        ? await api.generateChain(items)
        : await api.generateBatch(items);
      const jobs = (res as { jobs?: QueueJobItem[] }).jobs || [];
      for (const job of jobs) {
        if (job?.nodeId && job?.id) get().updateNode(job.nodeId, { activeJobId: job.id, status: 'queued', progress: 4 });
      }
      await get().refreshQueue().catch(() => {});
      get().pushToast(`已提交 ${items.length} 段视频生成（${items[0].modelPreset}）`, 'success');
      return items.length;
    } catch (err) {
      targets.forEach(({ node }) =>
        get().updateNode(node.id, { status: 'failed', statusMessage: (err as Error).message })
      );
      get().pushToast(`镜头提交失败：${(err as Error).message}`, 'error');
      return 0;
    }
  },

  spawnAssetPipeline: ({ story, shots, assets, title, originNodeId, linkMode = 'ref', assetModelPreset, videoModelPreset }) => {
    if (!shots.length) {
      get().pushToast('没有分镜可铺，请先生成分镜表', 'info');
      return {
        scriptNodeId: originNodeId || '',
        assetNodeIds: [],
        videoNodeIds: [],
        editorNodeId: '',
        segments: [],
        nativeAudio: true,
        videoCount: 0,
      };
    }
    const state = get();
    const baseNode = originNodeId ? state.nodes.find((n) => n.id === originNodeId) : null;
    const baseX = baseNode ? baseNode.x : 110;
    const baseY = baseNode
      ? baseNode.y
      : state.nodes.length
        ? Math.max(...state.nodes.map((n) => n.y + n.height)) + 130
        : 96;
    const totalSec = shots.reduce((a, b) => a + Number(b.duration || 5), 0);
    const cleanTitle = (title || story || '未命名短片').replace(/^《|》$/g, '').slice(0, 16) || '未命名短片';
    const planData = baseNode?.scriptData?.productionPlan || null;
    const assetPreset = assetModelPreset || 'h3-image-int8';

    // ① 剧本节点（已有则原地更新）
    let scriptNode = baseNode;
    const scriptPayload = {
      // 保留制作计划 / 镜组 / 配音字幕 / 成片引用等流水线字段，避免重铺画布时被覆盖丢失
      ...(scriptNode?.scriptData || {}),
      story,
      targetDurationSec: totalSec,
      shotCount: shots.length,
      shots,
      assets,
      linkMode,
    };
    if (scriptNode && scriptNode.kind === 'script') {
      get().updateNode(scriptNode.id, { scriptData: scriptPayload });
    } else {
      scriptNode = get().addNode('script', baseX, baseY + 40, {
        title: `剧本 · ${cleanTitle}`,
        scriptData: scriptPayload,
      });
    }

    // ② 资产图节点：角色/场景/道具统一 16:9（角色左 50% 正脸 + 右 50% 三视图；场景 2×2；道具单物）
    const assetNodes: Array<{ id: string; name: string; group: 'characters' | 'scenes' | 'props' }> = [];
    const groups: Array<{ key: 'characters' | 'scenes' | 'props'; label: string }> = [
      { key: 'characters', label: '角色' },
      { key: 'scenes', label: '场景' },
      { key: 'props', label: '道具' },
    ];
    groups.forEach((group, rowIdx) => {
      (assets[group.key] || []).forEach((asset, i) => {
        const node = get().addNode('image', baseX + 430 + i * 300, baseY + 40 + rowIdx * 300, {
          title: `${group.label} · ${asset.name}`,
          prompt: ensureStyleLock(asset.prompt, planData),
          aspect: '16:9',
          resolutionTier: '1K',
          imageMode: 't2i',
          modelPreset: assetPreset,
          // 资产库已有现成图：直接挂上，省一次渲染
          ...(asset.imageUrl ? { mediaUrl: asset.imageUrl, status: 'completed' as const } : {}),
        });
        assetNodes.push({ id: node.id, name: asset.name, group: group.key });
      });
    });

    // ③ 视频段节点：H3 = 一镜组一段（≤15s，原生音轨 + 多图参考）；Wan2.2 A14B = 一镜一段（≤5s，无音轨 + 首帧图生）
    const film = planFilmSegments({ shots, plan: planData, assets, videoPreset: videoModelPreset, linkMode });
    const assetCols = Math.max(
      3,
      groups.reduce((m, g) => Math.max(m, (assets[g.key] || []).length), 0)
    );
    const videoStartX = baseX + 430 + assetCols * 300 + 90;
    const videoNodes: CanvasNode[] = [];
    film.segments.forEach((seg, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const vNode = get().addNode('video', videoStartX + col * 420, baseY + 40 + row * 320, {
        title: segmentNodeTitle(seg),
        prompt: seg.prompt,
        videoMode: linkMode === 'chain' && idx > 0 ? 'i2v' : seg.mode,
        modelPreset: seg.modelPreset,
        clipDuration: seg.duration,
        resolutionTier: seg.resolutionTier as CanvasNode['resolutionTier'],
        aspect: seg.aspect,
        nativeAudio: seg.nativeAudio,
      });
      videoNodes.push(vNode);
      get().addEdge(scriptNode.id, vNode.id, 'context', '剧本');
      if (linkMode === 'chain' && idx > 0) {
        get().addEdge(videoNodes[idx - 1].id, vNode.id, 'first_frame', '上一段尾帧');
      }
      // 素材绑定：按编译提示词的顺序（角色 → 场景 → 道具）连参考图，保证 <Picture n> 序号一致
      for (const b of seg.bindings) {
        const assetNode = assetNodes.find((a) => a.group === b.kind && a.name === b.name);
        if (assetNode) get().addEdge(assetNode.id, vNode.id, 'ref_image', `${b.kindLabel} ${b.name}`);
      }
    });

    // ④ 剪辑器：把最后一段视频汇入时间轴
    const editorNode = get().addNode('editor', videoStartX + 3 * 420 + 30, baseY + 40, {
      title: '剪辑器 · 全片拼接导出',
      editorData: {
        projectTitle: cleanTitle,
        exportResolution: '1280x720',
        fps: 24,
        clips: [],
        audioTracks: [],
      },
    });
    videoNodes.slice(-1).forEach((v) => get().addEdge(v.id, editorNode.id, 'timeline', '汇入时间轴'));

    // ⑤ 回写分段表（提交视频 / 合成成片都按段取节点）
    const segmentsMeta: ScriptSegment[] = film.segments.map((seg, idx) => ({
      id: seg.id,
      index: seg.index,
      title: seg.title,
      shotNumbers: seg.shotNumbers,
      duration: seg.duration,
      startSec: seg.startSec,
      nodeId: videoNodes[idx]?.id,
      modelPreset: seg.modelPreset,
      nativeAudio: seg.nativeAudio,
    }));
    const latestSd = get().nodes.find((n) => n.id === scriptNode!.id)?.scriptData || scriptPayload;
    get().updateNode(scriptNode.id, {
      scriptData: { ...latestSd, segments: segmentsMeta, clipGroups: summarizeClipGroups(film.segments) },
    });

    // ⑥ 画布阶段分组（参考 LibTV 按用途分组排版）
    const prefix = `pipe-${scriptNode.id}-`;
    if (get().groups.some((g) => g.id.startsWith(prefix))) {
      set({ groups: get().groups.filter((g) => !g.id.startsWith(prefix)) });
    }
    mergeStageGroup(
      get,
      set,
      `${prefix}asset-characters`,
      `资产 · 角色（${(assets.characters || []).length}）`,
      assetNodes.filter((a) => a.group === 'characters').map((a) => a.id),
      'rgba(168, 85, 247, 0.10)'
    );
    mergeStageGroup(
      get,
      set,
      `${prefix}asset-scenes`,
      `资产 · 场景（${(assets.scenes || []).length}）`,
      assetNodes.filter((a) => a.group === 'scenes').map((a) => a.id),
      'rgba(168, 85, 247, 0.10)'
    );
    mergeStageGroup(
      get,
      set,
      `${prefix}asset-props`,
      `资产 · 道具（${(assets.props || []).length}）`,
      assetNodes.filter((a) => a.group === 'props').map((a) => a.id),
      'rgba(168, 85, 247, 0.10)'
    );
    mergeStageGroup(
      get,
      set,
      `${prefix}video`,
      `视频 · ${film.segments.length} 段（${
        film.cap.family === 'h3' ? `镜组 ≤${film.cap.maxSec}s · 原生音轨` : `单镜 ≤${film.cap.maxSec}s · 无音轨`
      }）`,
      videoNodes.map((v) => v.id),
      'rgba(56, 189, 248, 0.10)'
    );

    get().selectNodes([]);
    // 铺完自动适配视图：新节点分布在右下，不 fit 的话用户会"看不到生成结果"
    try {
      if (typeof window !== 'undefined') get().fitView(window.innerWidth, window.innerHeight);
    } catch {
      /* 忽略 */
    }
    get().pushToast(
      `已铺画布：剧本 + ${assetNodes.length} 个资产图 + ${videoNodes.length} 段视频（${film.cap.id}） + 剪辑器`,
      'success'
    );
    return {
      scriptNodeId: scriptNode.id,
      assetNodeIds: assetNodes.map((a) => a.id),
      videoNodeIds: videoNodes.map((v) => v.id),
      editorNodeId: editorNode.id,
      segments: segmentsMeta,
      nativeAudio: film.nativeAudio,
      videoCount: film.segments.length,
    };
  },

  generateVoiceTrack: async (scriptNodeId, opts = {}) => {
    const scriptNode = get().nodes.find((n) => n.id === scriptNodeId);
    const sd = scriptNode?.scriptData;
    const shots = sd?.shots || [];
    if (!scriptNode || !shots.length) {
      get().pushToast('请先拆解分镜，再生成配音轨', 'info');
      return null;
    }
    const { lines, totalSec } = clientVoiceLines(shots, sd?.segments);
    if (!lines.length) {
      get().pushToast('分镜里没有可配音的台词（请先在分镜 dialogue 里填写台词）', 'info');
      return null;
    }
    const title = (sd?.productionPlan?.title || scriptNode.title).replace(/^剧本\s*[·-]\s*/, '');
    try {
      const res = await api.voiceTrack({
        lines,
        totalDurationSec: totalSec,
        voice: opts.voice || 'zh-CN-YunxiNeural',
        fx: opts.fx || 'cinema_warm',
        name: `配音 · ${title} (${lines.length}句)`,
      });
      const audioState = {
        url: res.url,
        name: `配音 · ${lines.length} 句 · ${res.meta.duration.toFixed(1)}s`,
        duration: res.meta.duration,
        sampleRate: 32000,
        channels: 2,
        peaks: res.peaks,
        trimStart: 0,
        trimEnd: res.meta.duration || 0,
        volumeDb: 0,
        sourceLabel: `按镜头对齐 TTS · ${res.provider}`,
        role: 'voice' as const,
        provider: res.provider,
      };
      const existing = get().nodes.find((n) => n.kind === 'audio' && n.audioData?.role === 'voice');
      let nodeId = existing?.id;
      if (existing) {
        get().updateNode(existing.id, { audioData: audioState, status: 'completed', title: `配音 · ${title}` });
      } else {
        const baseY = scriptNode.y + Math.max(scriptNode.height, 238) + 120;
        const node = get().addNode('audio', scriptNode.x + 16, baseY, {
          title: `配音 · ${title}`,
          audioData: audioState,
          status: 'completed',
        });
        nodeId = node.id;
        get().addEdge(scriptNode.id, node.id, 'audio', '配音');
        const editor = get().nodes.find((n) => n.kind === 'editor');
        if (editor) get().addEdge(node.id, editor.id, 'audio', '配音');
      }
      get().updateNode(scriptNode.id, {
        scriptData: { ...(sd as NonNullable<typeof sd>), voiceUrl: res.url, voiceNodeId: nodeId, subtitles: res.subtitles },
      });
      if (nodeId) {
        mergeStageGroup(get, set, `pipe-${scriptNode.id}-audio`, '音频 · 配音 + 配乐', [nodeId], 'rgba(16, 185, 129, 0.10)');
      }
      get().pushToast(`配音轨已生成：${lines.length} 句 · ${res.meta.duration.toFixed(1)}s（已对齐镜头起点）`, 'success');
      return nodeId || null;
    } catch (err) {
      get().pushToast(`配音生成失败：${(err as Error).message}`, 'error');
      return null;
    }
  },

  generateMusicTrack: async (scriptNodeId, opts = {}) => {
    const scriptNode = get().nodes.find((n) => n.id === scriptNodeId);
    const sd = scriptNode?.scriptData;
    if (!scriptNode || !sd) {
      get().pushToast('找不到剧本节点', 'info');
      return null;
    }
    const plan = sd.productionPlan;
    const shots = sd.shots || [];
    const totalSec =
      Math.round(
        sd.segments?.length
          ? sd.segments.reduce((a, s) => a + Number(s.duration || 0), 0)
          : shots.reduce((a, b) => a + Number(b.duration || 5), 0)
      ) ||
      sd.targetDurationSec ||
      60;
    const title = (plan?.title || scriptNode.title).replace(/^剧本\s*[·-]\s*/, '');
    const prompt =
      opts.prompt ||
      [
        plan?.meta?.genre,
        plan?.meta?.era,
        plan?.styleAnchor?.styleBrief?.join('、'),
        plan?.styleAnchor?.lighting,
        String(sd.story || '').slice(0, 180),
        opts.mood,
      ]
        .filter(Boolean)
        .join(' ');
    try {
      const res = await api.musicTrack({
        durationSec: Math.max(6, Math.min(300, totalSec)),
        mood: opts.mood || '',
        prompt,
        title,
      });
      const audioState = {
        url: res.url,
        name: `配乐 · ${title} · ${res.moodLabel}`,
        duration: res.meta.duration,
        sampleRate: 32000,
        channels: 2,
        peaks: res.peaks,
        trimStart: 0,
        trimEnd: res.meta.duration || 0,
        // BGM 比对白低约 10dB
        volumeDb: -10,
        sourceLabel: `程序化配乐 · ${res.sections}`,
        role: 'music' as const,
        mood: res.moodLabel,
        prompt,
        provider: res.provider,
      };
      const existing = get().nodes.find((n) => n.kind === 'audio' && n.audioData?.role === 'music');
      let nodeId = existing?.id;
      if (existing) {
        get().updateNode(existing.id, { audioData: audioState, status: 'completed', title: `配乐 · ${title}` });
      } else {
        const voiceNode = get().nodes.find((n) => n.kind === 'audio' && n.audioData?.role === 'voice');
        const x = voiceNode ? voiceNode.x + 360 : scriptNode.x + 16;
        const y = voiceNode ? voiceNode.y : scriptNode.y + Math.max(scriptNode.height, 238) + 120;
        const node = get().addNode('audio', x, y, {
          title: `配乐 · ${title}`,
          audioData: audioState,
          status: 'completed',
        });
        nodeId = node.id;
        get().addEdge(scriptNode.id, node.id, 'audio', '配乐');
        const editor = get().nodes.find((n) => n.kind === 'editor');
        if (editor) get().addEdge(node.id, editor.id, 'audio', '配乐');
      }
      get().updateNode(scriptNode.id, {
        scriptData: { ...sd, bgmUrl: res.url, bgmNodeId: nodeId, bgmVoicePrompt: prompt },
      });
      if (nodeId) {
        mergeStageGroup(get, set, `pipe-${scriptNode.id}-audio`, '音频 · 配音 + 配乐', [nodeId], 'rgba(16, 185, 129, 0.10)');
      }
      get().pushToast(`配乐轨已生成：${res.moodLabel} · ${res.meta.duration.toFixed(1)}s（intro → climax → outro）`, 'success');
      return nodeId || null;
    } catch (err) {
      get().pushToast(`配乐生成失败：${(err as Error).message}`, 'error');
      return null;
    }
  },

  assembleFinalFilm: async (scriptNodeId, opts = {}) => {
    const state = get();
    const scriptNode = state.nodes.find((n) => n.id === scriptNodeId);
    if (!scriptNode?.scriptData) {
      get().pushToast('找不到剧本节点', 'info');
      return null;
    }
    const { plan, title, clips, audioTracks, subtitles } = buildEditorTimeline(get, scriptNodeId);
    if (!clips.length) {
      get().pushToast('画布上还没有已生成的镜头视频，无法合成成片', 'error');
      return null;
    }
    const aspect = plan?.meta?.aspect || '16:9';
    const sizeMap: Record<string, [number, number]> = {
      '9:16': [720, 1280],
      '1:1': [1024, 1024],
      '16:9': [1280, 720],
    };
    const [w, h] = sizeMap[aspect] || [1280, 720];
    const subtitlesOn =
      plan?.meta?.subtitlePolicy !== 'none' && plan?.meta?.subtitlePolicy !== 'file' && subtitles.length > 0;

    // 找到或创建剪辑器节点，并写入完整时间轴（一键成片时直接指定本次铺画布创建的剪辑器）
    let editorNode =
      (opts.editorNodeId ? state.nodes.find((n) => n.id === opts.editorNodeId) : undefined) ||
      state.nodes.find((n) => n.kind === 'editor');
    const editorBase = {
      projectTitle: title,
      exportResolution: `${w}x${h}` as '1280x720',
      fps: 24,
      clips,
      audioTracks: audioTracks as unknown as NonNullable<CanvasNode['editorData']>['audioTracks'],
      subtitles,
      burnSubtitles: subtitlesOn,
    };
    if (!editorNode) {
      const last = state.nodes[state.nodes.length - 1];
      editorNode = get().addNode('editor', last ? last.x + last.width + 80 : 120, last ? last.y : 120, {
        title: `剪辑器 · ${title}`,
        editorData: editorBase,
      });
    } else {
      get().updateNode(editorNode.id, { editorData: { ...(editorNode.editorData || editorBase), ...editorBase } });
    }

    try {
      get().pushToast(`正在用 FFmpeg 合成成片（${clips.length} 段视频 + ${audioTracks.length} 条音轨）…`, 'info');
      const res = await api.exportEditor({
        title,
        width: w,
        height: h,
        fps: 24,
        clips,
        audioTracks,
        subtitles: subtitlesOn ? subtitles : [],
      });
      const sdNow = get().nodes.find((n) => n.id === scriptNodeId)?.scriptData || scriptNode.scriptData;
      const existingFinal = sdNow.finalNodeId ? get().nodes.find((n) => n.id === sdNow.finalNodeId) : null;
      const finalPatch = {
        title: `成片 · ${title}`,
        mediaUrl: res.url,
        status: 'completed' as const,
        progress: 100,
        statusMessage: `成片已合成 · ${clips.length} 段 · ${audioTracks.length} 条音轨`,
        duration: res.meta.duration,
        prompt: `成片 · 视频 + 配音 + 配乐 · 确定性拼接`,
        modelPreset: 'editor-export',
      };
      let finalNodeId = existingFinal?.id;
      if (existingFinal) {
        get().updateNode(existingFinal.id, finalPatch);
      } else {
        const finalNode = get().addNode('video', editorNode.x + editorNode.width + 110, editorNode.y, finalPatch);
        finalNodeId = finalNode.id;
        get().addEdge(editorNode.id, finalNode.id, 'timeline', '成片');
      }
      get().updateNode(editorNode.id, {
        editorData: { ...editorBase, exportedUrl: res.url, exportedDuration: res.meta.duration },
      });
      get().updateNode(scriptNodeId, {
        scriptData: { ...sdNow, finalUrl: res.url, ...(finalNodeId ? { finalNodeId } : {}) },
      });
      mergeStageGroup(
        get,
        set,
        `pipe-${scriptNodeId}-final`,
        '成片 · 编辑器精剪输出',
        [editorNode.id, ...(finalNodeId ? [finalNodeId] : [])],
        'rgba(245, 158, 11, 0.12)'
      );
      await get()
        .refreshAssets()
        .catch(() => undefined);
      get().pushToast(
        `成片已合成并生成画布节点：${res.meta.duration.toFixed(1)}s · ${w}×${h} · ${clips.length} 段${subtitlesOn ? ' · 已烧录字幕' : ''}`,
        'success'
      );
      return finalNodeId || null;
    } catch (err) {
      get().pushToast(`成片合成失败：${(err as Error).message}`, 'error');
      return null;
    }
  },

  runAutoFilm: async (payload) => {
    const total = 8;
    if (get().pipelineRun?.running) {
      get().pushToast('流水线正在运行中，请等当前任务结束', 'info');
      return { ok: false, message: 'running' };
    }
    const setStage = (stage: string, step: number, message: string) => {
      set({ pipelineRun: { running: true, stage, step, total, message } });
      get().pushToast(`[${step}/${total}] ${stage}：${message}`, 'info');
    };
    let step = 0;
    let scriptNodeId = payload.scriptNodeId;
    try {
      // ---------- 0. 找到/创建剧本节点
      let scriptNode = scriptNodeId ? get().nodes.find((n) => n.id === scriptNodeId) : null;
      let story = String(payload.story || scriptNode?.scriptData?.story || '').trim();
      if (!story) throw new Error('请先输入故事梗概或完整剧本');
      if (!scriptNode) {
        const baseY = get().nodes.length ? Math.max(...get().nodes.map((n) => n.y + n.height)) + 140 : 110;
        scriptNode = get().addNode('script', 110, baseY, { title: '剧本 · AI 生成中…' });
        scriptNodeId = scriptNode.id;
      }
      const sid = scriptNode.id;
      const readSd = () =>
        get().nodes.find((n) => n.id === sid)?.scriptData || { story: '', targetDurationSec: 0, shotCount: 0, shots: [] };

      // ---------- 1. 剧本（短梗概先由大模型扩写为场次级剧本）
      step = 1;
      setStage('剧本', step, '大模型生成 / 整理剧本');
      if (story.length < 120) {
        const w = await api.writeScript({
          idea: story,
          durationSec: payload.targetDurationSec || 60,
          styleHint: payload.styleHint || '',
        });
        if (w.scriptText && w.scriptText.length > 40) {
          story = w.scriptText;
          get().updateNode(sid, { title: `剧本 · ${w.title}`, scriptData: { ...readSd(), story } });
        }
      }
      get().updateNode(sid, {
        scriptData: { ...readSd(), story },
      });

      // ---------- 2. 制作计划（先锁 mode/画幅/风格/BGM/字幕策略，分镜提示词必须带上这些锁项）
      step = 2;
      setStage('制作计划', step, '锁定制作模式、画幅、风格与 BGM/字幕策略');
      const planRes = (await api.pipelinePlan({
        story,
        styleHint: payload.styleHint || '',
      })) as unknown as ProductionPlan;
      {
        const sNowPlan = get().nodes.find((n) => n.id === sid)!.scriptData!;
        get().updateNode(sid, { scriptData: { ...sNowPlan, productionPlan: planRes } });
      }
      if (planRes.warning) get().pushToast(planRes.warning, 'info');

      // ---------- 3. 分镜（镜组 ≤15s / 逐字台词 / 光影 / 音效 / 站位；按制作计划锁项生成）
      step = 3;
      setStage('分镜', step, '大模型按制作计划拆解分镜并抽出资产清单');
      const bd = await api.storyboardBreakdown({
        story,
        shotCount: payload.shotCount,
        targetDurationSec: payload.targetDurationSec || 60,
        styleHint: payload.styleHint || '',
        plan: planRes as unknown as Record<string, unknown>,
      });
      const shots = (bd.shots || []) as unknown as ScriptShot[];
      if (!shots.length) throw new Error('分镜生成失败：模型没有返回镜头');
      const baseAssets: ScriptAssets = bd.assets || { characters: [], scenes: [], props: [] };
      const totalDur = Math.round(shots.reduce((a, b) => a + Number(b.duration || 5), 0)) || bd.totalDurationSec;
      const sNow2 = get().nodes.find((n) => n.id === sid)!.scriptData!;
      get().updateNode(sid, {
        scriptData: { ...sNow2, story, shots, assets: baseAssets, targetDurationSec: totalDur, shotCount: shots.length, clipGroups: bd.clipGroups || [] },
      });
      const boardExists = get().nodes.some((n) => n.kind === 'storyboard' && n.storyboardData?.sourceNodeId === sid);
      if (!boardExists) {
        get().spawnStoryboardNode({ sourceNodeId: sid, shots, story, title: get().nodes.find((n) => n.id === sid)?.title || '剧本' });
      }
      if (bd.warning) get().pushToast(bd.warning, 'info');

      // ---------- 4. 资产锚点（角色 16:9 设定图 / 场景 2×2 / 道具单物）+ 铺画布
      step = 4;
      setStage('资产锚点', step, '生成角色 / 场景 / 道具锚点提示词并铺节点');
      let mergedAssets: ScriptAssets = baseAssets;
      try {
        const anchors = await api.pipelineAssets({
          story,
          shots: shots as unknown as Array<Record<string, unknown>>,
          plan: planRes as unknown as Record<string, unknown>,
          assets: baseAssets as unknown as Record<string, unknown>,
        });
        mergedAssets = {
          characters: anchors.characters?.length ? anchors.characters : baseAssets.characters,
          scenes: anchors.scenes?.length ? anchors.scenes : baseAssets.scenes,
          props: anchors.props?.length ? anchors.props : baseAssets.props,
        };
        if (anchors.warning) get().pushToast(anchors.warning, 'info');
      } catch (err) {
        get().pushToast(`资产锚点大模型不可用，沿用分镜资产：${(err as Error).message}`, 'info');
      }
      const sNow4 = get().nodes.find((n) => n.id === sid)!.scriptData!;
      get().updateNode(sid, { scriptData: { ...sNow4, assets: mergedAssets } });
      const pipe = get().spawnAssetPipeline({
        story,
        shots,
        assets: mergedAssets,
        title: planRes.title || get().nodes.find((n) => n.id === sid)?.title || '未命名短片',
        originNodeId: sid,
        linkMode: payload.linkMode || 'ref',
        assetModelPreset: payload.assetModelPreset,
        videoModelPreset: payload.videoModelPreset,
      });
      const segCount = pipe.videoCount || pipe.videoNodeIds.length;

      // ---------- 5. 资产图（生图模型接管，画布节点回填；只跟踪本次铺下的资产节点）
      step = 5;
      setStage('资产图', step, '提交生图模型任务并等待资产图回填');
      const assetNodeIds = pipe.assetNodeIds;
      if (assetNodeIds.length) {
        const submittedAssets = await get().generateAssetImages(sid, assetNodeIds);
        const pendingAssets = get()
          .nodes.filter((n) => assetNodeIds.includes(n.id) && (n.status === 'queued' || n.status === 'running'))
          .map((n) => n.id);
        if (submittedAssets > 0 && pendingAssets.length) {
          await waitForNodesSettled(
            get,
            pendingAssets,
            (done, all) => set({ pipelineRun: { running: true, stage: '资产图', step, total, message: `资产图生成中 ${done}/${all}` } }),
            15 * 60 * 1000
          );
        }
      }

      // ---------- 6. 分段视频（H3：一镜组一段 ≤15s 带原生音轨；Wan2.2：一镜一段 ≤5s 无音轨；只跟踪本次铺下的节点）
      step = 6;
      let completedVideos = 0;
      if (!payload.skipVideo) {
        setStage('视频生成', step, `按所选本地模型分段提交 ${segCount} 段视频（耗时较长，可最小化窗口）`);
        const shotVideoIds = pipe.videoNodeIds;
        const submittedVideos = await get().generateShotVideos(sid, payload.linkMode || 'ref', shotVideoIds);
        const pendingVideos = get()
          .nodes.filter((n) => shotVideoIds.includes(n.id) && (n.status === 'queued' || n.status === 'running'))
          .map((n) => n.id);
        if (submittedVideos > 0 && pendingVideos.length) {
          await waitForNodesSettled(
            get,
            pendingVideos,
            (done, all) =>
              set({ pipelineRun: { running: true, stage: '视频生成', step, total, message: `视频段生成中 ${done}/${all}` } }),
            60 * 60 * 1000
          );
        }
        completedVideos = get().nodes.filter((n) => shotVideoIds.includes(n.id) && n.mediaUrl).length;
        get().pushToast(`视频完成 ${completedVideos}/${segCount} 段`, completedVideos ? 'success' : 'error');
      }

      // ---------- 7. 音频路由：原生带音轨模型（H3）只生成字幕时间轴、不再叠 TTS；无音轨模型（Wan）走对齐配音；BGM 始终后期混入
      step = 7;
      const useNativeAudio = pipe.nativeAudio && planRes.meta?.audioPolicy !== 'tts';
      let voiceNodeId: string | null = null;
      if (useNativeAudio) {
        setStage('配音配乐', step, '视频模型原生带音轨：生成字幕时间轴 + 整片 BGM（跳过重复 TTS）');
        const sNow7 = get().nodes.find((n) => n.id === sid)?.scriptData;
        const segShots = (sNow7?.segments || []).map((seg) => ({
          startSec: seg.startSec,
          shots: shots.filter((s) => seg.shotNumbers.includes(s.shotNumber)),
        }));
        const subs = buildSubtitlesFromShots(shots, segShots.length ? segShots : undefined);
        if (sNow7) get().updateNode(sid, { scriptData: { ...sNow7, subtitles: subs, voiceUrl: undefined } });
        get().pushToast('视频模型原生带音轨：对白与音效由视频生成，已跳过 TTS 避免双份人声；字幕时间轴已生成', 'info');
      } else {
        setStage('配音配乐', step, '生成按镜头对齐的配音轨与整片 BGM');
        voiceNodeId = await get().generateVoiceTrack(sid, { voice: payload.voice });
      }
      const bgmNodeId = planRes.meta?.bgmPolicy !== 'off' ? await get().generateMusicTrack(sid) : null;

      // ---------- 8. 成片（编辑器合成 → 画布成片节点）
      step = 8;
      let finalNodeId: string | null = null;
      if (!payload.skipVideo && completedVideos > 0) {
        setStage('精剪成片', step, 'FFmpeg 合并视频段 + 配音/原生音轨 + 配乐 + 字幕');
        finalNodeId = await get().assembleFinalFilm(sid, {
          editorNodeId: pipe.editorNodeId || undefined,
        });
      } else if (payload.skipVideo) {
        set({ pipelineRun: { running: true, stage: '配音配乐', step, total, message: '已跳过视频生成与成片合成' } });
      }

      const summary = [
        `分镜 ${shots.length} 镜 → ${segCount} 段视频`,
        `资产 ${mergedAssets.characters.length + mergedAssets.scenes.length + mergedAssets.props.length} 项`,
        `视频 ${completedVideos}/${segCount} 段`,
        useNativeAudio ? '配音 原生音轨' : voiceNodeId ? '配音 ✔' : '配音 —',
        bgmNodeId ? '配乐 ✔' : '配乐 —',
        finalNodeId ? '成片 ✔' : '成片 —',
      ].join(' · ');
      set({ pipelineRun: { running: false, stage: '完成', step: total, total, message: summary } });
      get().pushToast(`一键成片完成：${summary}`, finalNodeId ? 'success' : 'info');
      return { ok: Boolean(finalNodeId || voiceNodeId || bgmNodeId), scriptNodeId: sid, finalNodeId, message: summary };
    } catch (err) {
      const message = (err as Error).message || '流水线异常';
      set({ pipelineRun: { running: false, stage: '失败', step: step || 1, total, message } });
      get().pushToast(`流水线在第 ${step || 1} 步失败：${message}`, 'error');
      return { ok: false, scriptNodeId, finalNodeId: null, message };
    }
  },

  setExpandedPanelNode: (expandedPanelNodeId) => set({ expandedPanelNodeId }),
  setAgentOpen: (agentOpen) => set({ agentOpen }),
  openAssetModal: (assetModalMode, assetModalCallbackNodeId = null) =>
    set({ assetModalOpen: true, assetModalMode, assetModalCallbackNodeId }),
  closeAssetModal: () => set({ assetModalOpen: false, assetModalCallbackNodeId: null }),
  setHardwareModalOpen: (hardwareModalOpen, tab) => {
    // 兼容旧调用点：'llm' / 'engine' / 'check' 统一落到「模型」分区下的对应二级页签
    const legacy: Record<string, { section: SettingsSection; sub: SettingsModelsTab }> = {
      llm: { section: 'models', sub: 'llm' },
      engine: { section: 'models', sub: 'engine' },
      check: { section: 'models', sub: 'hardware' },
    };
    if (!tab) return set({ hardwareModalOpen });
    const map = legacy[tab];
    if (map) return set({ hardwareModalOpen, hardwareModalTab: map.section, settingsSubTab: map.sub });
    return set({ hardwareModalOpen, hardwareModalTab: tab as SettingsSection });
  },
  clearCanvas: () => {
    get().pushHistory();
    set({ nodes: [], edges: [], groups: [], selectedNodeIds: [], selectedEdgeId: null, expandedPanelNodeId: null });
  },

  saveToServer: async () => {
    await persistStudioProject(true);
  },
}));

// Serialize all saves so a manual save and an autosave cannot race.
let projectSaveChain: Promise<void> = Promise.resolve();
let conflictingRevision: number | null = null;

function sameProjectSnapshot(a: StudioState, b: StudioState) {
  return a.nodes === b.nodes && a.edges === b.edges && a.groups === b.groups &&
    a.canvases === b.canvases && a.projectName === b.projectName &&
    a.activeCanvasId === b.activeCanvasId && a.panX === b.panX &&
    a.panY === b.panY && a.zoom === b.zoom;
}

function persistStudioProject(manual: boolean): Promise<void> {
  const task = projectSaveChain.then(async () => {
    if (conflictingRevision !== null) {
      if (!manual) return;
      if (!window.confirm('其他窗口已更新项目。是否用当前画布覆盖服务端版本？')) return;
    }
    const s = useStudioStore.getState();
    const revision = conflictingRevision ?? s.projectRevision;
    useStudioStore.setState({ saveStatus: 'saving' });
    const canvases = s.canvases.map((c) =>
      c.id === s.activeCanvasId
        ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
        : c
    );
    try {
      const res = await api.saveProject({
        projectName: s.projectName, activeCanvasId: s.activeCanvasId,
        canvases, nodes: s.nodes, edges: s.edges, groups: s.groups,
      }, revision);
      conflictingRevision = null;
      useStudioStore.setState({
        projectRevision: res.revision,
        saveStatus: sameProjectSnapshot(s, useStudioStore.getState()) ? 'saved' : 'unsaved',
      });
      if (manual) useStudioStore.getState().pushToast('画布工程已保存至本地', 'success');
    } catch (err) {
      const e = err as Error & { status?: number; payload?: { revision?: number } };
      useStudioStore.setState({ saveStatus: 'unsaved' });
      if (e.status === 409 && typeof e.payload?.revision === 'number') {
        conflictingRevision = e.payload.revision;
        useStudioStore.getState().pushToast('其他窗口已更新项目。当前修改已保留，请手动保存以决定是否覆盖。', 'info');
        return;
      }
      if (manual) throw err;
    }
  });
  projectSaveChain = task.catch(() => {});
  return task;
}

// Debounce edits and viewport changes.
useStudioStore.subscribe((state, prev) => {
  if (!isBootstrapped || sameProjectSnapshot(state, prev)) return;
  if (autoSaveTimer) window.clearTimeout(autoSaveTimer);
  autoSaveTimer = window.setTimeout(() => { void persistStudioProject(false); }, 1800);
});
