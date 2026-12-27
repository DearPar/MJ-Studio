/**
 * 短剧「统一提示词编译器 + 本地模型路由」
 *
 * 融会贯通两套规则：
 *  - MiniMax Design drama-series：锁项（模式/画幅/风格锚点）、镜组 ≤15s、逐字台词、光影/音效/站位、资产锚点、BGM 比对白低 10dB、结尾 0.5s 黑场
 *  - LibTV：素材绑定「取什么、不取什么」、`Shot N（起始–结束秒）` 段时间轴、按模型能力（单次时长上限 / 参考图 / 是否原生带音）选路
 *
 * 所有模型均为本机 ComfyUI / 本地引擎模型，不调用外部 API。
 */
import type {
  ClipGroup,
  ProductionPlan,
  ScriptAsset,
  ScriptAssets,
  ScriptShot,
  SubtitleEntry,
} from '../types/canvas';

// ---------------------------------------------------------------- 本地模型能力表

export interface VideoCapability {
  id: string;
  label: string;
  family: 'h3' | 'wan';
  /** 模型是否原生出音轨（对白 + 环境音） */
  nativeAudio: boolean;
  minSec: number;
  maxSec: number;
  /** 是否支持多张参考图（<Picture 1..N>） */
  supportsMultiRef: boolean;
  /** 是否支持首帧/首尾帧图生 */
  supportsFirstFrame: boolean;
  defaultResolution: string;
  brief: string;
}

/** 本机已安装且已接入工作流的视频模型（ComfyUI models 目录） */
export const LOCAL_VIDEO_MODELS: VideoCapability[] = [
  {
    id: 'h3-cinema-pro',
    label: 'MiniMax H3 电影满血 · 20步 原生768P',
    family: 'h3',
    nativeAudio: true,
    minSec: 5,
    maxSec: 15,
    supportsMultiRef: true,
    supportsFirstFrame: true,
    defaultResolution: '544P',
    brief: '多图参考 + 原生对白/音效；单段 5–15s；画质最高',
  },
  {
    id: 'h3-ref2va-turbo4',
    label: 'MiniMax H3 Ref2VA · 4步极速',
    family: 'h3',
    nativeAudio: true,
    minSec: 5,
    maxSec: 15,
    supportsMultiRef: true,
    supportsFirstFrame: false,
    defaultResolution: '544P',
    brief: '4步抽卡，速度快；适合先验证分镜与提示词',
  },
  {
    id: 'h3-fl2va-turbo8',
    label: 'MiniMax H3 FL2VA · 8步 Turbo',
    family: 'h3',
    nativeAudio: true,
    minSec: 5,
    maxSec: 15,
    supportsMultiRef: true,
    supportsFirstFrame: true,
    defaultResolution: '544P',
    brief: '8步 Turbo，首帧/参考多图与原生音轨',
  },
  {
    id: 'h3-fl2va-quality20',
    label: 'MiniMax H3 · 20步原版精修',
    family: 'h3',
    nativeAudio: true,
    minSec: 5,
    maxSec: 15,
    supportsMultiRef: true,
    supportsFirstFrame: true,
    defaultResolution: '544P',
    brief: '无蒸馏 20 步，高码率原生分辨率',
  },
  {
    id: 'wan22-14b-fast',
    label: '万相 Wan2.2 A14B · 4步快速',
    family: 'wan',
    nativeAudio: false,
    minSec: 3,
    maxSec: 5,
    supportsMultiRef: false,
    supportsFirstFrame: true,
    defaultResolution: '480P',
    brief: '无音轨；单段最长 5s；首帧图生延续角色外观（需后期配音配乐）',
  },
  {
    id: 'wan22-14b-quality',
    label: '万相 Wan2.2 A14B · 20步原版',
    family: 'wan',
    nativeAudio: false,
    minSec: 3,
    maxSec: 5,
    supportsMultiRef: false,
    supportsFirstFrame: true,
    defaultResolution: '480P',
    brief: '无音轨；单段最长 5s；20 步动态更好（耗时约 5 倍）',
  },
  {
    id: 'wan22-5b',
    label: '万相 Wan2.2 5B · 轻量',
    family: 'wan',
    nativeAudio: false,
    minSec: 2,
    maxSec: 5,
    supportsMultiRef: false,
    supportsFirstFrame: true,
    defaultResolution: '480P',
    brief: '无音轨；单段最长 5s；显存占用最低',
  },
];

