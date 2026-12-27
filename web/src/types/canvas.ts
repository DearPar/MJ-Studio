export type NodeKind =
  | 'text'
  | 'script'
  | 'script_legacy'
  | 'image'
  | 'video'
  | 'director'
  | 'editor'
  | 'audio'
  | 'skill'
  | 'lora'
  | 'storyboard';

export interface LoraNodeState {
  loraName: string;
  strength: number;
  triggerWord?: string;
  enabled: boolean;
}

export interface PromptSkillItem {
  id: string;
  filename: string;
  filePath?: string | null;
  format: 'md' | 'txt' | 'json';
  name: string;
  description: string;
  category?: string;
  targets: string[];
  promptPrefix: string;
  promptSuffix: string;
  negativePrompt: string;
  lora: string;
  loraStrength: number | null;
  cfg: number | null;
  steps: number | null;
  shiftVideo: number | null;
  shiftAudio: number | null;
  body: string;
  raw: string;
  updatedAt?: string;
}

export interface SkillNodeState {
  skillId?: string;
  filename?: string;
  name: string;
  description?: string;
  promptPrefix?: string;
  promptSuffix?: string;
  negativePrompt?: string;
  lora?: string;
  loraStrength?: number | null;
  cfg?: number | null;
  steps?: number | null;
  rawContent: string;
  strength: number;
  enabled: boolean;
  useLlmRewrite: boolean;
}

export interface LlmConfig {
  enabled: boolean;
  /** 接口协议：OpenAI 兼容 / Anthropic */
  protocol?: 'openai' | 'anthropic';
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  activeAgentSkillIds: string[];
  updatedAt?: string;
}

export type VideoGenMode = 't2v' | 'i2v' | 'flf2v' | 'ref2va' | 'controlnet_union' | 'upscale_relayvsr' | 'upscale_seedvr2' | 'upscale_kandinsky';
export type ImageGenMode = 't2i' | 'edit' | 'upscale_seedvr2' | 'upscale_kandinsky';

/** 分镜里引用的资产（角色 / 场景 / 道具），名字对应 ScriptAsset.name */
export interface ScriptAsset {
  name: string;
  prompt: string;
  /** 命中资产库时直接复用库里的图，铺画布时免重新生成 */
  imageUrl?: string;
  fromLibrary?: boolean;
  /** 角色专属记忆点 / 音色建议（资产锚点接口返回，供编译提示词与角色声音签名） */
  anchor?: string;
  voiceHint?: string;
  role?: string;
}

/** 一次视频生成对应的段落（H3=镜组 ≤15s；Wan=单镜 ≤5s） */
export interface ScriptSegment {
  id: string;
  index: number;
  title: string;
  shotNumbers: number[];
  duration: number;
  startSec: number;
  nodeId?: string;
  modelPreset?: string;
  nativeAudio?: boolean;
}

export interface ScriptAssets {
  characters: ScriptAsset[];
  scenes: ScriptAsset[];
  props: ScriptAsset[];
}

export interface ScriptShot {
  id: string;
  shotNumber: number;
  arc: string;
  scale: string;
  camera: string;
  duration: number;
  character: string;
  recommendedMode: VideoGenMode;
  visual: string;
  dialogueAudio: string;
  h3Prompt: string;
  /** 大模型分镜会补齐以下字段（规则引擎兜底时可能缺失） */
  characters?: string[];
  scene?: string;
  props?: string[];
  /** 短剧分镜规范字段（MiniMax drama-series）：逐字台词 / 光影 / 音效 / 站位 / 镜组 */
  dialogue?: string;
  lighting?: string;
  sfx?: string;
  space?: string;
  groupId?: string;
  groupTitle?: string;
  groupStartSec?: number;
  groupDuration?: number;
}

/** 视频镜组：同一组镜头累计 ≤15 秒，一组对应一次视频生成 + 后期一个片段 */
export interface ClipGroup {
  id: string;
  index: number;
  title: string;
  shotNumbers: number[];
  duration: number;
  startSec: number;
}

export interface ProductionPlan {
  title?: string;
  meta?: {
    genre?: string;
    era?: string;
    region?: string;
    mode?: 'A' | 'B' | string;
    subStyle?: string;
    aspect?: string;
    language?: string;
    audioPolicy?: string;
    bgmPolicy?: 'generate' | 'provided' | 'off' | string;
    subtitlePolicy?: 'burn' | 'file' | 'none' | string;
  };
  styleAnchor?: { mediumLock?: string; styleBrief?: string[]; colorPalette?: string[]; lighting?: string };
  materialCheck?: string;
  assets?: {
    characters?: Array<{ name: string; role?: string; importance?: string; appearance?: string; stateVariant?: string; keepCard?: boolean }>;
    scenes?: Array<{ name: string; reuse?: string; eraForbidden?: string; lighting?: string }>;
    props?: Array<{ name: string; lifecycle?: string; owner?: string }>;
  };
  provider?: string;
  modeUsed?: 'llm' | 'rules' | string;
  warning?: string;
}

