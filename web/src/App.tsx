import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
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

  return <InfiniteCanvas />;
}
