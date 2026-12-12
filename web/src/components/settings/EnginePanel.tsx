import React, { useEffect, useState } from 'react';
import { Terminal, RefreshCw, Play, Trash2, Loader2, CheckCircle2, AlertTriangle, Download, Cpu, HardDrive } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { useHardware } from '../../hooks/useHardware';
import { Card, CardTitle } from './ui';
import { DepsSection } from './DepsSection';

/** 引擎与工作流：硬件状态、ComfyUI 连接、原生工作流校验、重复权重体检、静默日志 */
export const EnginePanel: React.FC = () => {
  const { hardware } = useHardware();
  const comfy = useStudioStore((s) => s.comfy);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const refreshHardware = useStudioStore((s) => s.refreshHardware);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [workflows, setWorkflows] = useState<Array<{ filename: string; nodeCount: number; linkCount: number; groups: string[] }>>([]);
  const [validation, setValidation] = useState<Record<string, { missingNodes: string[] }>>({});
  const [starting, setStarting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [dupAudit, setDupAudit] = useState<{
    root: string;
    totalReclaimableGB: number;
    groups: Array<{
      fingerprint: string;
      basename: string;
      category: string;
      sizeGB: number;
      keep: { rel: string; sizeGB: number };
      duplicates: Array<{ rel: string; sizeGB: number }>;
    }>;
  } | null>(null);
  const [scanningDups, setScanningDups] = useState(false);
  const [cleaningDups, setCleaningDups] = useState(false);
  const [selectedDups, setSelectedDups] = useState<string[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsData, setLogsData] = useState<{ logsDir: string; comfyLog: string; studioLog: string } | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    api.getWorkflows().then((r) => setWorkflows(r.workflows || [])).catch(() => {});
  }, []);

  const handleLoadLogs = async () => {
    setLogsOpen(true);
    setLoadingLogs(true);
    try {
      setLogsData(await api.getSystemLogs());
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleStartComfy = async () => {
    setStarting(true);
    try {
      const r = await api.startComfy();
      await refreshComfy();
      pushToast(r.alreadyRunning ? `已连接本地 ComfyUI (${r.baseUrl})` : `本地 ComfyUI 已启动 (${r.baseUrl})`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleValidateAll = async () => {
    setValidating(true);
    try {
      const r = await api.validateWorkflows();
      const map: Record<string, { missingNodes: string[] }> = {};
      r.reports.forEach((rep) => {
        map[rep.filename] = { missingNodes: rep.missingNodes };
      });
      setValidation(map);
      pushToast(r.connected ? `已完成 ${r.reports.length} 套工作流节点在线校验` : 'ComfyUI 未运行，仅完成本地结构检查', r.connected ? 'success' : 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setValidating(false);
    }
  };

  const handleScanDuplicates = async () => {
    setScanningDups(true);
    try {
      const r = await api.getDuplicateModels();
      setDupAudit(r);
      setSelectedDups(r.groups.flatMap((g) => g.duplicates.map((d) => d.rel)));
      pushToast(
        r.groups.length > 0
          ? `检测到 ${r.groups.length} 组 SHA-256 一致的重复权重，可释放 ${r.totalReclaimableGB} GB`
          : '模型目录干净，未发现重复权重',
        'info'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setScanningDups(false);
    }
  };

  const handleCleanDuplicates = async () => {
    if (!selectedDups.length) return;
    setCleaningDups(true);
    try {
      const r = await api.cleanDuplicateModels(selectedDups);
      pushToast(`已清理 ${r.deleted.length} 个重复副本，释放 ${r.freedGB} GB`, 'success');
      await handleScanDuplicates();
      await refreshHardware();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setCleaningDups(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* 运行依赖：ffmpeg / Python / ComfyUI 一键安装 */}
      <DepsSection />

      <div className="grid grid-cols-3 gap-3">
        <Card>
          <CardTitle icon={<Cpu className="h-3.5 w-3.5 text-sky-400" />} title="GPU & 显存" />
          <div className="truncate text-[12.5px] font-semibold text-white">{hardware?.gpu.name || '检测中…'}</div>
          <div className="mt-1 text-[11px] text-sky-300">
            {hardware ? `${(hardware.gpu.vramTotalMB / 1024).toFixed(1)} GB · 可用 ${(hardware.gpu.vramFreeMB / 1024).toFixed(1)} GB` : '…'}
          </div>
          <div className="mt-0.5 text-[10px] text-zinc-500">
            CUDA sm_{hardware?.gpu.computeCap || '-'} · Driver {hardware?.gpu.driver || '-'}
          </div>
        </Card>
        <Card>
          <CardTitle icon={<HardDrive className="h-3.5 w-3.5 text-emerald-400" />} title="CPU & 内存 (Offload)" />
          <div className="truncate text-[12.5px] font-semibold text-white">
            {hardware?.cpu.model ? `${hardware.cpu.model.replace(/\s+\d+-Core Processor/i, '').trim()} (${hardware.cpu.threads}T)` : '检测中…'}
          </div>
          <div className="mt-1 text-[11px] text-emerald-300">
            {hardware ? `${hardware.ram.totalGB} GB · 可用 ${hardware.ram.freeGB} GB` : '…'}
          </div>
          <div className="mt-0.5 text-[10px] text-zinc-500">{hardware?.tier || '识别硬件档位…'}</div>
        </Card>
        <Card>
          <CardTitle title="本地 ComfyUI 引擎" />
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
            <span className={`h-2 w-2 rounded-full ${comfy.connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span className="truncate">{comfy.connected ? `已连接 (${comfy.baseUrl.replace(/^https?:\/\//, '')})` : '未启动'}</span>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            {!comfy.connected ? (
              <button
                type="button"
                disabled={starting}
                onClick={handleStartComfy}
                className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/35"
              >
                {starting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} 启动
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await api.freeVram(true);
                  pushToast('已向 ComfyUI 发送显存清理指令 (/free)', 'success');
                }}
                className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.14]"
              >
                <Trash2 className="h-3 w-3" /> 释放显存
              </button>
            )}
            <button
              type="button"
              onClick={() => refreshComfy()}
              className="rounded-lg bg-white/[0.06] p-1.5 text-zinc-400 hover:text-white"
              title="重新探测"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
        </Card>
      </div>

      <Card>
        <CardTitle
          title="原生 ComfyUI 工作流套件"
          hint="H3 T2V / I2V / FLF2V / Ref2VA / 32kHz / 3D 超分 / H3 Image / MOSS Image / SeedVR2 / Kandinsky SR / Fun ControlNet"
          right={
            <button
              type="button"
              disabled={validating}
              onClick={handleValidateAll}
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-[11px] text-sky-300 hover:bg-sky-500/25"
            >
              {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              全量节点在线校验
            </button>
          }
        />
        <div className="grid grid-cols-2 gap-2.5">
          {workflows.map((wf) => {
            const v = validation[wf.filename];
            const ok = v && v.missingNodes.length === 0;
            return (
              <div key={wf.filename} className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                <div className="min-w-0 pr-2">
                  <div className="truncate text-[11.5px] font-medium text-zinc-100">{wf.filename}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[10px] text-zinc-500">
                    <span>
                      {wf.nodeCount} 节点 · {wf.linkCount} 连线
                    </span>
                    {v &&
                      (ok ? (
                        <span className="flex items-center gap-0.5 text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> 通过
                        </span>
                      ) : (
                        <span className="flex items-center gap-0.5 text-amber-400">
                          <AlertTriangle className="h-3 w-3" /> 缺: {v.missingNodes.join(', ')}
                        </span>
                      ))}
                  </div>
                </div>
                <a
                  href={`/api/workflows/${encodeURIComponent(wf.filename)}`}
                  download={wf.filename}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1.5 text-[10.5px] text-zinc-200 hover:bg-white/[0.15]"
                >
                  <Download className="h-3 w-3" /> 导出
                </a>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardTitle
          title="本地权重库 & 视觉大脑"
          hint={hardware ? `扩散与超分 ${hardware.localModels.diffusion.length} 个 · 文本编码器 ${hardware.localModels.textEncoders.length} 个 · LoRA ${hardware.localModels.loras.length} 个` : '检测中…'}
          right={
            <div className="flex items-center gap-1.5">
              {hardware?.localVlm?.loadedInVram && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.unloadVlm();
                    await refreshHardware();
                    pushToast('已卸载本地 Qwen2.5-VL 显存占用', 'success');
                  }}
                  className="rounded-lg bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/[0.15]"
                >
                  释放视觉大脑显存
                </button>
              )}
              <button
                type="button"
                disabled={scanningDups}
                onClick={handleScanDuplicates}
                className="flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[10.5px] text-amber-200 hover:bg-amber-500/22"
              >
                {scanningDups ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} 扫描重复权重
              </button>
            </div>
          }
        />
        {dupAudit && dupAudit.groups.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-amber-200">
              <span>
                发现 {dupAudit.groups.length} 组 SHA-256 完全一致的副本，可释放 {dupAudit.totalReclaimableGB} GB
              </span>
              <button
                type="button"
                disabled={cleaningDups || selectedDups.length === 0}
                onClick={handleCleanDuplicates}
                className="flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 text-[10.5px] font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-45"
              >
                {cleaningDups ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />} 清理已勾选 ({selectedDups.length})
              </button>
            </div>
            <div className="max-h-[170px] space-y-1.5 overflow-y-auto pr-1 text-[10.5px]">
              {dupAudit.groups.map((g) => (
                <div key={g.fingerprint} className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
                  <div className="flex items-center justify-between text-zinc-200">
                    <span className="truncate font-medium">{g.basename}</span>
                    <span className="shrink-0 font-mono text-amber-300">{g.sizeGB} GB</span>
                  </div>
                  <div className="mt-1 text-emerald-300/90">保留主本：{g.keep.rel}</div>
                  {g.duplicates.map((d) => (
                    <label key={d.rel} className="mt-1 flex cursor-pointer items-center gap-1.5 text-zinc-300">
                      <input
                        type="checkbox"
                        checked={selectedDups.includes(d.rel)}
                        onChange={(e) =>
                          setSelectedDups((prev) => (e.target.checked ? [...prev, d.rel] : prev.filter((x) => x !== d.rel)))
                        }
                        className="accent-amber-400"
                      />
                      <span className="truncate text-rose-300/90">冗余副本：{d.rel}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-[10.5px] text-zinc-500">
            {dupAudit ? '未发现重复权重，模型目录干净。' : '扫描会比对权重文件的 SHA-256，完全一致才允许删除，主副本始终保留。'}
          </div>
        )}
      </Card>

      <Card>
        <CardTitle
          title="静默后台日志"
          hint="ComfyUI 与工作台后端的运行日志尾部（各 120 行）"
          right={
            <button
              type="button"
              onClick={() => (logsOpen ? setLogsOpen(false) : handleLoadLogs())}
              className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
            >
              <Terminal className="h-3 w-3 text-sky-400" /> {logsOpen ? '收起' : '查看日志'}
            </button>
          }
        />
        {logsOpen && (
          <div className="space-y-2">
            {logsData?.logsDir && <div className="break-all text-[10px] text-zinc-500">日志目录：{logsData.logsDir}</div>}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <div className="mb-1 text-[10.5px] text-zinc-400">ComfyUI</div>
                <pre className="max-h-40 overflow-auto rounded-xl bg-black/40 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-300 whitespace-pre-wrap">
                  {loadingLogs ? '加载中…' : logsData?.comfyLog || '（暂无日志文件）'}
                </pre>
              </div>
              <div>
                <div className="mb-1 text-[10.5px] text-zinc-400">Studio 后端</div>
                <pre className="max-h-40 overflow-auto rounded-xl bg-black/40 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-300 whitespace-pre-wrap">
                  {loadingLogs ? '加载中…' : logsData?.studioLog || '（暂无日志文件）'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
};