export type StoryboardLayout = 'screenplay' | 'table';

/** 画布上的分镜表节点数据：可绑定脚本节点实时同步，也可独立保存快照 */
export interface StoryboardData {
  /** 来源脚本节点 id：存在且 linked!==false 时画布卡片实时读取该节点的分镜 */
  sourceNodeId?: string;
  title?: string;
  story?: string;
  shots: ScriptShot[];
  /** screenplay=剧本分镜格式（默认）；table=紧凑表格 */
  layout?: StoryboardLayout;
  /** 是否跟随来源脚本节点自动更新（默认 true） */
  linked?: boolean;
  updatedAt?: string;
}

export type BoneRotationMap = Record<string, [number, number, number]>; // degrees [x, y, z]

export interface DirectorActor {
  id: string;
  name: string;
  color: string;
  x: number;
  y?: number;
  z: number;
  rotationY: number;
  scale: number;
  posePreset?: string;
  boneRotations?: BoneRotationMap;
}

export interface DirectorState {
  cameraAzimuth: number;   // degrees
  cameraElevation: number; // degrees
  cameraDistance: number;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  fov: number;             // focal length proxy (24mm..85mm)
  cameraMotion: 'static' | 'push_in' | 'pull_out' | 'orbit_left' | 'orbit_right' | 'crane_up';
  lightingPreset: 'noir_cyan' | 'golden_hour' | 'studio_soft' | 'neon_rain';
  renderStyle?: 'studio' | 'openpose' | 'depth' | 'wireframe';
  actors: DirectorActor[];
  snapshotUrl?: string;
  depthMapUrl?: string;
  openposeUrl?: string;
}

export interface TimelineClip {
  id: string;
  sourceNodeId?: string;
  title: string;
  url: string;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  fadeIn: number;
  fadeOut: number;
  nativeVolume: number;
  muteNative: boolean;
}

export interface TimelineAudioTrack {
  id: string;
  kind: 'voiceover' | 'sfx' | 'bgm';
  title: string;
  url: string;
  startTime: number;
  duration: number;
  volume: number;
  muted: boolean;
}

export interface SubtitleEntry {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface EditorState {
  projectTitle: string;
  exportResolution: '960x544' | '1280x720' | '1920x1080' | '720x1280';
  fps: number;
  clips: TimelineClip[];
  audioTracks: TimelineAudioTrack[];
  subtitles?: SubtitleEntry[];
  burnSubtitles?: boolean;
  exportedUrl?: string;
  exportedDuration?: number;
}

export interface QueueJobResult {
  url?: string | null;
  lastFrameUrl?: string | null;
  sourceMediaUrl?: string | null;
  mediaMeta?: {
    width?: number;
    height?: number;
    duration?: number;
  } | null;
  meta?: {
    width?: number;
    height?: number;
    durationSec?: number;
    engine?: string;
  } | null;
}

export interface QueueJobItem {
  id: string;
  chainId?: string;
  chainIndex?: number;
  chainTotal?: number;
  nodeId?: string;
  kind: 'video' | 'image';
  title: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'paused_recovery';
  progress: number;
  message: string;
  createdAt: string;
  promptId?: string | null;
  error?: string | null;
  result?: QueueJobResult | null;
}

export interface CanvasTabPage {
  id: string;
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
  panX: number;
  panY: number;
  zoom: number;
}

export interface AudioNodeState {
  url: string;
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
  trimStart: number;
  trimEnd: number;
  volumeDb: number;
  sourceLabel?: string;
  /** 音频角色：voice=配音轨 / music=配乐 BGM / source=素材原声 */
  role?: 'voice' | 'music' | 'sfx' | 'source';
  mood?: string;
  prompt?: string;
  provider?: string;
}

export interface PresetSelection {
  style?: string;
  palette?: string;
  composition?: string;
  rhythm?: string;
  camera?: string;
  vfx?: string;
}

export interface AdvancedGenParams {
  steps: number;
  cfg: number;
  seed: number;
  seedLocked: boolean;
  shiftVideo: number;
  shiftAudio: number;
  loraName: string;
  loraStrength: number;
  latentUpscale: boolean;
  upscaleTarget: '768P' | '2K';
  upscaleScale?: 2 | 4;
  kandinskyCreativity?: number;
  seedvrColorCorrection?: 'none' | 'lab' | 'adain' | 'wavelet';
  autoFreeVram: boolean;
}

export interface CanvasNode {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string | null;

