import React, { useEffect, useRef, useState } from 'react';
import {
  Film,
  Terminal,
  Boxes,
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  RefreshCw,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { api } from '../../services/api';
import { useStudioStore } from '../../store/studioStore';
import { Card, CardTitle } from './ui';

type DepId = 'ffmpeg' | 'python' | 'comfyui';

interface DepInfo {
  id: DepId;
  name: string;
  ready: boolean;
  version: string | null;
  path: string | null;
  bundled: boolean;
  external?: boolean;
  detail: string;
}

interface JobView {
  jobId: string;
  status: 'running' | 'done' | 'error';
  stage: string;
  percent: number;
  message: string;
  log: string[];
  error: string | null;
}

const DEP_META: Record<DepId, { icon: React.ReactNode; name: string; desc: string; size: string; color: string }> = {
  ffmpeg: {
    name: 'FFmpeg',
    icon: <Film className="h-3.5 w-3.5 text-emerald-400" />,
    desc: '视频裁剪 / 抽帧 / 转码 / 波形峰值，缺失时剪辑与配音降级',
    size: '约 40~90 MB',
    color: 'emerald',
  },
  python: {
    name: 'Python',
    icon: <Terminal className="h-3.5 w-3.5 text-sky-400" />,
    desc: 'ComfyUI 与语音合成依赖的独立解释器（内置，不影响系统 Python）',
    size: '约 30 MB',
    color: 'sky',
  },
  comfyui: {
    name: 'ComfyUI',
    icon: <Boxes className="h-3.5 w-3.5 text-fuchsia-400" />,
    desc: '出图 / 出视频的执行引擎（源码 + pip 依赖，须有 NVIDIA 或 Apple GPU 才有意义）',
    size: '源码 20 MB + PyTorch 数百 MB~2.5 GB',
    color: 'fuchsia',
  },
};

/** 运行依赖：ffmpeg / Python / ComfyUI 一键下载安装（装进 deps/，不改系统环境） */
export const DepsSection: React.FC = () => {
  const pushToast = useStudioStore((s) => s.pushToast);
  const [status, setStatus] = useState<{ deps: DepInfo[]; depsDir: string; platform: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [jobs, setJobs] = useState<Record<string, JobView>>({});
  const [logOpen, setLogOpen] = useState<Record<string, boolean>>({});
  // 浏览器里没有 process，用 UA 粗判是否 Windows（CUDA 选项只在 Win 有意义）
  const [torchCuda, setTorchCuda] = useState(
    typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
  );
  const logRefs = useRef<Record<string, HTMLPreElement | null>>({});

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getDepsStatus();
      setStatus({ deps: res.deps, depsDir: res.depsDir, platform: res.platform });
    } catch (err) {
      if (!silent) pushToast(`读取依赖状态失败：${(err as Error).message}`, 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 轮询所有运行中的任务
  useEffect(() => {
    const running = Object.entries(jobs).filter(([, j]) => j.status === 'running');
    if (!running.length) return undefined;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      for (const [dep, job] of running) {
        try {
          const next = await api.getDepJob(job.jobId);
          if (cancelled) return;
          setJobs((prev) => ({ ...prev, [dep]: { jobId: next.id, ...next } }));
          if (next.status !== 'running') {
            if (next.status === 'done') {
              const el = logRefs.current[dep];
              if (el) el.scrollTop = el.scrollHeight;
              pushToast(`${DEP_META[dep as DepId].name} 安装完成`, 'success');
              load(true);
            } else {
              pushToast(`${dep} 安装失败：${next.error || '未知错误'}`, 'error');
              load(true);
            }
          }
        } catch {
          /* 单次轮询失败忽略，下一轮继续 */
        }
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobs, pushToast]);

  // 日志自动滚到底
  useEffect(() => {
    for (const [dep, job] of Object.entries(jobs)) {
      if (logOpen[dep] && job.log.length) {
        const el = logRefs.current[dep];
        if (el) el.scrollTop = el.scrollHeight;
      }
    }
  }, [jobs, logOpen]);

  const install = async (dep: DepId) => {
    setJobs((prev) => ({
      ...prev,
      [dep]: { jobId: 'starting', status: 'running', stage: '准备', percent: 0, message: '提交任务…', log: [], error: null },
    }));
    setLogOpen((prev) => ({ ...prev, [dep]: true }));
    try {
      const res = await api.installDep(dep, dep === 'comfyui' ? torchCuda : undefined);
      setJobs((prev) => ({ ...prev, [dep]: { ...prev[dep], jobId: res.jobId } }));
    } catch (err) {
      setJobs((prev) => ({
        ...prev,
        [dep]: {
          ...prev[dep],
          status: 'error',
          error: (err as Error).message,
          message: (err as Error).message,
          log: [...prev[dep].log, `[失败] ${(err as Error).message}`],
        },
      }));
      pushToast(`启动安装失败：${(err as Error).message}`, 'error');
    }
  };

  const rows = status?.deps || [];
  const busy = Object.values(jobs).some((j) => j.status === 'running');

  return (
    <Card>
      <CardTitle
        icon={<Download className="h-3.5 w-3.5 text-emerald-400" />}
        title="运行依赖（一键安装）"
        hint={
          status
            ? `全部装进 ${status.depsDir}（当前平台 ${status.platform}），不需要管理员权限，也不改系统 PATH；装完自动写入 .env。`
            : '正在检测 ffmpeg / Python / ComfyUI…'
        }
        right={
          <button
            type="button"
            onClick={() => load()}
            disabled={loading || busy}
            className="flex items-center gap-1 rounded-lg border border-white/[0.08] px-2 py-1 text-[10.5px] text-zinc-300 hover:bg-white/[0.06] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            重新检测
          </button>
        }
      />

      <div className="space-y-2">
        {rows.map((dep) => {
          const meta = DEP_META[dep.id];
          const job = jobs[dep.id];
          const running = job?.status === 'running';
          return (
            <div key={dep.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 shrink-0">{meta.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium text-zinc-100">{dep.name}</span>
                    {dep.external ? (
                      <span className="flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] text-sky-300">
                        <CheckCircle2 className="h-2.5 w-2.5" /> 外部实例在线
                      </span>
                    ) : dep.ready ? (
                      <span className="flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                        <CheckCircle2 className="h-2.5 w-2.5" /> 已就绪
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] text-amber-300">
                        <AlertTriangle className="h-2.5 w-2.5" /> 未安装
                      </span>
                    )}
                    {dep.bundled && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] text-sky-300">内置 deps/</span>
                    )}
                    {dep.version && <span className="text-[10px] text-zinc-500">{dep.version}</span>}
                  </div>
                  <div className="mt-0.5 text-[10.5px] leading-relaxed text-zinc-500">{meta.desc}</div>
                  {dep.external && dep.detail && (
                    <div className="mt-0.5 text-[10px] leading-relaxed text-sky-300/90">{dep.detail}</div>
                  )}
                  {dep.path && (
                    <div className="mt-0.5 select-text break-all text-[10px] text-zinc-600">{dep.path}</div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => install(dep.id)}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10.5px] transition-colors ${
                      dep.ready
                        ? 'border border-white/[0.08] text-zinc-300 hover:bg-white/[0.06]'
                        : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    } disabled:cursor-not-allowed disabled:opacity-45`}
                  >
                    {running ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    {running ? '安装中' : dep.ready ? '重装' : dep.external ? '装本地副本' : '一键安装'}
                  </button>
                  <span className="text-[9.5px] text-zinc-600">{meta.size}</span>
                </div>
              </div>

              {dep.id === 'comfyui' && !dep.ready && !dep.external && (
                <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-[10px] text-zinc-500">
                  <input
                    type="checkbox"
                    checked={torchCuda}
                    onChange={(e) => setTorchCuda(e.target.checked)}
                    className="h-3 w-3 accent-emerald-400"
                  />
                  Windows + NVIDIA 显卡：安装 CUDA 12.4 版 PyTorch（体积更大但能吃到 GPU）
                </label>
              )}

              {job && (
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span className="truncate">
                      {job.stage}
                      {job.message ? ` · ${job.message}` : ''}
                    </span>
                    <span className="shrink-0 tabular-nums text-zinc-500">{Math.round(job.percent || 0)}%</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        job.status === 'error'
                          ? 'bg-rose-500'
                          : job.status === 'done'
                            ? 'bg-emerald-500'
                            : 'bg-sky-500'
                      }`}
                      style={{ width: `${Math.max(2, Math.round(job.percent || 0))}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setLogOpen((prev) => ({ ...prev, [dep.id]: !prev[dep.id] }))}
                    className="flex items-center gap-1 text-[10px] text-zinc-500 hover:text-zinc-300"
                  >
                    {logOpen[dep.id] ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    安装日志（{job.log.length} 行）
                  </button>
                  {logOpen[dep.id] && (
                    <pre
                      ref={(el) => {
                        logRefs.current[dep.id] = el;
                      }}
                      className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border border-white/[0.06] bg-black/35 p-2 text-[9.5px] leading-relaxed text-zinc-400"
                    >
                      {job.log.length ? job.log.join('\n') : '等待输出…'}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
};
