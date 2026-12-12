/**
 * 三级模型目录：供应商 → 模式（用途）→ 模型
 *
 * - `text` 模式真正接入本工作台的文本大模型（提示词/剧本/分镜/Skill 改写），选择后写入 llmConfig。
 * - `vision` / `image` / `video` 由本机 ComfyUI 与本地 VLM 提供，只做展示与跳转，不写 llmConfig。
 * - `manage: 'comfyui'` 表示该模式受生成引擎托管。
 */
import { LLM_MODEL_CATALOG } from './llmModels';

export type LlmModeId = 'text' | 'vision' | 'image' | 'video';

export interface LlmModelOption {
  /** 展示名 */
  name: string;
  /** 实际传给接口的 model 字段 */
  model: string;
  desc?: string;
  ctx?: string;
  badge?: 'free' | 'new' | 'pro' | 'local';
}

export interface LlmMode {
  id: LlmModeId;
  label: string;
  hint: string;
  /** 该模式是否可直接在设置里选用（写 llmConfig） */
  selectable: boolean;
  /** 受管引擎说明（不可选时展示） */
  managedBy?: string;
  models: LlmModelOption[];
}

export interface LlmProvider {
  id: string;
  name: string;
  short: string;
  /** 家族色点 */
  dot: string;
  protocol: 'openai' | 'anthropic';
  baseUrl: string;
  /** 本地服务：不需要 API Key */
  local?: boolean;
  /** 内置引擎：由本工作台拉起 llama.cpp */
  builtin?: boolean;
  /** 自定义接入：参数需手填 */
  custom?: boolean;
  apiKeyPlaceholder?: string;
  modes: LlmMode[];
}

const textMode = (models: LlmModelOption[], hint = '提示词生成 · 剧本 · 分镜拆解 · Skill 改写'): LlmMode => ({
  id: 'text',
  label: '文本',
  hint,
  selectable: true,
  models,
});

const managedModes = (): LlmMode[] => [
  {
    id: 'vision',
    label: '视觉理解',
    hint: '读图写提示词 · 参考图分析',
    selectable: false,
    managedBy: '本地 Qwen2.5-VL-3B（ComfyUI 侧按需加载）',
    models: [{ name: 'Qwen2.5-VL-3B-Instruct', model: 'Qwen2.5-VL-3B', desc: '本地多模态视觉大脑', badge: 'local' }],
  },
  {
    id: 'image',
    label: '生图',
    hint: '文生图 · 图生图 · 局部重绘',
    selectable: false,
    managedBy: 'ComfyUI（MiniMax H3 Image / MOSS-Image / SeedVR2 超分）',
    models: [
      { name: 'MiniMax H3 Image', model: 'minimax-h3-image', desc: '主力出图模型', badge: 'local' },
      { name: 'MOSS-Image', model: 'moss-image', desc: '轻量快速出图', badge: 'local' },
    ],
  },
  {
    id: 'video',
    label: '生视频',
    hint: '文生视频 · 图生视频 · 首尾帧',
    selectable: false,
    managedBy: 'ComfyUI（MiniMax H3 Video / Wan2.2-5B / 14B）',
    models: [
      { name: 'MiniMax H3 Video', model: 'minimax-h3-video', desc: '官方三段式，含 32kHz 音频', badge: 'local' },
      { name: 'Wan2.2-5B', model: 'wan2.2-5b', desc: '快速预览', badge: 'local' },
      { name: 'Wan2.2-14B', model: 'wan2.2-14b', desc: '高画质图生视频', badge: 'local' },
    ],
  },
];

/** 从远程模型目录聚合出供应商（保证与输入栏模型胶囊使用同一份模型列表） */
const catalogProviders: LlmProvider[] = (() => {
  const byKey = new Map<string, LlmProvider>();
  const meta: Record<string, { short: string; apiKeyPlaceholder?: string }> = {
    'DeepSeek / OpenAI 兼容 API': { short: 'DeepSeek', apiKeyPlaceholder: 'sk-...' },
    '通义千问（DashScope 兼容）': { short: '通义千问', apiKeyPlaceholder: 'sk-...' },
    '智谱 BigModel': { short: '智谱', apiKeyPlaceholder: 'xxxx.xxxx' },
    MiniMax: { short: 'MiniMax', apiKeyPlaceholder: 'eyJ...' },
    'Anthropic Claude': { short: 'Claude', apiKeyPlaceholder: 'sk-ant-...' },
    OpenAI: { short: 'OpenAI', apiKeyPlaceholder: 'sk-...' },
  };

  for (const entry of LLM_MODEL_CATALOG) {
    const key = `${entry.providerName}@@${entry.baseUrl}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: `p-${byKey.size + 1}-${entry.providerName}`,
        name: entry.providerName,
        short: meta[entry.providerName]?.short || entry.providerName,
        dot: entry.dot,
        protocol: entry.protocol,
        baseUrl: entry.baseUrl,
        apiKeyPlaceholder: meta[entry.providerName]?.apiKeyPlaceholder || 'sk-...',
        modes: [textMode([])],
      });
    }
    const p = byKey.get(key)!;
    p.modes[0].models.push({
      name: entry.name,
      model: entry.model,
      desc: entry.description,
      badge: entry.badge,
    });
  }
  return [...byKey.values()];
})();

export const LLM_PROVIDERS: LlmProvider[] = [
  {
    id: 'builtin',
    name: '内置引擎 (llama.cpp)',
    short: '内置引擎',
    dot: '#22d3ee',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11435/v1',
    local: true,
    builtin: true,
    modes: [
      textMode(
        [
          {
            name: 'Qwen4-35B-A3B (Q4_K_M)',
            model: 'qwen4-35b-a3b',
            desc: '本机 llama.cpp 直跑，数据不出内网',
            ctx: '32K 上下文',
            badge: 'local',
          },
        ],
        '完全本地推理 · 无需 API Key · 无需联网'
      ),
    ],
  },
  ...catalogProviders,
  {
    id: 'comfyui',
    name: '本地 ComfyUI 生成引擎',
    short: '生成引擎',
    dot: '#34d399',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:8188',
    local: true,
    modes: managedModes(),
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    short: '自定义',
    dot: '#94a3b8',
    protocol: 'openai',
    baseUrl: '',
    custom: true,
    apiKeyPlaceholder: 'sk-...',
    modes: [
      textMode([], '任意 OpenAI 兼容服务（自建网关 / vLLM / one-api）'),
    ],
  },
];

export const MODE_LABEL: Record<LlmModeId, string> = {
  text: '文本',
  vision: '视觉理解',
  image: '生图',
  video: '生视频',
};

export const BADGE_TEXT: Record<string, string> = {
  free: '免费',
  new: '新品',
  pro: '旗舰',
  local: '本地',
};

export function providerById(id: string): LlmProvider | undefined {
  return LLM_PROVIDERS.find((p) => p.id === id);
}

/** 反查当前 llmConfig 命中的供应商 / 模型条目 */
export function resolveConfig(cfg?: { baseUrl?: string; model?: string } | null) {
  const norm = (u?: string) => String(u || '').replace(/\/+$/, '');
  const provider = LLM_PROVIDERS.find(
    (p) => norm(p.baseUrl) === norm(cfg?.baseUrl) && p.modes.some((m) => m.models.some((x) => x.model === cfg?.model))
  );
  const model = provider?.modes.flatMap((m) => m.models).find((m) => m.model === cfg?.model);
  return { provider, model };
}
