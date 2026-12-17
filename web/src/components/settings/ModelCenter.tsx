import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, Play, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../../services/api';

type Catalog = Awaited<ReturnType<typeof api.getModels>>;
type Item = Catalog['items'][number];
type GenCatalog = Awaited<ReturnType<typeof api.getGenModels>>;

const fmtGB = (gb: number | null | undefined) => (gb == null ? '—' : `${gb.toFixed(gb < 1 ? 2 : 1)} GB`);

/**
 * 本地模型中心
 * - 内置清单走 ModelScope 国内镜像直链，下载不需要账号
 * - 轮询拿到「未下载 / 下载中 % / 已就绪 / 使用中」，下完一键切换并重启引擎
 */
export function ModelCenter() {
  const [data, setData] = useState<Catalog | null>(null);
  const [gen, setGen] = useState<GenCatalog | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [models, gens] = await Promise.all([api.getModels(), api.getGenModels()]);
      setData(models);
      setGen(gens);
    } catch {
      /* 后端未就绪时静默失败，下次轮询会补上 */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (id: string, fn: () => Promise<unknown>, okText: string) => {
    setBusy(id);
    setNotice('');
    try {
      await fn();
      setNotice(okText);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const items = data?.items || [];
  const anyDownloading = items.some((i) => i.download?.status === 'downloading');

  return (
    <div className="mt-3 border-t border-white/[0.07] pt-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-medium text-zinc-200">本地模型</span>
          {anyDownloading && <Loader2 className="h-3 w-3 animate-spin text-emerald-300" />}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="flex items-center gap-1 rounded-lg border border-white/[0.09] px-2 py-1 text-[10px] text-zinc-400 hover:bg-white/[0.05]"
        >
          <RefreshCw className="h-2.5 w-2.5" /> 刷新
        </button>
      </div>

      <div className="mt-1 text-[10px] leading-relaxed text-zinc-500">
        下载源：ModelScope 国内镜像（直连，无需账号）
        {data?.dir ? <div className="mt-0.5 break-all text-zinc-600">目录：{data.dir}</div> : null}
      </div>

      {notice ? <div className="mt-1.5 break-all text-[10.5px] text-amber-200/90">{notice}</div> : null}

      <div className="mt-2 space-y-1.5">
        {items.map((item) => {
          const dl = item.download;
          const downloading = dl?.status === 'downloading';
          const failed = dl?.status === 'error';
          const pct = dl?.percent ?? 0;
          const isBusy = busy === item.id;

          return (
            <div
              key={item.id}
              className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-2.5 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-100">
                    <span className="truncate">{item.name}</span>
                    <span className="shrink-0 text-[9.5px] text-zinc-500">{item.params}</span>
                    {item.active ? (
                      <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-px text-[9px] text-emerald-300">使用中</span>
                    ) : null}
                    {item.installed && !item.active ? (
                      <span className="shrink-0 rounded bg-white/[0.06] px-1 py-px text-[9px] text-zinc-400">已下载</span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[10px] leading-relaxed text-zinc-500">
                    {fmtGB(item.installed ? item.localSizeGB ?? item.sizeGB : item.sizeGB)}
                    {item.minVram ? ` · 建议 ${item.minVram}G 显存` : ''}
                    {item.desc ? ` · ${item.desc}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {downloading ? (
                    <span className="text-[10px] text-emerald-300">
                      {dl?.percent != null ? `${pct.toFixed(1)}%` : '下载中'}
                    </span>
                  ) : item.active ? (
                    <span className="text-[10px] text-emerald-300/80">已启用</span>
                  ) : item.installed ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void run(item.id, () => api.activateModel(item.id), `已切换到 ${item.name}`)}
                        className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Play className="h-2.5 w-2.5" />}
                        使用
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void run(item.id, () => api.deleteModel(item.id), `已删除 ${item.name}`)}
                        className="rounded-lg border border-white/[0.09] p-1 text-zinc-500 hover:bg-white/[0.05] hover:text-rose-300 disabled:opacity-60"
                        title="删除权重"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void run(item.id, () => api.downloadModel(item.id), `已开始下载 ${item.name}`)}
                      className="flex items-center gap-1 rounded-lg border border-white/[0.09] px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/[0.06] disabled:opacity-60"
                    >
                      {isBusy ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Download className="h-2.5 w-2.5" />}
                      下载
                    </button>
                  )}
                </div>
              </div>

              {downloading ? (
                <div className="mt-1.5">
                  <div className="h-1 overflow-hidden rounded bg-white/10">
                    <div className="h-full rounded bg-emerald-400/70" style={{ width: `${Math.max(1, pct)}%` }} />
                  </div>
                  <div className="mt-0.5 flex justify-between text-[9.5px] text-zinc-500">
                    <span>
                      {(dl!.received / 1024 ** 3).toFixed(2)} / {(dl!.total / 1024 ** 3).toFixed(2)} GB
                    </span>
                    <span>
                      {dl!.retried ? `重试 ${dl!.retried} · ` : ''}
                      {dl!.speedMBps ? `${dl!.speedMBps} MB/s` : '…'}
                    </span>
                  </div>
                </div>
              ) : null}

              {failed ? (
                <div className="mt-1 text-[9.5px] text-rose-300">下载失败：{dl?.error}</div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="mt-2 text-[9.5px] leading-relaxed text-zinc-600">
        自己的 .gguf 也可以直接丢进上面的目录，刷新后会出现「本地文件」条目。
      </div>

      {/* 生成模型（生图 / 生视频） */}
      <div className="mt-3 border-t border-white/[0.07] pt-3">
        <div className="flex items-center justify-between">
          <div className="text-[12px] font-medium text-zinc-200">生成模型（生图 / 生视频）</div>
          {gen?.dir ? (
            <span className="truncate text-[9.5px] text-zinc-500" title={gen.dir}>
              ComfyUI models 目录已定位
            </span>
          ) : (
            <span className="text-[9.5px] text-amber-300/80">未找到 ComfyUI 模型目录</span>
          )}
        </div>
        <div className="mt-1 text-[10px] leading-relaxed text-zinc-500">
          来源：ModelScope 国内镜像 · 下载后自动放进 ComfyUI 对应目录（diffusion_models / text_encoders / vae）
        </div>

        <div className="mt-2 space-y-1.5">
          {(gen?.items || []).map((item) => {
            const dl = item.download;
            const downloading = dl?.status === 'downloading';
            const pct = dl?.percent ?? 0;
            const isBusy = busy === `gen:${item.id}`;
            return (
              <div key={item.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-100">
                      <span className="truncate">{item.name}</span>
                      <span className="shrink-0 text-[9.5px] text-zinc-500">{item.minVram ? `建议 ${item.minVram}G 显存` : ''}</span>
                      {item.installed ? (
                        <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-px text-[9px] text-emerald-300">已下载</span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[10px] leading-relaxed text-zinc-500">
                      {fmtGB(item.sizeGB)}
                      {item.desc ? ` · ${item.desc}` : ''}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {item.files.map((f) => (
                        <div key={f.file} className="flex items-center gap-1.5 text-[9.5px]">
                          <span className={f.installed ? 'text-emerald-300/80' : 'text-zinc-500'}>{f.installed ? '✓' : '·'}</span>
                          <span className="truncate text-zinc-500" title={`${f.dir}/${f.file}`}>
                            {f.dir}/{f.file}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {downloading ? (
                      <span className="text-[10px] text-emerald-300">{dl?.percent != null ? `${pct.toFixed(1)}%` : '下载中'}</span>
                    ) : item.installed ? (
                      <span className="text-[10px] text-emerald-300/80">已就绪</span>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void run(`gen:${item.id}`, () => api.downloadGenModel(item.id), `已开始下载 ${item.name}`)}
                        className="flex items-center gap-1 rounded-lg border border-white/[0.09] px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/[0.06] disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Download className="h-2.5 w-2.5" />}
                        下载
                      </button>
                    )}
                  </div>
                </div>

                {downloading ? (
                  <div className="mt-1.5">
                    <div className="h-1 overflow-hidden rounded bg-white/10">
                      <div className="h-full rounded bg-emerald-400/70" style={{ width: `${Math.max(1, pct)}%` }} />
                    </div>
                    <div className="mt-0.5 flex justify-between text-[9.5px] text-zinc-500">
                      <span>
                        {(dl!.received / 1024 ** 3).toFixed(2)} / {(dl!.total / 1024 ** 3).toFixed(2)} GB
                        {dl!.retried ? ` · 重试 ${dl!.retried}` : ''}
                      </span>
                      <span>{dl!.speedMBps ? `${dl!.speedMBps} MB/s` : '…'}</span>
                    </div>
                  </div>
                ) : null}
                {dl?.status === 'error' ? <div className="mt-1 text-[9.5px] text-rose-300">下载失败：{dl?.error}</div> : null}
              </div>
            );
          })}
        </div>

        <div className="mt-2 text-[9.5px] leading-relaxed text-zinc-600">
          MiniMax H3 / MOSS-Image 目前没有公开的 ComfyUI 单文件包，仍需手动放进 ComfyUI 的 models 目录。
        </div>
      </div>
    </div>
  );
}
