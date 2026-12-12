# -*- coding: utf-8 -*-
"""② 分镜预览弹窗：加镜头数 / 时长重排控件（幂等）"""
import io

p = 'web/src/components/PipelinePreviewModal.tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace(
    "import React from 'react';\nimport { X, Film, Check, AlertTriangle, ChevronDown } from 'lucide-react';",
    "import React, { useEffect, useState } from 'react';\nimport { X, Film, Check, AlertTriangle, ChevronDown, RefreshCw, Loader2 } from 'lucide-react';",
    1,
)

s = s.replace(
    """  onCancel: () => void;
  onConfirm: () => void;
}""",
    """  onCancel: () => void;
  onConfirm: () => void;
  /** 按新的镜头数 / 总时长重排分镜（确认前可反复调整） */
  onRegenerate?: (shotCount: number, durationSec: number) => void | Promise<void>;
  regenerating?: boolean;
}""",
    1,
)

s = s.replace(
    """export const PipelinePreviewModal: React.FC<Props> = ({ open, story, title, shots, onCancel, onConfirm }) => {
  if (!open) return null;

  const totalSec = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);""",
    """export const PipelinePreviewModal: React.FC<Props> = ({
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

  if (!open) return null;""",
    1,
)

if 'onRegenerate &&' not in s:
    old_close = """          <button type="button" onClick={onCancel} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
            <X className="h-4 w-4" />
          </button>"""
    new_close = """          <div className="flex shrink-0 items-center gap-1.5">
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
          </div>"""
    if old_close not in s:
        raise SystemExit('未找到关闭按钮锚点')
    s = s.replace(old_close, new_close, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('预览弹窗已加重排控件')
