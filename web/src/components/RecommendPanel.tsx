import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ServerCog,
} from 'lucide-react';
import { useRecommendation } from '../hooks/useHardware';
import { api } from '../services/api';
import { useStudioStore } from '../store/studioStore';
import type { RecommendModel } from '../types/canvas';

type GenCatalog = Awaited<ReturnType<typeof api.getGenModels>>;
type GenItem = GenCatalog['items'][number];

const LEVEL_LABEL: Record<string, string> = {
  ok: '可运行',
  slow: '可跑但慢',
  manual: '需手动跑',
  skip: '本机不推荐',
};

/**
 * 本机检验与模型推荐：把独立页 /system-check.html 的能力收进设置弹窗，
 * 数据来自 /api/recommend（显存分档 + 推荐模型/工作流 + ComfyUI 在线探测）。
 */
export const RecommendPanel: React.FC = () => {
  const { data, loading, error, refresh } = useRecommendation();
  const pushToast = useStudioStore((s) => s.pushToast);

  // 生成模型下载状态：与「设置 → 生成引擎」同一套 /api/gen-models（ModelScope 国内镜像直连）
  const [gen, setGen] = useState<GenCatalog | null>(null);
  const [genBusy, setGenBusy] = useState<string | null>(null);
  const [genError, setGenError] = useState('');
  const prevDownloadingRef = useRef<Set<string>>(new Set());

  const loadGen = useCallback(async () => {
    try {
      setGen(await api.getGenModels());
    } catch {
      /* 后端未就绪时静默失败，下次轮询补上 */
    }
  }, []);

  useEffect(() => {
    void loadGen();
  }, [loadGen]);

  const anyDownloading = !!gen?.items.some((g) => g.download?.status === 'downloading');
  useEffect(() => {
    if (!anyDownloading) return;
    const timer = setInterval(() => void loadGen(), 1500);
    return () => clearInterval(timer);
  }, [anyDownloading, loadGen]);

  // 下载状态从「下载中」脱离时：提示成功/失败，并刷新已装状态
  useEffect(() => {
    const items = gen?.items || [];
    const now = new Set(items.filter((g) => g.download?.status === 'downloading').map((g) => g.id));
    const prev = prevDownloadingRef.current;
    prevDownloadingRef.current = now;
    if (prev.size === 0) return;
    let changed = false;
    for (const id of prev) {
      if (now.has(id)) continue;
      changed = true;
      const g = items.find((x) => x.id === id);
      if (g?.installed) pushToast(`模型下载完成：${g.name}`, 'success');
      else if (g?.download?.status === 'error') pushToast(`下载失败：${g.download.error || g.name}`, 'error');
    }
    if (changed) {
      void loadGen();
      void refresh();
    }
  }, [gen, loadGen, refresh, pushToast]);

  const handleDownload = async (m: RecommendModel) => {
    const ids = m.genIds || [];
    if (ids.length === 0) return;
    setGenBusy(m.variant);
    setGenError('');
    try {
      for (const id of ids) await api.downloadGenModel(id);
      pushToast(`开始下载 ${m.family} · ${m.variant}`, 'success');
      await loadGen();
    } catch (err) {
      const msg = (err as Error).message || String(err);
      setGenError(msg);
      pushToast(`下载启动失败：${msg}`, 'error');
    } finally {
      setGenBusy(null);
    }
  };

  const handleRefresh = async () => {
    try {
      await refresh();
      pushToast('已重新采样本机硬件与 ComfyUI 状态', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  if (loading && !data) {
    return (
      <div className="flex h-40 items-center justify-center gap-2 text-[12px] text-zinc-400">
        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
        正在采样本机显存、内存与 ComfyUI 在线状态…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-[12px] text-rose-200">
        本机检验失败：{error}
        <button
          type="button"
          onClick={handleRefresh}
          className="ml-3 rounded-lg border border-rose-300/40 px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
        >
          重试
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-4">
      {/* 概览 */}
      <div className="grid grid-cols-4 gap-2.5">
        <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
          <div className="text-[10.5px] text-zinc-500">显存</div>
          <div className="mt-1 text-[15px] font-semibold text-white tabular-nums">{data.vramGB} GB</div>
          <div className="mt-0.5 text-[10.5px] text-sky-300">
            {data.label} · 建议 ≤ {data.maxSide}
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
          <div className="text-[10.5px] text-zinc-500">系统内存</div>
          <div className="mt-1 text-[15px] font-semibold text-white tabular-nums">{data.ramGB} GB</div>
          <div className="mt-0.5 text-[10.5px] text-zinc-500">大模型 offload 缓冲</div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
          <div className="text-[10.5px] text-zinc-500">ComfyUI</div>
          <div className={`mt-1 flex items-center gap-1.5 text-[13px] font-semibold ${data.comfyOnline ? 'text-emerald-300' : 'text-amber-300'}`}>
            <span className={`h-2 w-2 rounded-full ${data.comfyOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            {data.comfyOnline ? '在线' : '未连接'}
          </div>
          <div className="mt-0.5 text-[10.5px] text-zinc-500">/object_info 探测</div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
          <div className="text-[10.5px] text-zinc-500">已装扩散权重</div>
          <div className="mt-1 text-[15px] font-semibold text-white tabular-nums">{data.installedCount}</div>
          <div className="mt-0.5 text-[10.5px] text-zinc-500">UNET / Checkpoint 清单</div>
        </div>
      </div>

      {/* 推荐模型 */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[12.5px] font-medium text-zinc-200">按显存推荐的模型</div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.12]"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> 重新检测
          </button>
        </div>
        <div className="overflow-hidden rounded-xl border border-white/[0.07]">
          <table className="w-full text-[11.5px]">
            <thead className="bg-white/[0.04] text-[10.5px] text-zinc-400">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">系列</th>
                <th className="px-3 py-1.5 text-left font-medium">型号</th>
                <th className="px-3 py-1.5 text-right font-medium">体积</th>
                <th className="px-3 py-1.5 text-left font-medium">用途</th>
                <th className="px-3 py-1.5 text-left font-medium">显存</th>
                <th className="px-3 py-1.5 text-left font-medium">本机</th>
              </tr>
            </thead>
            <tbody>
              {data.models.map((m) => {
                const genIds = m.genIds || [];
                const genItems = genIds
                  .map((id) => gen?.items.find((g) => g.id === id))
                  .filter(Boolean) as GenItem[];
                const installed = !!m.installed || (genItems.length > 0 && genItems.every((g) => g.installed));
                const downloadingItem = genItems.find((g) => g.download?.status === 'downloading');
                const failedItem = genItems.find((g) => g.download?.status === 'error' && !g.installed);
                const busyThis = genBusy === m.variant;
                const pct = downloadingItem?.download?.percent ?? null;
                const dl = downloadingItem?.download;
                return (
                  <tr key={`${m.family}-${m.variant}`} className="border-t border-white/[0.05]">
                    <td className="px-3 py-1.5 text-zinc-300">{m.family}</td>
                    <td className="px-3 py-1.5 text-zinc-100">{m.variant}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-zinc-400 tabular-nums">{m.sizeGB} GB</td>
                    <td className="px-3 py-1.5 text-zinc-400">{m.for}</td>
                    <td className="px-3 py-1.5 text-zinc-400">
                      {m.fit}
                      {m.notRecommended && (
                        <span className="ml-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] text-rose-300">不推荐</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {installed ? (
                        <span className="flex items-center gap-1 whitespace-nowrap text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> 已装
                        </span>
                      ) : downloadingItem ? (
                        <div className="min-w-[86px]">
                          <div className="flex items-center gap-1 whitespace-nowrap text-[10.5px] text-emerald-300 tabular-nums">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            下载中 {pct != null ? `${pct.toFixed(0)}%` : ''}
                          </div>
                          <div className="mt-0.5 h-1 overflow-hidden rounded bg-white/10">
                            <div className="h-full rounded bg-emerald-400/70" style={{ width: `${Math.max(1, pct || 0)}%` }} />
                          </div>
                          <div className="mt-0.5 whitespace-nowrap text-[9px] text-zinc-500 tabular-nums">
                            {dl ? `${(dl.received / 1024 ** 3).toFixed(1)}/${(dl.total / 1024 ** 3).toFixed(1)}GB` : ''}
                            {dl?.speedMBps ? ` · ${dl.speedMBps}MB/s` : ''}
                          </div>
                        </div>
                      ) : genIds.length > 0 ? (
                        <button
                          type="button"
                          disabled={genBusy !== null}
                          onClick={() => void handleDownload(m)}
                          title={failedItem ? `上次下载失败：${failedItem.download?.error || ''}（点击重试）` : '一键下载到 ComfyUI models 目录（ModelScope 国内镜像，断点续传）'}
                          className={`flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10.5px] disabled:opacity-60 ${
                            failedItem
                              ? 'border-rose-400/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                              : 'border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                          }`}
                        >
                          {busyThis ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                          {failedItem ? '重试下载' : '一键下载'}
                        </button>
                      ) : (
                        <a
                          href={`https://www.modelscope.cn/search?search=${encodeURIComponent(m.variant.split(' ')[0])}`}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 whitespace-nowrap text-amber-300 hover:text-amber-200"
                        >
                          <Download className="h-3 w-3" /> 待下载
                          <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {genError ? <div className="mt-1.5 break-all text-[10.5px] text-rose-300">下载启动失败：{genError}</div> : null}
        {anyDownloading ? (
          <div className="mt-1.5 text-[10.5px] text-emerald-300/90">模型正在后台下载，可关闭弹窗让它在后台继续；完成后这里会自动显示「已装」。</div>
        ) : null}
      </div>

      {/* 推荐工作流 */}
      <div>
        <div className="mb-2 text-[12.5px] font-medium text-zinc-200">推荐工作流就绪度</div>
        <div className="grid grid-cols-2 gap-2">
          {data.workflows.map((w) => (
            <div key={w.id} className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#18181A] px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-[11.5px] text-zinc-100">
                  <span className="mr-1.5 font-mono text-[10px] text-zinc-500">{w.id}</span>
                  {w.name}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-zinc-500">依赖：{w.need}</div>
              </div>
              <span
                className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                  w.ready
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : w.level === 'slow'
                      ? 'bg-amber-500/15 text-amber-300'
                      : w.level === 'skip'
                        ? 'bg-rose-500/15 text-rose-300'
                        : w.level === 'manual'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-white/[0.06] text-zinc-400'
                }`}
              >
                {w.ready ? '就绪' : LEVEL_LABEL[w.level] || '待补齐'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 提示 */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-300">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> 判断依据与提示
        </div>
        <ul className="space-y-1 text-[11px] leading-relaxed text-zinc-400">
          {data.notes.map((n, i) => (
            <li key={i} className="flex gap-1.5">
              <span className="text-zinc-600">·</span>
              <span>{n}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center gap-2 border-t border-white/[0.06] pt-2 text-[10.5px] text-zinc-500">
          <ServerCog className="h-3 w-3" />
          完整版检验页仍保留在
          <a href="/system-check.html" target="_blank" rel="noreferrer" className="text-sky-300 hover:text-sky-200">
            /system-check.html
          </a>
          （含提示词生成雏形，便于排障时独立打开）
        </div>
      </div>
    </div>
  );
};
