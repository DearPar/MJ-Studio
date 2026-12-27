import type { CanvasNode, ComfyStatus, HardwareInfo } from '../types/canvas';

export type ModelFamilyId = 'h3-video' | 'h3-image' | 'moss' | 'wan' | 'zimage' | 'qwen-image' | 'upscale' | 'flux' | 'other';

export interface ModelOption {
  /** ComfyUI 里的完整权重名（含子目录），提交给 UNETLoader 用 */
  file: string;
  /** 文件名（不含目录），用于展示 */
  base: string;
  sizeGB: number | null;
  family: ModelFamilyId;
  familyLabel: string;
  /** 与当前节点是否同系列；false 时 UI 给警告但仍然允许选择 */
  compatible: boolean;
}

const FAMILY_LABEL: Record<ModelFamilyId, string> = {
  'h3-video': 'MiniMax H3 · 视频',
  'h3-image': 'MiniMax H3 · 生图',
  moss: 'MOSS Image · 生图',
  wan: '万相 Wan2.2 · 视频',
  zimage: 'Z-Image · 生图',
  'qwen-image': 'Qwen-Image · 生图',
  upscale: '超分 / 重绘',
  flux: 'FLUX',
  other: '其他权重',
};

/** 按文件名判定权重系列。只做文件名推断，不读模型元数据。 */
export function detectFamily(file: string): ModelFamilyId {
  const low = file.replace(/\\/g, '/').toLowerCase();
  if (/z_image|z-image/.test(low)) return 'zimage';
  if (/qwen_image|qwen-image|qwen_2\.5_vl/.test(low)) return 'qwen-image';
  if (/minimax[_-]h3[_-]?image|h3_image/.test(low)) return 'h3-image';
  if (/minimax[_-]h3/.test(low)) return 'h3-video';
  if (/moss/.test(low)) return 'moss';
  if (/wan2[._]?2|wan2_2|wan_2\.2|\bwan\b/.test(low)) return 'wan';
  if (/seedvr2|relayvsr|kandinsky/.test(low)) return 'upscale';
  if (/flux/.test(low)) return 'flux';
  return 'other';
}

function isUpscaleMode(node: CanvasNode) {
  const mode = node.kind === 'video' ? node.videoMode : node.imageMode;
  return Boolean(mode && String(mode).startsWith('upscale'));
}

/** 当前节点能用哪些系列。跨系列仍可选择，但会在 UI 上标红提示。 */
export function compatibleFamilies(node: CanvasNode): ModelFamilyId[] {
  if (isUpscaleMode(node)) return ['upscale'];
  if (node.kind === 'image') return ['h3-image', 'moss', 'flux', 'zimage', 'qwen-image'];
  return ['h3-video', 'wan'];
}

function addOption(
  bucket: Map<string, ModelOption>,
  file: string,
  sizeGB: number | null,
  node: CanvasNode
) {
  const key = String(file).replace(/\\/g, '/').toLowerCase();
  if (!key || bucket.has(key)) return;
  const family = detectFamily(file);
  bucket.set(key, {
    file,
    base: String(file).split(/[\\/]/).pop() || String(file),
    sizeGB,
    family,
    familyLabel: FAMILY_LABEL[family],
    compatible: compatibleFamilies(node).includes(family),
  });
}

/** 当前预设档位对应的权重系列，用于把最相关的权重排在列表最前 */
export function presetFamily(node: CanvasNode): ModelFamilyId | null {
  const preset = String(node.modelPreset || '');
  if (!preset || preset.startsWith('custom:')) return null;
  if (preset.startsWith('moss')) return 'moss';
  if (preset.startsWith('h3-image')) return 'h3-image';
  if (preset === 'z-image-turbo') return 'zimage';
  if (preset === 'qwen-image') return 'qwen-image';
  if (preset.startsWith('wan22')) return 'wan';
  if (preset.startsWith('h3')) return 'h3-video';
  return null;
}

/**
 * 汇总本地可选的扩散/主权重文件。
 * 同时吃 hardware.localModels.diffusion（磁盘扫描，带体积）与 comfy.availableModels.unets（ComfyUI 在线清单），
 * 因为刚下载完的权重可能还没来得及被下一次硬件扫描收录。
 */
export function listModelOptions(
  node: CanvasNode,
  hardware: HardwareInfo | null,
  comfy: ComfyStatus | null
): ModelOption[] {
  const bucket = new Map<string, ModelOption>();

  for (const item of hardware?.localModels?.diffusion || []) {
    addOption(bucket, item.name || item.basename, item.sizeGB ?? null, node);
  }
  for (const file of comfy?.availableModels?.unets || []) {
    addOption(bucket, file, null, node);
  }

  const prefer = presetFamily(node);
  return Array.from(bucket.values()).sort((a, b) => {
    if (a.family === prefer && b.family !== prefer) return -1;
    if (b.family === prefer && a.family !== prefer) return 1;
    if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
    if (a.family !== b.family) return a.family.localeCompare(b.family);
    return a.base.localeCompare(b.base);
  });
}

/** 在候选里找到指定权重的展示名；找不到返回 null */
export function findModelOption(options: ModelOption[], file?: string | null): ModelOption | null {
  if (!file) return null;
  const norm = String(file).replace(/\\/g, '/').toLowerCase();
  const base = norm.split('/').pop();
  return (
    options.find((o) => o.file.replace(/\\/g, '/').toLowerCase() === norm) ||
    options.find((o) => o.base.toLowerCase() === base) ||
    null
  );
}
