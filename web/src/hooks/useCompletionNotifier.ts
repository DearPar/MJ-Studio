import { useEffect, useRef } from 'react';
import { useStudioStore } from '../store/studioStore';
import { loadPrefs, onPrefsChanged } from '../utils/settingsPrefs';

/**
 * 任务完成 / 失败时弹系统通知。
 * 只有在设置页开启「完成提醒」且浏览器已授权时才生效；
 * 开启后每 5 秒轮询一次队列（未开启时不产生任何额外请求）。
 */
export function useCompletionNotifier() {
  const startedAt = useRef<Record<string, number>>({});
  const finished = useRef<Record<string, boolean>>({});

  useEffect(() => {
    let timer: number | undefined;
    let enabled = loadPrefs().notifyOnDone && typeof Notification !== 'undefined' && Notification.permission === 'granted';

    const stop = () => {
      if (timer) window.clearInterval(timer);
      timer = undefined;
    };

    const schedule = () => {
      stop();
      if (!enabled) return;
      timer = window.setInterval(() => {
        useStudioStore.getState().refreshQueue().catch(() => {});
      }, 5000);
    };

    const maybeNotify = (job: { id: string; title: string; status: string; createdAt?: string; error?: string | null }) => {
      if (!enabled) return;
      const done = job.status === 'completed' || job.status === 'failed';
      if (!done || finished.current[job.id]) return;
      finished.current[job.id] = true;

      const begin = startedAt.current[job.id] ?? (job.createdAt ? new Date(job.createdAt).getTime() : Date.now());
      const seconds = Math.round((Date.now() - begin) / 1000);
      const min = loadPrefs().notifyMinSeconds;
      if (seconds < min) return;

      const ok = job.status === 'completed';
      try {
        new Notification(ok ? '渲染完成' : '渲染失败', {
          body: `${job.title}${ok ? ` · 用时 ${seconds}s` : ` · ${job.error || '未知错误'}`}`,
          tag: job.id,
        });
      } catch {
        /* 通知失败不影响主流程 */
      }
    };

    const unsub = useStudioStore.subscribe((state) => {
      for (const job of state.queueJobs) {
        if (!startedAt.current[job.id]) startedAt.current[job.id] = Date.now();
        maybeNotify(job);
      }
    });

    const offPrefs = onPrefsChanged((p) => {
      enabled = p.notifyOnDone && typeof Notification !== 'undefined' && Notification.permission === 'granted';
      schedule();
    });

    schedule();
    return () => {
      stop();
      unsub();
      offPrefs();
    };
  }, []);
}
