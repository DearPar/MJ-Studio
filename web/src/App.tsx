import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
import { useStudioStore } from './store/studioStore';

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const theme = useStudioStore((s) => s.theme);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // 主题：把 store 里的浅/深色写到 <html data-theme>，theme-light.css 据此覆盖配色
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return <InfiniteCanvas />;
}