export function getVideoCap(preset?: string | null): VideoCapability {
  return LOCAL_VIDEO_MODELS.find((m) => m.id === preset) || LOCAL_VIDEO_MODELS[0];
}

export interface ImageCapability {
  id: string;
  label: string;
  steps: number;
  brief: string;
}

/** 本机已安装且已接入工作流的生图模型 */
export const LOCAL_IMAGE_MODELS: ImageCapability[] = [
  { id: 'h3-image-int8', label: 'MiniMax H3 Image', steps: 16, brief: '资产锚点默认：16:9 双区角色设定 / 2×2 场景 / 单物道具' },
  { id: 'z-image-turbo', label: 'Z-Image Turbo', steps: 8, brief: '8 步极速，适合批量资产与分镜预演（Apache 2.0）' },
  { id: 'qwen-image', label: 'Qwen-Image 20B', steps: 20, brief: '中文招牌/文字/海报最稳（Apache 2.0，单张较慢）' },
  { id: 'moss-sft-int8', label: 'MOSS Image · INT8', steps: 24, brief: '中文海报/角色文生图极速低显存' },
  { id: 'moss-sft-bf16-hq', label: 'MOSS BF16 + 观澜', steps: 32, brief: '电影质感 LoRA 首帧锚点' },
  { id: 'moss-sft-bf16', label: 'MOSS Image · BF16', steps: 25, brief: '全精度原生写实' },
];

export function getImageCap(preset?: string | null): ImageCapability {
  return LOCAL_IMAGE_MODELS.find((m) => m.id === preset) || LOCAL_IMAGE_MODELS[0];
}

// ---------------------------------------------------------------- 工具

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};
const fmtSec = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const clean = (v: unknown) => String(v ?? '').trim();

export type Aspect = '9:16' | '16:9' | '1:1';

export function resolveAspect(plan?: ProductionPlan | null): Aspect {
  const a = plan?.meta?.aspect;
  return a === '9:16' || a === '1:1' || a === '16:9' ? a : '16:9';
}

/** 把风格锁（Medium lock）补进资产/节点提示词，避免 LLM 漏写造成资产图与视频脱节 */
export function ensureStyleLock(prompt: string, plan?: ProductionPlan | null): string {
  const lock = clean(plan?.styleAnchor?.mediumLock);
  const p = clean(prompt);
  if (!lock || !p) return p;
  if (p.includes(lock.slice(0, Math.min(8, lock.length)))) return p;
  const era = clean(plan?.meta?.era);
  const suffix = [lock, era ? `时代：${era}` : ''].filter(Boolean).join('；');
  return `${p.replace(/[。.\s]+$/, '')}。画面风格：${suffix}。`;
}

// ---------------------------------------------------------------- 素材绑定（LibTV：取什么、不取什么）

export type AssetKind = 'characters' | 'scenes' | 'props';
export const ASSET_KIND_LABEL: Record<AssetKind, string> = { characters: '角色', scenes: '场景', props: '道具' };

export interface AssetBinding {
  name: string;
  kind: AssetKind;
  kindLabel: string;
  /** <Picture n> 序号（H3 多图参考从 1 开始） */
  picture: number;
  role: 'character' | 'scene' | 'prop';
  asset: ScriptAsset;
}

