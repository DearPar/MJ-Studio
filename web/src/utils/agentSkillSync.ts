/**
 * 角色 × 技能联动：
 * 切换 Agent 角色时，把该角色的推荐技能套用到 activeAgentSkillIds。
 *
 * 规则（避免覆盖用户手选）：
 * - 当前挂载为空 → 直接套用推荐
 * - 当前挂载恰好等于「上一个角色自动套用过的集合」→ 替换为新角色推荐
 * - 用户自己改过 → 保留，只提示可在设置页手动套用
 */
const KEY = 'qiyu-agent-skills-auto';

type AutoRecord = Record<string, string[]>;

function load(): AutoRecord {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as AutoRecord;
  } catch {
    return {};
  }
}

function save(next: AutoRecord) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* 忽略 */
  }
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function isCustomized(current: string[], prevRoleId: string): boolean {
  if (current.length === 0) return false;
  const prevAuto = load()[prevRoleId];
  return !(prevAuto && sameSet(current, prevAuto));
}

export function rememberAuto(roleId: string, ids: string[]) {
  const record = load();
  record[roleId] = ids;
  save(record);
}

/** 返回切换角色后应挂载的技能集合（不动当前集合时返回 null） */
export function planRoleSkills(
  nextRoleId: string,
  recommended: string[],
  current: string[],
  availableIds: string[],
  prevRoleId: string
): { ids: string[]; apply: boolean } {
  const usable = recommended.filter((id) => availableIds.includes(id));
  if (usable.length === 0) return { ids: current, apply: false };
  const customized = isCustomized(current, prevRoleId);
  if (customized) return { ids: current, apply: false };
  return { ids: usable, apply: true };
}
