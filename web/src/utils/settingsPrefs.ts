/** 设置页本地偏好（仅界面/提醒相关，保存在 localStorage，不写入 db.json） */
export interface SettingsPrefs {
  /** 任务完成/失败时是否弹系统通知 */
  notifyOnDone: boolean;
  /** 只有耗时超过该秒数的任务才提醒，避免小图刷屏 */
  notifyMinSeconds: number;
  /** 界面语言（zh-Hans 简体 / zh-Hant 繁体） */
  language: 'zh-Hans' | 'zh-Hant';
  /** 打开设置页时默认停留的分区 */
  lastSection: string;
}

const KEY = 'qiyu-settings';
const DEFAULTS: SettingsPrefs = {
  notifyOnDone: false,
  notifyMinSeconds: 20,
  language: 'zh-Hans',
  lastSection: 'general',
};

export function loadPrefs(): SettingsPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<SettingsPrefs>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(patch: Partial<SettingsPrefs>): SettingsPrefs {
  const next = { ...loadPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('qiyu-settings-changed', { detail: next }));
  } catch {
    /* 忽略写入失败 */
  }
  return next;
}

export function onPrefsChanged(cb: (p: SettingsPrefs) => void) {
  const handler = (e: Event) => cb((e as CustomEvent<SettingsPrefs>).detail || loadPrefs());
  window.addEventListener('qiyu-settings-changed', handler);
  return () => window.removeEventListener('qiyu-settings-changed', handler);
}