function shotCharacters(shot: ScriptShot): string[] {
  if (Array.isArray(shot.characters) && shot.characters.length) return shot.characters.map(clean).filter(Boolean);
  return clean(shot.character)
    .split(' / ')
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 某一批镜头里引用到的资产（顺序固定：角色 → 场景 → 道具；同名去重），并映射为 <Picture n> */
export function bindingList(shots: ScriptShot[], assets?: ScriptAssets | null): AssetBinding[] {
  const picks: Record<AssetKind, string[]> = { characters: [], scenes: [], props: [] };
  const pushUnique = (kind: AssetKind, name: string) => {
    const n = clean(name);
    if (n && !picks[kind].includes(n)) picks[kind].push(n);
  };
  for (const s of shots) {
    shotCharacters(s).forEach((n) => pushUnique('characters', n));
    if (s.scene) pushUnique('scenes', s.scene);
    (s.props || []).forEach((n) => pushUnique('props', n));
  }
  const out: AssetBinding[] = [];
  let picture = 0;
  (['characters', 'scenes', 'props'] as AssetKind[]).forEach((kind) => {
    const pool = assets?.[kind] || [];
    for (const name of picks[kind]) {
      const found = pool.find((a) => a.name === name);
      if (!found) continue; // 没有对应资产节点的名字不绑定，避免 <Picture n> 错位
      picture += 1;
      out.push({
        name,
        kind,
        kindLabel: ASSET_KIND_LABEL[kind],
        picture,
        role: kind === 'characters' ? 'character' : kind === 'scenes' ? 'scene' : 'prop',
        asset: found,
      });
    }
  });
  return out;
}

function bindingLines(bindings: AssetBinding[], family: 'h3' | 'wan'): string[] {
  if (!bindings.length) return [];
  if (family === 'wan') {
    // Wan 不能用多图参考，只能首帧图生；其余资产用文字约束
    return bindings.map((b) =>
      b.role === 'character'
        ? `角色「${b.name}」外观严格沿用首帧参考图中的脸型、发型、服装材质与配色，不得换脸或换装。`
        : b.role === 'scene'
          ? `场景「${b.name}」按文字描述保持建筑材质、陈设与光线方向一致。`
          : `道具「${b.name}」按文字描述保持造型、材质与比例一致。`
    );
  }
  const lines = bindings.map((b) => {
    if (b.role === 'character') {
      const anchor = clean((b.asset as ScriptAsset & { anchor?: string }).anchor);
      return `<Picture ${b.picture}> 是「${b.name}」的角色设定图：只取脸型五官、发型发色、服装轮廓材质与配色${anchor ? `、专属记忆点（${anchor}）` : ''}；不取设定图的左脸右三视图排布、中性灰背景与文字标注。`;
    }
    if (b.role === 'scene') {
      return `<Picture ${b.picture}> 是「${b.name}」的场景参考图：只取建筑材质、陈设布局、光线方向与色温；不取参考图里可能出现的任何人物。`;
    }
    return `<Picture ${b.picture}> 是「${b.name}」的道具参考图：只取造型、材质、磨损与尺寸比例；不取背景、陈列台与手持动作。`;
  });
  if (bindings.filter((b) => b.role === 'character').length >= 2) {
    lines.push('角色之间不得互换脸型、发型、服装、动作与台词；每句台词只由对应角色说出。');
  }
  return lines;
}

// ---------------------------------------------------------------- 分镜文本

/** 从分镜台词里拆出逐句台词（与配音抽取同一口径） */
export function shotDialogueLines(shot: ScriptShot): Array<{ speaker: string; text: string }> {
  const raw = clean(shot.dialogue && shot.dialogue !== '无' ? shot.dialogue : shot.dialogueAudio);
  if (!raw) return [];
  const out: Array<{ speaker: string; text: string }> = [];
  for (const line of raw.split(/\n+/)) {
    const t = line.trim();
    if (!t || t === '无' || /^(环境|音效|配乐|sfx|music)/i.test(t)) continue;
    const m = t.match(/^([^：:]{1,12})[：:]\s*(.+)$/);
    if (m) out.push({ speaker: m[1].trim(), text: m[2].trim() });
    else out.push({ speaker: '', text: t });
  }
  return out;
}

// ---------------------------------------------------------------- 分段规划（镜组 or 单镜）

export interface FilmSegment {
  id: string;
  index: number;
  title: string;
  shotNumbers: number[];
  shots: ScriptShot[];
  duration: number;
  startSec: number;
  aspect: Aspect;
  modelPreset: string;
  resolutionTier: string;
  nativeAudio: boolean;
  mode: 'ref2va' | 'i2v' | 't2v';
  prompt: string;
  bindings: AssetBinding[];
  /** 本次铺画布时生成的视频节点 id（由 store 回填） */
  nodeId?: string;
}

export interface FilmPlan {
  segments: FilmSegment[];
  cap: VideoCapability;
  nativeAudio: boolean;
  aspect: Aspect;
  mode: 'group' | 'shot';
}

export function compileSegmentPrompt({
  segmentShots,
  plan,
  assets,
  bindings,
  nativeAudio,
  family,
  linkMode,
}: {
  segmentShots: ScriptShot[];
  plan?: ProductionPlan | null;
  assets?: ScriptAssets | null;
  bindings: AssetBinding[];
  nativeAudio: boolean;
  family: 'h3' | 'wan';
  linkMode?: 'ref' | 'chain';
}): string {
  const meta = plan?.meta || {};
  const anchor = plan?.styleAnchor || {};
  const blocks: string[] = [];

  const binds = bindingLines(bindings, family);
  if (binds.length) {
    blocks.push(`素材绑定：\n${binds.join('\n')}`);
  }

  // 全局表演与动态指令：本地视频模型（H3/Wan）在提示词只描述"站位+外观"时会产出
  // 面无表情、原地站立的"木桩"画面。必须在编译层显式要求表情、动作与镜头运动，
  // 并把"禁止静止画面"写成硬约束。
  blocks.push(
    '【表演与动态】\n' +
      '- 按本镜剧情呈现眼神、眉眼、嘴角和身体姿态的自然变化，情绪克制程度与剧情一致。\n' +
      '- 动作应有起点、过程和结束姿态，保持人物身份、空间位置和运动方向一致。\n' +
      '- 运镜遵循每镜标注；固定机位时保持构图稳定，由人物表演推动画面。'
  );

  // Shot N（起始–结束秒）｜景别 · 运镜
  let cursor = 0;
  const shotBlocks: string[] = [];
  for (let i = 0; i < segmentShots.length; i += 1) {
    const s = segmentShots[i];
    const d = Math.max(1, Number(s.duration) || 5);
    const start = cursor;
    cursor += d;
    const head = `Shot ${i + 1}（${fmtSec(start)}–${fmtSec(cursor)}s）｜${clean(s.scale) || '中景'} · ${clean(s.camera) || '固定机位'}`;
    const lines = [head];
    if (clean(s.visual)) lines.push(`画面与动作：${clean(s.visual)}`);
    lines.push('表演节奏：根据本镜剧情写实呈现动作起点、变化过程和结束姿态；保持人物身份与空间方向一致，避免无动机的动作跳变。');
    const dialogue = shotDialogueLines(s);
    if (dialogue.length) {
      const text = dialogue.map((l) => (l.speaker ? `${l.speaker}：${l.text}` : l.text)).join(' / ');
      lines.push(nativeAudio ? `台词（逐字，不得改词）：${text}` : `表演/口型参考（本模型不出声）：${text}`);
    } else {
      lines.push('台词：无');
    }
    if (clean(s.lighting)) lines.push(`光影：${clean(s.lighting)}`);
    if (clean(s.sfx)) lines.push(`音效：${clean(s.sfx)}`);
    if (clean(s.space)) lines.push(`站位：${clean(s.space)}`);
    shotBlocks.push(lines.join('\n'));
  }
  blocks.push(shotBlocks.join('\n\n'));

  // 轴线与光影总纲
  const lightingLine =
    clean(anchor.lighting) ||
    segmentShots.map((s) => clean(s.lighting)).filter(Boolean).slice(0, 2).join('；') ||
    '自然电影光，主体受光清晰，背景有层次';
  blocks.push(`【环境光影】${lightingLine}`);

  const spaceLine = segmentShots
    .map((s, i) => (clean(s.space) ? `Shot ${i + 1}：${clean(s.space)}` : ''))
    .filter(Boolean)
    .join('；');
  blocks.push(`【空间基准】${spaceLine || '同一空间内机位与人物朝向连续，不跳轴；下一段承接本段末态。'}`);

  const voices = bindings
    .filter((b) => b.role === 'character')
    .map((b) => {
      const hint = clean((b.asset as ScriptAsset & { voiceHint?: string }).voiceHint);
      return `${b.name}：${hint || '自然口语，音量与语速随情绪变化'}`;
    });
  if (voices.length) blocks.push(`【角色声音签名】${voices.join('；')}`);

  const palette = (anchor.colorPalette || []).map(clean).filter(Boolean);
  const styleParts = [
    clean(anchor.mediumLock),
    (anchor.styleBrief || []).map(clean).filter(Boolean).join('、'),
    palette.length ? `色彩：${palette.join('、')}` : '',
    clean(meta.era) ? `时代：${clean(meta.era)}` : '',
    clean(meta.region) ? `地域：${clean(meta.region)}` : '',
  ].filter(Boolean);
  if (styleParts.length) blocks.push(`【画面风格】${styleParts.join('；')}`);
  if (linkMode === 'chain') {
    blocks.push(
      '【接续 · 反定格】本段首帧承接上一段结尾的空间、站位与光线，但首帧只是"起点"不是"终点"：' +
        '人物必须立即从首帧姿态继续运动（表情变化、肢体动作、镜头运动），禁止把首帧当静态海报复制、禁止段内接近静止。'
    );
  }

  blocks.push(
    nativeAudio
      ? '【声音】原生对白与动作音效，对白逐字清晰；不生成背景音乐（BGM 由后期统一混入）；画面内不出现字幕、水印、Logo。'
      : '【声音】本段不生成任何音频；对白仅作口型与表演参考；配音、配乐与字幕由后期统一添加；画面内不出现字幕、水印、Logo。'
  );

  return blocks.join('\n\n');
}

/** 镜头累计时长（用于字幕/配音时间轴） */
function shotTimings(segments: Array<{ startSec: number; shots: ScriptShot[] }>) {
  const byShot = new Map<number, { startSec: number; endSec: number }>();
  for (const seg of segments) {
    let cursor = seg.startSec;
    for (const s of seg.shots) {
      const d = Math.max(1, Math.min(15, Number(s.duration) || 5));
      byShot.set(s.shotNumber, { startSec: Number(cursor.toFixed(2)), endSec: Number((cursor + d).toFixed(2)) });
      cursor += d;
    }
  }
  return byShot;
}

/**
 * 按所选的本地视频模型能力切段：
 *  - H3（原生带音，多图参考，单段 5–15s）：镜头组 = 一次视频生成（MiniMax 镜组规则）
 *  - Wan2.2 A14B（无音轨，单段 ≤5s）：每个镜头 = 一次视频生成（LibTV 按模型上限分段）
 */
export function planFilmSegments({
  shots,
  plan,
  assets,
  videoPreset,
  linkMode = 'ref',
}: {
  shots: ScriptShot[];
  plan?: ProductionPlan | null;
  assets?: ScriptAssets | null;
  videoPreset?: string | null;
  linkMode?: 'ref' | 'chain';
}): FilmPlan {
  const sorted = [...shots].filter(Boolean).sort((a, b) => a.shotNumber - b.shotNumber);
  const cap = getVideoCap(videoPreset);
  const aspect = resolveAspect(plan);
  const families = cap.family === 'h3' ? 'group' : 'shot';

  type RawSeg = { shots: ScriptShot[]; duration: number };
  const raw: RawSeg[] = [];
  if (!sorted.length) {
    return { segments: [], cap, nativeAudio: cap.nativeAudio, aspect, mode: families };
  }
  if (cap.family === 'h3') {
    let cur: ScriptShot[] = [];
    let curDur = 0;
    const flush = () => {
      if (!cur.length) return;
      raw.push({ shots: cur, duration: Math.round(clamp(curDur, cap.minSec, cap.maxSec, curDur) * 10) / 10 });
      cur = [];
      curDur = 0;
    };
    for (const s of sorted) {
      const d = clamp(s.duration, 3, cap.maxSec, 5);
      const sceneChanged = cur.length > 0 && clean(cur[0].scene) !== clean(s.scene);
      const castChanged = cur.length > 0 &&
        [...shotCharacters(cur[0])].sort().join('|') !== [...shotCharacters(s)].sort().join('|');
      if (cur.length && (curDur + d > cap.maxSec + 1e-6 || sceneChanged || castChanged)) flush();
      cur.push({ ...s, duration: Math.round(d * 10) / 10 });
      curDur += d;
    }
    flush();
  } else {
    for (const s of sorted) {
      const d = clamp(s.duration, cap.minSec, cap.maxSec, Math.min(5, cap.maxSec));
      raw.push({ shots: [{ ...s, duration: Math.round(d * 10) / 10 }], duration: Math.round(d * 10) / 10 });
    }
  }

  let startSec = 0;
  const segments: FilmSegment[] = raw.map((r, i) => {
    const first = r.shots[0];
    // H3：镜组用组名（戏剧节拍）；Wan：单镜用镜头节拍名，避免多段同名
    const title =
      cap.family === 'h3'
        ? clean(first?.groupTitle) || clean(first?.arc) || `镜头组 ${i + 1}`
        : clean(first?.arc) || `镜头 ${first?.shotNumber || i + 1}`;
    const bindings = bindingList(r.shots, assets);
    const nativeAudio = cap.nativeAudio;
    const mode: FilmSegment['mode'] =
      cap.family === 'h3' ? (bindings.length ? 'ref2va' : 't2v') : bindings.length ? 'i2v' : 't2v';
    const seg: FilmSegment = {
      id: `seg_${String(i + 1).padStart(3, '0')}`,
      index: i + 1,
      title,
      shotNumbers: r.shots.map((s) => s.shotNumber),
      shots: r.shots,
      duration: r.duration,
      startSec: Number(startSec.toFixed(2)),
      aspect,
      modelPreset: cap.id,
      resolutionTier: cap.defaultResolution,
      nativeAudio,
      mode,
      prompt: '',
      bindings,
    };
    seg.prompt = compileSegmentPrompt({
      segmentShots: r.shots,
      plan,
      assets,
      bindings,
      nativeAudio,
      family: cap.family,
      linkMode,
    });
    startSec += r.duration;
    return seg;
  });

  return { segments, cap, nativeAudio: cap.nativeAudio, aspect, mode: families };
}

/** 视频节点标题：镜组 1 · 开场定调 */
export function segmentNodeTitle(seg: Pick<FilmSegment, 'index' | 'title'>): string {
  return `镜组 ${seg.index} · ${seg.title}`;
}

/** 由分镜台词生成字幕时间轴（原生带音轨模型不跑 TTS 时使用） */
export function buildSubtitlesFromShots(
  shots: ScriptShot[],
  segments?: Array<{ startSec: number; shots: ScriptShot[] }>
): SubtitleEntry[] {
  const ordered = [...shots].sort((a, b) => a.shotNumber - b.shotNumber);
  const segs = segments && segments.length ? segments : [{ startSec: 0, shots: ordered }];
  const timings = segs.length && segs[0].shots.length ? shotTimings(segs) : shotTimings([{ startSec: 0, shots: ordered }]);
  const out: SubtitleEntry[] = [];
  for (const s of ordered) {
    const lines = shotDialogueLines(s);
    if (!lines.length) continue;
    const t = timings.get(s.shotNumber);
    const start = t?.startSec ?? 0;
    const end = Math.max(start + 0.9, (t?.endSec ?? start + 2) - 0.12);
    lines.forEach((l, idx) => {
      const span = (end - Math.min(start + idx * 0.5, end - 0.8)) / lines.length;
      out.push({
        id: `sub-${s.shotNumber}-${idx + 1}`,
        startSec: Number((Math.min(start + idx * span, end - 0.6) + 0.08).toFixed(2)),
        endSec: Number((end - 0.05).toFixed(2)),
        text: l.text,
      });
    });
  }
  return out;
}

/** 与后端 computeClipGroups 同口径的镜组摘要（供界面展示） */
export function summarizeClipGroups(segments: FilmSegment[]): ClipGroup[] {
  return segments.map((s) => ({
    id: s.id,
    index: s.index,
    title: s.title,
    shotNumbers: s.shotNumbers,
    duration: s.duration,
    startSec: s.startSec,
  }));
}
