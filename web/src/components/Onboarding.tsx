import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  MemoryStick,
  RefreshCw,
  Rocket,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../services/api';

const SEEN_KEY = 'qiyu-onboarding-v1';

/** 首次启动才弹出体检；点「进入工作台」后写入标记 */
export function shouldShowOnboarding(): boolean {
  try {
    return !localStorage.getItem(SEEN_KEY);
  } catch {
    return false;
  }
}

/** 允许设置页「重新体检」：window.dispatchEvent(new Event('open-onboarding')) */
export const OPEN_ONBOARDING_EVENT = 'open-onboarding';

interface Hw {
  gpu?: { name?: string; vramTotalMB?: number; vramUsedMB?: number; vramFreeMB?: number; driver?: string; computeCap?: string };
  cpu?: { model?: string; threads?: number };
  ram?: { totalGB?: number; freeGB?: number };
  tier?: string;
  recommended?: { videoModel?: string; refModel?: string; imageModel?: string; textEncoder?: string };
}

interface RecModel {
  family: string;
  variant: string;
  sizeGB?: number;
  for?: string;
  fit?: string;
  installed?: boolean;
}

interface Rec {
  vramGB?: number;
  ramGB?: number;
  comfyOnline?: boolean;
  installedCount?: number;
  tier?: string;
  label?: string;
  maxSide?: string;
  models?: RecModel[];
  notes?: string[] | string;
}

interface Dep {
  id: string;
  name: string;
  ready: boolean;
  version?: string | null;
  bundled?: boolean;
  external?: boolean;
  detail?: string;
}

interface LlmItem {
  id: string;
  name: string;
  params: string;
  sizeGB: number | null;
  minVram?: number | null;
  desc?: string;
  installed: boolean;
  active: boolean;
  download: { status: string; percent: number | null; speedMBps: number | null; retried?: number; error: string | null } | null;
}

const fmtGB = (mb?: number) => (typeof mb === 'number' ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : '—');

/** 按显存推荐对话模型档位（与 modelHub 里的 minVram 对齐） */
function pickLlmTier(vramGB: number): string {
  if (vramGB >= 22) return 'qwen3-30b-a3b';
  if (vramGB >= 12) return 'qwen3-14b';
  return 'qwen3-8b';
}

