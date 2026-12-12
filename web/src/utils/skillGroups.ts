/**
 * 技能库分组定义（与后端 server/src/skillManager.js 的 SKILL_CATEGORY_ORDER 保持一致）
 * 分组顺序即面板展示顺序：画质 → 结构 → 一致性 → 参考 → 音效 → 风格 → 未分组
 */
export interface SkillCategoryMeta {
  id: string;
  label: string;
  hint: string;
  /** 圆点/色条背景 */
  dot: string;
  /** 标题文字色 */
  text: string;
  /** 分组卡片边框 */
  border: string;
  /** 分组卡片底色 */
  bg: string;
}

export const SKILL_CATEGORIES: SkillCategoryMeta[] = [
  {
    id: 'quality',
    label: '画质精修',
    hint: '降噪去脏 · 真实皮肤 · 光影逻辑 · 文字准确',
    dot: 'bg-emerald-400',
    text: 'text-emerald-300',
    border: 'border-emerald-400/25',
    bg: 'bg-emerald-500/[0.06]',
  },
  {
    id: 'anatomy',
    label: '结构校正',
    hint: '手部肢体 · 空间透视 · 真实物理运动',
    dot: 'bg-sky-400',
    text: 'text-sky-300',
    border: 'border-sky-400/25',
    bg: 'bg-sky-500/[0.06]',
  },
  {
    id: 'consistency',
    label: '角色与一致性',
    hint: '多角色不串 · 换装 · 设定提取 · 局部保持 · 商品还原',
    dot: 'bg-violet-400',
    text: 'text-violet-300',
    border: 'border-violet-400/25',
    bg: 'bg-violet-500/[0.06]',
  },
  {
    id: 'reference',
    label: '参考图控制',
    hint: '白模素材 · 影调参考 · 深度视频 · 画幅推进',
    dot: 'bg-amber-400',
    text: 'text-amber-300',
    border: 'border-amber-400/25',
    bg: 'bg-amber-500/[0.06]',
  },
  {
    id: 'audio',
    label: '负面词与音效',
    hint: '通用负面提示词 · 背景配乐',
    dot: 'bg-rose-400',
    text: 'text-rose-300',
    border: 'border-rose-400/25',
    bg: 'bg-rose-500/[0.06]',
  },
  {
    id: 'style',
    label: '风格与美学',
    hint: '电影大师 · 国风仙侠 · 漫剧体系 · 动作冲击帧',
    dot: 'bg-fuchsia-400',
    text: 'text-fuchsia-300',
    border: 'border-fuchsia-400/25',
    bg: 'bg-fuchsia-500/[0.06]',
  },
];

export const OTHER_CATEGORY: SkillCategoryMeta = {
  id: 'other',
  label: '未分组',
  hint: '未标注 category 的自定义技能',
  dot: 'bg-zinc-500',
  text: 'text-zinc-300',
  border: 'border-white/[0.08]',
  bg: 'bg-white/[0.02]',
};

export const ALL_CATEGORIES = [...SKILL_CATEGORIES, OTHER_CATEGORY];

export function categoryMeta(id?: string): SkillCategoryMeta {
  const key = String(id || '').trim().toLowerCase();
  return ALL_CATEGORIES.find((c) => c.id === key) || OTHER_CATEGORY;
}

export interface SkillGroup<T> {
  meta: SkillCategoryMeta;
  items: T[];
}

/**
 * 把 category 写进技能源文本：
 * - JSON 技能：直接改对象字段后重新序列化
 * - 带 YAML frontmatter 的 Markdown：替换/插入 category 行
 * - 纯 Markdown：补一个最小 frontmatter
 */
export function withCategory(raw: string, category: string): string {
  const text = String(raw || '');
  const trimmed = text.trim();

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      obj.category = category;
      return `${JSON.stringify(obj, null, 2)}\n`;
    } catch {
      /* 非法 JSON 时退回按 Markdown 处理 */
    }
  }

  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (fm) {
    const lines = fm[1].split(/\r?\n/).filter((l) => !/^\s*category\s*:/.test(l));
    const idx = lines.findIndex((l) => /^\s*description\s*:/.test(l));
    if (idx >= 0) lines.splice(idx + 1, 0, `category: ${category}`);
    else lines.push(`category: ${category}`);
    return `---\n${lines.join('\n')}\n---\n${fm[2]}`;
  }

  return `---\ncategory: ${category}\n---\n${text}`;
}

/**
 * 按 category 分组；自动剔除空分组，未标注的归入「未分组」并置底。
 */
export function groupSkills<T extends { category?: string; name: string }>(skills: T[]): SkillGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const sk of skills) {
    const id = categoryMeta(sk.category).id;
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id)!.push(sk);
  }
  const out: SkillGroup<T>[] = [];
  for (const meta of ALL_CATEGORIES) {
    const items = buckets.get(meta.id);
    if (items && items.length) out.push({ meta, items });
  }
  return out;
}
