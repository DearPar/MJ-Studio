import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
import { Onboarding } from './components/Onboarding';
import { useStudioStore } from './store/studioStore';
import { useCompletionNotifier } from './hooks/useCompletionNotifier';
import { useLanguageSync } from './hooks/useLanguageSync';

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const theme = useStudioStore((s) => s.theme);

  // 渲染任务完成/失败的系统通知（设置页可开关）
  useCompletionNotifier();
  useLanguageSync();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // 主题：把 store 里的浅/深色写到 <html data-theme>，theme-light.css 据此覆盖配色
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <>
      <InfiniteCanvas />
      {/* 首次启动环境体检：自动检测硬件 → 推荐模型 → 一键补齐依赖与模型 */}
      <Onboarding />
    </>
  );
}
