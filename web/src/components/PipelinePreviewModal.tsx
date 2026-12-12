import React, { useEffect, useState } from 'react';
import { X, Film, Check, AlertTriangle, ChevronDown, RefreshCw, Loader2 } from 'lucide-react';
import type { ScriptShot } from '../types/canvas';

interface Props {
  open: boolean;
  story: string;
  title?: string;
  shots: ScriptShot[];
  onCancel: () => void;
  onConfirm: () => void;
  /** 按新的镜头数 / 总时长重排分镜（确认前可反复调整） */
  onRegenerate?: (shotCount: number, durationSec: number) => void | Promise<void>;
  regenerating?: boolean;
}

/**
 * 流水线落画布前的分镜确认弹窗。
 * 一键铺 6~10 个节点是不可逆的动作，先让人看一眼镜号、景别、时长与提示词再决定。
 */
export const PipelinePreviewModal: React.FC<Props> = ({
  open,
  story,
  title,
  shots,
  onCancel,
  onConfirm,
  onRegenerate,
  regenerating = false,
}) => {
  const totalSec = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
  const [shotCountDraft, setShotCountDraft] = useState(shots.length || 6);
  const [durationDraft, setDurationDraft] = useState(Math.round(totalSec) || 30);

  // 每次重排后回填服务端算出的实际值
  useEffect(() => {
    if (!open) return;
    setShotCountDraft(shots.length || 6);
    setDurationDraft(Math.round(totalSec) || 30);
  }, [open, shots.length, totalSec]);

  if (!open) return null;
  const nodeCount = shots.length + 3; // 1 脚本 + 1 角色锚点 + N 视频 + 1 剪辑器

  return (
    <div
      data-keep-agent="true"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/72 p-5 backdrop-blur-sm"
      onMouseDown={(e) => {
        // 只有点真正的遮罩才取消：子元素冒泡上来不能误关
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-[920px] flex-col overflow-hidden rounded-[22px] libtv-glass shadow-[0_30px_80px_rgba(0,0,0,0.7)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div data-i18n="true" className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[13.5px] font-medium text-white">
              <Film className="h-4 w-4 text-sky-400" />
              分镜预览 · 确认后才会落画布
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-zinc-500">
              {title || story.slice(0, 40)} · {shots.length} 镜头 · 约 {totalSec}s
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onRegenerate && (
              <div className="flex items-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2 py-1 text-[10.5px] text-zinc-400">
                <span>镜头</span>
                <input
                  type="number"
                  min={4}
                  max={8}
                  value={shotCountDraft}
                  onChange={(e) => setShotCountDraft(Math.max(4, Math.min(8, Number(e.target.value) || 4)))}
                  className="w-9 rounded bg-transparent text-center text-[11px] text-zinc-100 outline-none"
                />
                <span>时长</span>
                <input
                  type="number"
                  min={15}
                  max={180}
                  step={5}
                  value={durationDraft}
                  onChange={(e) => setDurationDraft(Math.max(15, Math.min(180, Number(e.target.value) || 15)))}
                  className="w-11 rounded bg-transparent text-center text-[11px] text-zinc-100 outline-none"
                />
                <span>s</span>
                <button
                  type="button"
                  disabled={regenerating}
                  onClick={() => onRegenerate(shotCountDraft, durationDraft)}
                  className="ml-0.5 flex items-center gap-1 rounded-lg bg-sky-500/20 px-2 py-0.5 text-[10.5px] text-sky-200 hover:bg-sky-500/35 disabled:opacity-50"
                >
                  {regenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  重排
                </button>
              </div>
            )}
            <button type="button" onClick={onCancel} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3.5 text-[12px]">
          <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] px-3 py-2 text-[10.5px] text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            确认后会新建 {nodeCount} 个节点（1 脚本 + 1 角色锚点 + {shots.length} 视频 + 1 剪辑器）并自动连线，画布上会热闹起来。
          </div>

          <div className="space-y-1.5">
            {shots.map((s) => (
              <div key={s.id} className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-sky-500/20 text-[10px] font-semibold text-sky-200">
                    {s.shotNumber}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-zinc-100">{s.arc || '镜头'}</span>
                  <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-zinc-400">{s.scale}</span>
                  <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-zinc-400">{s.camera}</span>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-400">{s.duration}s</span>
                </div>
                <div className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-zinc-400">{s.visual}</div>
                {s.h3Prompt && (
                  <details className="group mt-1">
                    <summary className="flex cursor-pointer list-none items-center gap-1 text-[10px] text-sky-300/90 hover:text-sky-200">
                      <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                      H3 提示词
                    </summary>
                    <pre className="mt-1 max-h-[140px] overflow-auto whitespace-pre-wrap rounded-lg bg-black/35 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">
                      {s.h3Prompt}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>

        <div data-i18n="true" className="flex items-center justify-between gap-3 border-t border-white/[0.07] px-5 py-3">
          <div className="min-w-0 truncate text-[10.5px] text-zinc-500">故事梗概：{story.slice(0, 80)}</div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-white/[0.1] bg-white/[0.05] px-3.5 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400"
            >
              <Check className="h-3.5 w-3.5" /> 确认搭建 {nodeCount} 个节点
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