  // Shared prompt & media fields
  text?: string;
  prompt?: string;
  mediaUrl?: string;
  sourceMediaUrl?: string;
  depthMapUrl?: string;
  controlImageUrl?: string;
  lastFrameUrl?: string;
  duration?: number;
  resolution?: string;

  // Video / Image generation controls
  modelPreset?: string;
  /** 显式指定的主权重文件（ComfyUI unet_name 全名）；留空则跟随 modelPreset 自动匹配 */
  modelFile?: string;
  videoMode?: VideoGenMode;
  imageMode?: ImageGenMode;
  aspect?: 'Auto' | '16:9' | '9:16' | '1:1' | '21:9';
  resolutionTier?: '384P' | '480P' | '544P' | '768P' | '1K' | '2K';
  clipDuration?: number;
  batchCount?: number;
  nativeAudio?: boolean;
  presets?: PresetSelection;
  advanced?: AdvancedGenParams;
  annotations?: string[];
  pinnedRefUrls?: Array<{ label: string; url: string; role: 'first' | 'last' | 'ref' }>;

  // Live execution status
  status?: 'idle' | 'queued' | 'running' | 'completed' | 'failed';
  progress?: number;
  statusMessage?: string;
  activeJobId?: string | null;

  // Decoupled domain data for Script / Director / Editor / Audio
  scriptData?: {
    story: string;
    targetDurationSec: number;
    shotCount: number;
    shots: ScriptShot[];
    /** 分镜派生的资产清单（角色定妆 / 场景 / 道具），铺画布时生成对应图片节点 */
    assets?: ScriptAssets;
    /** 镜头衔接方式：ref=多图参考保持一致；chain=上一镜末帧接下一镜首帧 */
    linkMode?: 'ref' | 'chain';
    /** 制作计划（锁项 / 视觉风格锚点 / 资产清单），由大模型或规则生成 */
    productionPlan?: ProductionPlan;
    /** 分镜编译出的视频镜组（每组 ≤15s） */
    clipGroups?: ClipGroup[];
    /** 实际铺画布的视频段（按所选模型能力切分，一组/一镜 = 一个视频节点） */
    segments?: ScriptSegment[];
    /** 配音轨节点 id / 配乐节点 id / 成片节点 id */
    voiceNodeId?: string;
    bgmNodeId?: string;
    finalNodeId?: string;
    voiceUrl?: string;
    bgmUrl?: string;
    bgmVoicePrompt?: string;
    finalUrl?: string;
    /** 配音同步生成的字幕时间轴 */
    subtitles?: SubtitleEntry[];
  };
  directorData?: DirectorState;
  editorData?: EditorState;
  audioData?: AudioNodeState;
  skillData?: SkillNodeState;
  loraData?: LoraNodeState;
  storyboardData?: StoryboardData;
}

export interface CanvasEdge {
  id: string;
  sourceId: string;
  targetId: string;
  role?: 'context' | 'first_frame' | 'last_frame' | 'ref_image' | 'audio' | 'timeline' | 'skill' | 'lora';
  label?: string;
}

export interface NodeGroup {
  id: string;
  title: string;
  nodeIds: string[];
  color: string;
}

export interface AssetItem {
  id: string;
  name: string;
  type: 'image' | 'video' | 'audio';
  url: string;
  lastFrameUrl?: string;
  source: string;
  prompt?: string;
  duration?: number;
  resolution?: string;
  hasAudio?: boolean;
  peaks?: number[];
  saved?: boolean;
  projectName?: string;
  createdAt: string;
}

export interface SkillTemplate {
  id: string;
  name: string;
  description: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  createdAt: string;
}

export interface CharacterItem {
  id: string;
  name: string;
  tag: string;
  description: string;
  prompt: string;
  imageUrl?: string;
  voiceHint?: string;
  /** 资产类别：人物 / 场景 / 道具（默认人物，兼容旧数据） */
  kind?: 'character' | 'scene' | 'prop';
  /** 来源说明，例如「来自画布 · 雨夜胶片」 */
  source?: string;
}

export interface HardwareInfo {
  gpu: {
    name: string;
    vramTotalMB: number;
    vramUsedMB: number;
    vramFreeMB: number;
    utilizationPct: number;
    temperatureC: number;
    driver: string;
    computeCap: string;
  };
  cpu: { model: string; threads: number };
  ram: { totalGB: number; freeGB: number };
  tier: string;
  recommended: Record<string, string | number>;
  localVlm?: {
    model: string;
    downloaded: boolean;
    workerAlive: boolean;
    loadedInVram: boolean;
  };
  localModels: {
    diffusion: Array<{ name: string; basename: string; sizeGB: number | null }>;
    textEncoders: Array<{ name: string; basename: string; sizeGB: number | null }>;
    vaes: Array<{ name: string; basename: string; sizeGB: number | null }>;
    loras: Array<{ name: string; basename: string; sizeGB: number | null }>;
    latentUpscalers: Array<{ name: string; basename: string; sizeGB: number | null }>;
    embeddings: Array<{ name: string; basename: string; sizeGB: number | null }>;
  };
}

export interface ComfyEndpointProfile {
  id: string;
  name: string;
  mode: 'local' | 'cloud';
  provider?: string;
  url: string;
  authType?: 'none' | 'bearer' | 'basic' | 'header';
  authToken?: string;
  customHeaderName?: string;
  hasAuth?: boolean;
}

export interface RemoteGpuInfo {
  name: string;
  vramTotalMB: number;
  vramFreeMB: number;
  vramUsedMB: number;
  torchVersion?: string;
  comfyVersion?: string;
}

export interface ComfyStatus {
  connected: boolean;
  baseUrl: string;
  mode?: 'local' | 'cloud';
  activeProfileId?: string;
  activeProfileName?: string;
  activeProvider?: string;
  remoteGpu?: RemoteGpuInfo | null;
  profiles?: ComfyEndpointProfile[];
  stats?: unknown;
  availableModels?: {
    unets: string[];
    clips: string[];
    vaes: string[];
    loras: string[];
    latentUpscalers: string[];
    kandinskyImageModels?: string[];
    kandinskyVideoDits?: string[];
    supportsLatentUpscale: boolean;
    supportsImageH3: boolean;
    supportsSeedVR2?: boolean;
    supportsKandinskyImageSR?: boolean;
    supportsKandinskyVideoSR?: boolean;
    supportedNodes: Record<string, boolean>;
  };
}

export interface CustomWorkflowFieldMap {
  nodeId: string;
  field: string;
}

export interface CustomWorkflowMappings {
  prompt?: CustomWorkflowFieldMap | null;
  negativePrompt?: CustomWorkflowFieldMap | null;
  firstFrame?: CustomWorkflowFieldMap | null;
  lastFrame?: CustomWorkflowFieldMap | null;
  refAudio?: CustomWorkflowFieldMap | null;
  seed?: CustomWorkflowFieldMap | null;
  steps?: CustomWorkflowFieldMap | null;
  width?: CustomWorkflowFieldMap | null;
  height?: CustomWorkflowFieldMap | null;
}

export interface CustomWorkflowNodeSummary {
  id: string;
  classType: string;
  title: string;
  inputs: Array<{
    field: string;
    valueType: 'string' | 'number' | 'boolean';
    sample: string | number | boolean;
  }>;
}

export interface CustomWorkflowAnalysis {
  kind: 'image' | 'video';
  nodeCount: number;
  defaultSteps: number;
  nodes: CustomWorkflowNodeSummary[];
  mappings: CustomWorkflowMappings;
}

export interface CustomWorkflowItem {
  id: string;
  presetId: string; // "custom:<id>"
  kind: 'image' | 'video';
  label: string;
  tag: string;
  desc: string;
  defaultSteps: number;
  nodeCount: number;
  mappings: CustomWorkflowMappings;
  nodes: CustomWorkflowNodeSummary[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDepsReport {
  comfyConnected: boolean;
  isLocal: boolean;
  canInstallLocally: boolean;
  comfyDir: string;
  modelsRoot: string;
  missingNodes: string[];
  missingPlugins: Array<{
    repoUrl: string;
    repoName: string;
    nodes: string[];
    installedOnDisk: boolean;
  }>;
  unmappedNodes: string[];
  missingModels: Array<{
    filename: string;
    rawRef: string;
    targetDir: string;
    url?: string | null;
    modelScopeSearchUrl: string;
    huggingFaceSearchUrl: string;
  }>;
}

/* ---- /api/recommend：本机检验与模型推荐 ---- */

export interface RecommendModel {
  family: string;
  variant: string;
  sizeGB: number;
  for: string;
  fit: string;
  installed?: boolean;
  /** 显存不足等情况下标注为「不推荐」 */
  notRecommended?: boolean;
  /** 对应的生成模型中心条目（决定「一键下载」下载哪套权重） */
  genIds?: string[];
}

export interface RecommendWorkflow {
  id: string;
  name: string;
  need: string;
  level: 'ok' | 'slow' | 'skip' | string;
  ready?: boolean;
  genIds?: string[];
}

export interface RecommendResult {
  vramGB: number;
  ramGB: number;
  comfyOnline: boolean;
  installedCount: number;
  tier: string;
  label: string;
  maxSide: string;
  models: RecommendModel[];
  workflows: RecommendWorkflow[];
  notes: string[];
}