export function Onboarding() {
  const [visible, setVisible] = useState<boolean>(() => shouldShowOnboarding());
  const [loading, setLoading] = useState(true);
  const [hw, setHw] = useState<Hw | null>(null);
  const [rec, setRec] = useState<Rec | null>(null);
  const [deps, setDeps] = useState<Dep[]>([]);
  const [models, setModels] = useState<LlmItem[]>([]);
  const [engine, setEngine] = useState<{ running?: boolean; engineInstalled?: boolean; modelPresent?: boolean; error?: string } | null>(null);
  const [depJob, setDepJob] = useState<{ dep: string; jobId: string; status: string; stage: string; percent: number; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const timerRef = useRef<number | null>(null);

  const loadAll = useCallback(async () => {
    setFailed(false);
    try {
      const [h, r, d, m, e] = await Promise.all([
        api.getHardware() as Promise<Hw>,
        api.getRecommend() as Promise<Rec>,
        api.getDepsStatus() as Promise<{ deps?: Dep[] }>,
        api.getModels() as Promise<{ items?: LlmItem[] }>,
        api.localEngineStatus() as Promise<{ running?: boolean; engineInstalled?: boolean; modelPresent?: boolean; error?: string }>,
      ]);
      setHw(h);
      setRec(r);
      setDeps(d.deps || []);
      setModels(m.items || []);
      setEngine(e);
    } catch (err) {
      setFailed(true);
      setNotice(err instanceof Error ? err.message : '检测失败，请确认工作台服务已启动');
    } finally {
      setLoading(false);
    }
  }, []);

  // 打开（首次或手动）时加载
  useEffect(() => {
    const onOpen = () => {
      setVisible(true);
      setLoading(true);
      void loadAll();
    };
    window.addEventListener(OPEN_ONBOARDING_EVENT, onOpen);
    if (visible) void loadAll();
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, onOpen);
  }, [visible, loadAll]);

  // 模型 / 引擎状态轮询（只在可见且非加载中时）
  useEffect(() => {
    if (!visible || loading) return undefined;
    timerRef.current = window.setInterval(async () => {
      try {
        const [m, e] = await Promise.all([
          api.getModels() as Promise<{ items?: LlmItem[] }>,
          api.localEngineStatus() as Promise<{ running?: boolean }>,
        ]);
        setModels(m.items || []);
        setEngine((prev) => ({ ...prev, ...e }));
      } catch {
        /* 轮询失败忽略 */
      }
    }, 2000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [visible, loading]);

  // 依赖安装任务轮询
  useEffect(() => {
    if (!depJob || depJob.status !== 'running') return undefined;
    const t = window.setInterval(async () => {
      try {
        const j = (await api.getDepJob(depJob.jobId)) as unknown as {
          status?: string;
          stage?: string;
          percent?: number;
          message?: string;
        };
        setDepJob((prev) =>
          prev ? { ...prev, status: j.status || prev.status, stage: j.stage || prev.stage, percent: j.percent || 0, message: j.message || '' } : prev
        );
        if (j.status && j.status !== 'running') {
          if (j.status === 'error') setNotice(`${depJob.dep} 安装失败：${j.message || '未知错误'}`);
          const d = (await api.getDepsStatus()) as unknown as { deps?: Dep[] };
          setDeps(d.deps || []);
        }
      } catch {
        /* ignore */
      }
    }, 1200);
    return () => window.clearInterval(t);
  }, [depJob]);

  const finish = () => {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* ignore */
    }
    setVisible(false);
  };

  const installDep = async (dep: string) => {
    setBusy(`dep:${dep}`);
    setNotice('');
    try {
      const res = (await api.installDep(dep as 'ffmpeg' | 'python' | 'comfyui', false)) as unknown as { jobId?: string };
      if (res?.jobId) {
        setDepJob({ dep, jobId: res.jobId, status: 'running', stage: '准备中', percent: 0, message: '' });
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : `${dep} 安装失败`);
    } finally {
      setBusy(null);
    }
  };

  const startEngine = async () => {
    setBusy('engine');
    setNotice('');
    try {
      const res = (await api.localEngineStart({})) as { ok?: boolean; error?: string };
      if (!res?.ok) setNotice(res?.error || '引擎启动失败');
      const e = (await api.localEngineStatus()) as { running?: boolean };
      setEngine((prev) => ({ ...prev, ...e }));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '引擎启动失败');
    } finally {
      setBusy(null);
    }
  };

  const downloadLlm = async (id: string) => {
    setBusy(`llm:${id}`);
    setNotice('');
    try {
      await api.downloadModel(id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '下载启动失败');
    } finally {
      setBusy(null);
    }
  };

  const vramGB = useMemo(() => (typeof rec?.vramGB === 'number' ? rec.vramGB : (hw?.gpu?.vramTotalMB || 0) / 1024), [rec, hw]);
  const llmTier = useMemo(() => pickLlmTier(vramGB), [vramGB]);
  const chatModels = useMemo(() => models.filter((m) => m.id.startsWith('qwen3-')), [models]);
  const genModels = rec?.models || [];
  const depsReady = deps.filter((d) => d.ready || Boolean(d.external)).length;

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#111113] text-zinc-200 shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[15px] font-semibold text-zinc-100">
              <ShieldCheck className="h-4 w-4 text-sky-300" />
              首次启动 · 环境体检
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">检测硬件 → 匹配模型档位 → 一键补齐运行环境与模型</div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {rec?.label ? (
              <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-[10.5px] text-sky-200">
                {rec.label} · {rec.maxSide || '适配'}
              </span>
            ) : null}
            <button type="button" onClick={finish} className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-300" title="跳过">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
          {loading ? (
            <div className="flex h-56 flex-col items-center justify-center gap-3 text-zinc-500">
              <Loader2 className="h-6 w-6 animate-spin text-sky-300" />
              <span className="text-[12px]">正在检测本机配置与环境…</span>
            </div>
          ) : failed ? (
            <div className="flex h-56 flex-col items-center justify-center gap-3 text-zinc-400">
              <AlertTriangle className="h-6 w-6 text-amber-300" />
              <div className="text-[12px]">{notice || '检测失败'}</div>
              <button type="button" onClick={() => void loadAll()} className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-[11px] hover:bg-white/[0.06]">
                重试
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* 1. 硬件 */}
              <section>
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">① 本机配置</div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <Rocket className="h-3 w-3" /> GPU
                    </div>
                    <div className="mt-1 truncate text-[12px] text-zinc-100" title={hw?.gpu?.name || ''}>
                      {hw?.gpu?.name || '未检测到独显'}
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-500">
                      显存 {fmtGB(hw?.gpu?.vramTotalMB)} · 可用 {fmtGB(hw?.gpu?.vramFreeMB)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <MemoryStick className="h-3 w-3" /> 内存
                    </div>
                    <div className="mt-1 text-[12px] text-zinc-100">{hw?.ram?.totalGB ? `${hw.ram.totalGB} GB` : '—'}</div>
                    <div className="mt-0.5 text-[10px] text-zinc-500">可用 {hw?.ram?.freeGB ?? '—'} GB</div>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <Cpu className="h-3 w-3" /> CPU
                    </div>
                    <div className="mt-1 truncate text-[12px] text-zinc-100" title={hw?.cpu?.model || ''}>
                      {hw?.cpu?.model || '—'}
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-500">{hw?.cpu?.threads || '—'} 线程</div>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <HardDrive className="h-3 w-3" /> 驱动 / 算力
                    </div>
                    <div className="mt-1 text-[12px] text-zinc-100">驱动 {hw?.gpu?.driver || '—'}</div>
                    <div className="mt-0.5 text-[10px] text-zinc-500">Compute {hw?.gpu?.computeCap || '—'}</div>
                  </div>
                </div>
              </section>

              {/* 2. 环境 */}
              <section>
                <div className="mb-1.5 flex items-center justify-between">
                  <div className="text-[11px] font-medium text-zinc-400">② 运行环境（{depsReady}/{deps.length} 就绪）</div>
                  <button type="button" onClick={() => void loadAll()} className="flex items-center gap-1 text-[10px] text-zinc-500 hover:text-zinc-300">
                    <RefreshCw className="h-2.5 w-2.5" /> 重新检测
                  </button>
                </div>
                <div className="overflow-hidden rounded-xl border border-white/[0.07]">
                  {deps.map((d, i) => {
                    // 外部实例（如 WSL 里的 ComfyUI）虽然 ready=false，但已可用，不该再提示安装
                    const ok = d.ready || Boolean(d.external);
                    return (
                    <div key={d.id} className={`flex items-center justify-between gap-3 px-3 py-2 ${i ? 'border-t border-white/[0.05]' : ''}`}>
                      <div className="flex min-w-0 items-center gap-2">
                        {ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
                        <span className="text-[12px] text-zinc-200">{d.name}</span>
                        <span className="truncate text-[10px] text-zinc-500">
                          {ok ? `${d.version || '已就绪'}${d.bundled ? ' · 随包内置' : ''}` : d.detail || '未安装'}
                        </span>
                      </div>
                      {!ok ? (
                        <button
                          type="button"
                          disabled={busy === `dep:${d.id}` || depJob?.status === 'running'}
                          onClick={() => void installDep(d.id)}
                          className="flex shrink-0 items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2 py-1 text-[10px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {busy === `dep:${d.id}` ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Download className="h-2.5 w-2.5" />}
                          一键安装
                        </button>
                      ) : (
                        <span className="shrink-0 text-[10px] text-emerald-300/80">就绪</span>
                      )}
                    </div>
                    );
                  })}
                  {/* 依赖安装进度 */}
                  {depJob ? (
                    <div className="border-t border-white/[0.05] bg-white/[0.02] px-3 py-2">
                      <div className="flex items-center justify-between text-[10px] text-zinc-400">
                        <span>
                          正在安装 {depJob.dep} · {depJob.stage || ''}
                        </span>
                        <span>{depJob.status === 'running' ? `${Math.round(depJob.percent || 0)}%` : depJob.status === 'done' ? '完成' : '失败'}</span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded bg-white/10">
                        <div className="h-full bg-sky-400/70" style={{ width: `${Math.max(2, depJob.percent || 0)}%` }} />
                      </div>
                    </div>
                  ) : null}
                  {/* 内置引擎行 */}
                  <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {engine?.running ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
                      <span className="text-[12px] text-zinc-200">内置大模型引擎</span>
                      <span className="truncate text-[10px] text-zinc-500">
                        {engine?.running ? '运行中' : engine?.engineInstalled === false ? '未找到 llama-server' : '未启动'}
                      </span>
                    </div>
                    {!engine?.running ? (
                      <button
                        type="button"
                        disabled={busy === 'engine'}
                        onClick={() => void startEngine()}
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2 py-1 text-[10px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        {busy === 'engine' ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : null}
                        启动引擎
                      </button>
                    ) : (
                      <span className="shrink-0 text-[10px] text-emerald-300/80">就绪</span>
                    )}
                  </div>
                </div>
              </section>

              {/* 3. 模型 */}
              <section>
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">③ 匹配你的模型</div>

                {/* 对话模型（可下载） */}
                <div className="mb-2 text-[10.5px] text-zinc-500">
                  对话模型 · 本地大模型（按显存 {vramGB.toFixed(0)} GB 推荐 {chatModels.find((m) => m.id === llmTier)?.name || llmTier}）
                </div>
                <div className="space-y-1.5">
                  {chatModels.map((m) => {
                    const dl = m.download;
                    const downloading = dl?.status === 'downloading';
                    const recommended = m.id === llmTier;
                    return (
                      <div key={m.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-zinc-100">
                              <span>{m.name}</span>
                              <span className="text-[9.5px] text-zinc-500">{m.params}</span>
                              {recommended ? <span className="rounded bg-sky-500/15 px-1 py-px text-[9px] text-sky-300">推荐</span> : null}
                              {m.active ? <span className="rounded bg-emerald-500/15 px-1 py-px text-[9px] text-emerald-300">使用中</span> : null}
                              {m.installed && !m.active ? <span className="rounded bg-white/[0.06] px-1 py-px text-[9px] text-zinc-400">已下载</span> : null}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                              {m.sizeGB ? `${m.sizeGB} GB` : ''}
                              {m.minVram ? ` · 建议 ${m.minVram}G 显存` : ''}
                              {m.desc ? ` · ${m.desc}` : ''}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {downloading ? (
                              <span className="text-[10px] text-emerald-300">{dl?.percent != null ? `${dl.percent.toFixed(1)}%` : '下载中'}</span>
                            ) : m.installed ? (
                              <span className="text-[10px] text-emerald-300/80">{m.active ? '已启用' : '已就绪'}</span>
                            ) : (
                              <button
                                type="button"
                                disabled={busy === `llm:${m.id}`}
                                onClick={() => void downloadLlm(m.id)}
                                className="flex items-center gap-1 rounded-lg border border-white/[0.1] px-2 py-1 text-[10px] text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50"
                              >
                                {busy === `llm:${m.id}` ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Download className="h-2.5 w-2.5" />}
                                下载
                              </button>
                            )}
                          </div>
                        </div>
                        {downloading ? (
                          <div className="mt-1.5">
                            <div className="h-1 overflow-hidden rounded bg-white/10">
                              <div className="h-full bg-emerald-400/70" style={{ width: `${Math.max(1, dl?.percent || 0)}%` }} />
                            </div>
                            <div className="mt-0.5 flex justify-between text-[9.5px] text-zinc-500">
                              <span>{dl?.retried ? `重试 ${dl.retried} 次` : '国内镜像直连'}</span>
                              <span>{dl?.speedMBps ? `${dl.speedMBps} MB/s` : '…'}</span>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* 生成模型（只展示，下载在生成引擎面板） */}
                <div className="mb-2 mt-3 text-[10.5px] text-zinc-500">
                  生图 / 生视频模型 · 已装 {genModels.filter((g) => g.installed).length}/{genModels.length}
                  {rec?.comfyOnline ? ' · ComfyUI 已连接' : ' · ComfyUI 未连接'}
                </div>
                <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                  {genModels.map((g, idx) => (
                    <div key={`${g.family}-${g.variant}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-200">
                          <span className="truncate">{g.family} · {g.variant}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                          {g.sizeGB ? `${g.sizeGB} GB` : ''}{g.for ? ` · ${g.for}` : ''}
                        </div>
                      </div>
                      {g.installed ? (
                        <span className="flex shrink-0 items-center gap-1 text-[10px] text-emerald-300/80">
                          <CheckCircle2 className="h-3 w-3" /> 已装
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10px] text-amber-300/80">未装</span>
                      )}
                    </div>
                  ))}
                </div>
                {genModels.some((g) => !g.installed) ? (
                  <div className="mt-1.5 text-[10px] leading-relaxed text-zinc-600">
                    生成模型体积较大（单模型 5–30 GB），不在安装包里，请到「设置 → 生成引擎」下载；对话模型用上面的按钮即可。
                  </div>
                ) : null}
              </section>

              {notice ? <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-[10.5px] leading-relaxed text-amber-200">{notice}</div> : null}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.07] bg-white/[0.015] px-5 py-3">
          <div className="text-[10px] text-zinc-600">之后可在「设置 → 关于 → 重新体检」再次打开</div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={finish} className="rounded-xl border border-white/[0.09] px-3 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.05]">
              跳过，直接进入
            </button>
            <button
              type="button"
              onClick={finish}
              className="flex items-center gap-1.5 rounded-xl bg-sky-500/90 px-3.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-sky-500"
            >
              进入工作台 <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
