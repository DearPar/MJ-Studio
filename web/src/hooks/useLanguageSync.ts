import { useEffect, useState } from 'react';
import { loadPrefs, onPrefsChanged } from '../utils/settingsPrefs';
import { applyLanguage, watchLanguage } from '../utils/i18n';

/** 语言偏好：简体 / 繁体（界面层转换，不改动画布与提示词内容） */
export function useLanguageSync() {
  const [lang, setLang] = useState<'zh-Hans' | 'zh-Hant'>(loadPrefs().language || 'zh-Hans');

  useEffect(() => onPrefsChanged((p) => setLang(p.language || 'zh-Hans')), []);

  useEffect(() => {
    const on = lang === 'zh-Hant';
    // 等一帧，确保首屏 DOM 已渲染
    const raf = requestAnimationFrame(() => {
      applyLanguage(on);
      watchLanguage(on);
    });
    return () => {
      cancelAnimationFrame(raf);
      watchLanguage(false);
    };
  }, [lang]);
}
