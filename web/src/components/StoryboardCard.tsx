import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clapperboard,
  FileSpreadsheet,
  FileText,
  Film,
  Link2,
  Link2Off,
  Loader2,
  Plus,
  RefreshCw,
  ScrollText,
  Table2,
  Trash2,
  Users,
  Download,
} from 'lucide-react';
import type { CanvasNode, ScriptShot, StoryboardLayout, VideoGenMode } from '../types/canvas';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

interface Props {
  node: CanvasNode;
}

const RM_LABEL: Record<string, string> = {
  ref2va: 'Ref2VA 多图一致',
  flf2v: 'FLF2V 首尾帧续接',
  i2v: 'I2V 首帧驱动',
  t2v: 'T2V 文生视频',
};

/** 随内容自动增减高度的多行输入框 */
const AutoTextarea: React.FC<{
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  minH?: number;
  maxH?: number;
}> = ({ value, onChange, placeholder, className = '', minH = 30, maxH = 200 }) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(maxH, Math.max(minH, el.scrollHeight))}px`;
  }, [value, minH, maxH]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`resize-none overflow-hidden ${className}`}
    />
  );
};

/**
 * 画布上的「分镜表」节点 —— 分镜表本体直接落在画布上。
 * 剧本视图：逐镜卡片，可直接在节点里编辑场次/景别/运镜/画面/台词/角色/模式/时长，增删镜头；
 * 表格视图：紧凑速览（镜号/景别/画面/对白/时长）；
 * 绑定脚本节点后编辑会回写脚本节点并保持双向同步，未绑定时作为独立手动快照保存。
 */
export const StoryboardCard: React.FC<Props> = ({ node }) => {
  const nodes = useStudioStore((s) => s.nodes);
  const characters = useStudioStore((s) => s.characters);
  const updateNode = useStudioStore((s) => s.updateNode);
  const generateShotVideos = useStudioStore((s) => s.generateShotVideos);
  const setExpandedPanelNode = useStudioStore((s) => s.setExpandedPanelNode);

  const [generating, setGenerating] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<null | 'xlsx' | 'docx' | 'pdf'>(null);

  const data = node.storyboardData;
  const sourceId = data?.sourceNodeId;
  const sourceNode = sourceId
    ? nodes.find((n) => n.id === sourceId && (n.kind === 'script' || n.kind === 'script_legacy')) || null
    : null;
  const linked = data?.linked !== false;
  const pushToast = (msg: string, tone: 'success' | 'error' | 'info' = 'info') =>
    useStudioStore.getState().pushToast(msg, tone);

  const shots: ScriptShot[] = useMemo(() => {
    if (linked && sourceNode?.scriptData?.shots) return sourceNode.scriptData.shots;
    return data?.shots || [];
  }, [linked, sourceNode, data?.shots]);

  const story = linked && sourceNode ? sourceNode.scriptData?.story || '' : data?.story || '';
  const layout: StoryboardLayout = data?.layout || 'screenplay';
  const totalSec = shots.reduce((a, b) => a + Number(b.duration || 5), 0);
  const groupCount = new Set(shots.map((s) => s.groupId).filter(Boolean)).size;
  const sheetTitle = data?.title || sourceNode?.title || node.title.replace(/^分镜表\s*·\s*/, '');

  const patchData = (patch: Partial<NonNullable<CanvasNode['storyboardData']>>) => {
    const cur = useStudioStore.getState().nodes.find((n) => n.id === node.id);
    const base = cur?.storyboardData || { shots: [] };
    updateNode(node.id, { storyboardData: { ...base, ...patch, updatedAt: new Date().toISOString() } });
  };

  /** 写回镜头列表：跟随脚本时同步回写剧本节点的 scriptData（脚本面板/生成镜头共用同一份数据），否则写入本节点快照 */
  const applyShots = (nextShots: ScriptShot[]) => {
    const total = nextShots.reduce((a, b) => a + Number(b.duration || 5), 0);
    if (linked && sourceNode && sourceNode.kind === 'script') {
      const sd = sourceNode.scriptData;
      updateNode(sourceNode.id, {
        scriptData: {
          ...sd,
          story: sd?.story || '',
          targetDurationSec: total,
          shotCount: nextShots.length,
          shots: nextShots,
        },
      });
    }
    patchData({ shots: nextShots, story });
  };

  const updateShot = (idx: number, patch: Partial<ScriptShot>) => {
    applyShots(shots.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const addShot = () => {
    const num = shots.length + 1;
    const item: ScriptShot = {
      id: `shot-${Date.now()}`,
      shotNumber: num,
      arc: '推进镜头',
      scale: '中景 Medium',
      camera: '缓慢推镜 Slow Push-In',
      duration: 5,
      character: characters[0]?.name || '主角',
      recommendedMode: num === 1 ? 'ref2va' : 'flf2v',
      visual: '',
      dialogueAudio: '',
      h3Prompt: '',
    };
    applyShots([...shots, item]);
  };

  const removeShot = (idx: number) => {
    applyShots(shots.filter((_, i) => i !== idx));
  };

  const handleResync = () => {
    if (!sourceId) return;
    if (!sourceNode) {
      patchData({ linked: false });
      pushToast('来源脚本节点已不存在，分镜表已保留当前快照', 'info');
      return;
    }
    patchData({
      linked: true,
      shots: sourceNode.scriptData?.shots || [],
      story: sourceNode.scriptData?.story || '',
    });
    pushToast('已从脚本节点重新同步分镜表', 'success');
  };

  const handleDetach = () => {
    if (!data) return;
    patchData({ linked: false, shots, story });
  };

  /** 生成全部镜头：需要分镜表绑定到剧本节点（画布镜头节点由「按资产铺画布」创建） */
  const handleGenerateAll = async () => {
    if (generating) return;
    if (!shots.length) {
      pushToast('分镜表还是空的，先新增镜头或从脚本拆解分镜', 'info');
      return;
    }
    if (!sourceNode || sourceNode.kind !== 'script') {
      pushToast('分镜表需先绑定到剧本节点，才能批量生成镜头', 'info');
      return;
    }
    setGenerating(true);
    try {
      await generateShotVideos(sourceNode.id, sourceNode.scriptData?.linkMode || 'ref');
    } finally {
      setGenerating(false);
    }
  };

  const handleExport = async (fmt: 'xlsx' | 'docx' | 'pdf') => {
    if (!shots.length && !story.trim()) {
      pushToast('分镜表为空，暂无可导出内容', 'info');
      return;
    }
    setExportingFmt(fmt);
    try {
      await api.exportScriptDoc(fmt, {
        title: sheetTitle || '分镜表',
        story,
        shots: shots as unknown as Array<Record<string, unknown>>,
      });
      pushToast(`已导出 ${fmt.toUpperCase()} 分镜文档`, 'success');
    } catch (err) {
      pushToast(`导出失败：${(err as Error).message}`, 'error');
    } finally {
      setExportingFmt(null);
    }
  };

  const selectSelf = (e: React.MouseEvent) => {
    e.stopPropagation();
    useStudioStore.getState().selectNodes([node.id]);
  };

  const openScriptPanel = () => {
    if (sourceNode) setExpandedPanelNode(sourceNode.id);
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#19191B]">
      {/* 表头：片名 + 统计 + 视图切换 */}
      <div
        onMouseDown={selectSelf}
        className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#161618] px-3.5 py-2"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[12.5px] font-medium text-zinc-100">《{sheetTitle}》分镜表</span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] ${
                sourceNode && linked ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
              }`}
              title={sourceNode && linked ? '与脚本节点实时同步，节点内编辑会回写脚本' : '独立快照，不随脚本节点变化'}
            >
              {sourceNode && linked ? '跟随脚本' : '手动快照'}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[10.5px] text-zinc-500">
            {shots.length} 个镜头 · 合计 {totalSec} 秒
            {groupCount > 0 ? ` · ${groupCount} 个视频镜组（每组 ≤15 秒，一组 = 一次视频生成）` : ''}
            {sourceNode ? ` · 来源：${sourceNode.title}` : ''}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.03] p-0.5">
            <button
              type="button"
              onClick={() => patchData({ layout: 'screenplay' })}
              title="剧本分镜格式（逐镜卡片，可直接编辑）"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] transition-colors ${
                layout === 'screenplay' ? 'bg-sky-500/25 text-sky-200' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <ScrollText className="h-3 w-3" /> 剧本
            </button>
            <button
              type="button"
              onClick={() => patchData({ layout: 'table' })}
              title="紧凑表格（镜号 / 景别 / 画面 / 对白 / 时长）"
              className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] transition-colors ${
                layout === 'table' ? 'bg-sky-500/25 text-sky-200' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Table2 className="h-3 w-3" /> 表格
            </button>
          </div>
          {sourceId && (
            <>
              <button
                type="button"
                onClick={handleResync}
                title="从来源脚本节点重新同步分镜"
                className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-sky-300"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => (linked ? handleDetach() : patchData({ linked: true }))}
                title={linked ? '解除跟随（固定为手动快照，可自由编辑）' : '恢复跟随脚本节点'}
                className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
              >
                {linked ? <Link2 className="h-3 w-3 text-emerald-400" /> : <Link2Off className="h-3 w-3 text-amber-400" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 工具条：增删镜头 / 生成 / 导出 / 打开脚本面板 */}
      <div
        onMouseDown={selectSelf}
        className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.05] bg-[#171719] px-3 py-1.5"
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={addShot}
            title="在当前分镜表末尾新增一个镜头"
            className="flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10.5px] text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white"
          >
            <Plus className="h-3 w-3" /> 新增镜头
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateAll}
            title="按当前衔接方式提交全部镜头渲染（画布上需已铺镜头节点）"
            className="flex items-center gap-1 rounded-md bg-violet-500/20 px-2 py-0.5 text-[10.5px] font-medium text-violet-200 transition-colors hover:bg-violet-500/30 disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clapperboard className="h-3 w-3" />}
            {generating ? '提交中…' : '生成全部镜头'}
          </button>
          {sourceNode && (
            <button
              type="button"
              onClick={openScriptPanel}
              title="打开关联的脚本生成器：AI 拆解分镜、资产清单、按资产铺画布、切换衔接模式"
              className="flex items-center gap-1 rounded-md border border-white/[0.1] px-2 py-0.5 text-[10.5px] text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <ScrollText className="h-3 w-3" /> 脚本面板
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          {(
            [
              { fmt: 'xlsx' as const, label: 'Excel', icon: FileSpreadsheet, cls: 'border-emerald-400/30 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/22' },
              { fmt: 'docx' as const, label: 'Word', icon: FileText, cls: 'border-sky-400/30 bg-sky-500/12 text-sky-200 hover:bg-sky-500/22' },
              { fmt: 'pdf' as const, label: 'PDF', icon: Download, cls: 'border-rose-400/30 bg-rose-500/12 text-rose-200 hover:bg-rose-500/22' },
            ]
          ).map((it) => (
            <button
              key={it.fmt}
              type="button"
              disabled={exportingFmt !== null}
              onClick={() => handleExport(it.fmt)}
              title={`导出 ${it.fmt.toUpperCase()} 分镜文档`}
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors disabled:opacity-50 ${it.cls}`}
            >
              {exportingFmt === it.fmt ? <Loader2 className="h-3 w-3 animate-spin" /> : <it.icon className="h-3 w-3" />}
              {it.label}
            </button>
          ))}
        </div>
      </div>

      {/* 剧本摘要 */}
      {story.trim() && (
        <div
          onMouseDown={selectSelf}
          className="shrink-0 border-b border-white/[0.05] bg-black/15 px-3.5 py-1.5 text-[10.5px] leading-relaxed text-zinc-400 line-clamp-2 select-text"
          title={story}
        >
          {story}
        </div>
      )}

      {/* 分镜内容 */}
      <div
        onMouseDown={selectSelf}
        onWheel={(e) => e.stopPropagation()}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 select-text"
      >
        {shots.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[11.5px] text-zinc-500">
            <Film className="h-8 w-8 text-zinc-700" />
            <div>分镜表还是空的</div>
            <div className="max-w-[360px] text-[10.5px] leading-relaxed text-zinc-600">
              可以直接在画布节点上新增镜头逐条填写；也可以点击上方「脚本面板」用「AI 拆解分镜」后点「同步分镜表到画布」一键带入
            </div>
            <button
              type="button"
              onClick={addShot}
              className="mt-1 flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] text-sky-200 hover:bg-sky-500/30"
            >
              <Plus className="h-3.5 w-3.5" /> 新增第一个镜头
            </button>
          </div>
        ) : layout === 'screenplay' ? (
          <div className="space-y-2">
            {shots.map((shot, idx) => (
              <div
                key={shot.id || idx}
                className="group rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 transition-colors focus-within:border-sky-400/30"
              >
                {/* 第一行：镜号 / 场次段落 / 景别 / 运镜 / 时长 / 删除 */}
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 text-[12px] font-semibold tracking-wide text-sky-400">
                    镜 {String(shot.shotNumber ?? idx + 1).padStart(2, '0')}
                  </span>
                  {shot.groupId && (
                    <span
                      title={`视频镜组 ${shot.groupId}${shot.groupTitle ? ` · ${shot.groupTitle}` : ''}（组内镜头累计 ≤15 秒）`}
                      className="shrink-0 rounded bg-violet-500/15 px-1 py-0.5 text-[9px] text-violet-300"
                    >
                      {shot.groupId}
                    </span>
                  )}
                  <input
                    value={shot.arc || ''}
                    onChange={(e) => updateShot(idx, { arc: e.target.value })}
                    placeholder="场次 / 段落"
                    title="场次 / 段落"
                    className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-[11.5px] font-medium text-zinc-200 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                  <input
                    value={shot.scale || ''}
                    onChange={(e) => updateShot(idx, { scale: e.target.value })}
                    placeholder="景别"
                    title="景别"
                    className="w-20 shrink-0 rounded-md bg-transparent px-1 py-0.5 text-[10.5px] text-zinc-300 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                  <input
                    value={shot.camera || ''}
                    onChange={(e) => updateShot(idx, { camera: e.target.value })}
                    placeholder="运镜"
                    title="运镜"
                    className="w-32 shrink-0 rounded-md bg-transparent px-1 py-0.5 text-[10.5px] text-zinc-400 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                  <select
                    value={Number(shot.duration) || 5}
                    onChange={(e) => updateShot(idx, { duration: Number(e.target.value) })}
                    title="镜头时长"
                    className="shrink-0 rounded-md bg-white/[0.06] px-1 py-0.5 text-[10.5px] text-zinc-200 outline-none"
                  >
                    {Array.from(new Set([5, 8, 10, 15, Number(shot.duration) || 5]))
                      .sort((a, b) => a - b)
                      .map((d) => (
                        <option key={d} value={d} className="bg-[#1e1e1f]">
                          {d}s
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => removeShot(idx)}
                    title="删除这一镜"
                    className="shrink-0 rounded p-0.5 text-zinc-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-rose-400 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>

                {/* 画面（编辑 visual；为空时以 h3Prompt 摘要作提示） */}
                <div className="mt-1.5 flex gap-1.5">
                  <span className="w-8 shrink-0 text-right text-[10px] leading-[1.9] text-zinc-500">画面</span>
                  <AutoTextarea
                    value={shot.visual || ''}
                    onChange={(v) => updateShot(idx, { visual: v })}
                    placeholder={shot.h3Prompt ? `提示词：${shot.h3Prompt}` : '描述这一镜的画面…'}
                    className="flex-1 rounded-md bg-white/[0.03] px-1.5 py-0.5 text-[11px] leading-relaxed text-zinc-200 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                </div>

                {/* 逐字台词 / 声场 */}
                <div className="mt-1 flex gap-1.5">
                  <span className="w-8 shrink-0 text-right text-[10px] leading-[1.9px] text-zinc-500" style={{ lineHeight: '1.9' }}>
                    台词
                  </span>
                  <AutoTextarea
                    value={shot.dialogue && shot.dialogue !== '无' ? shot.dialogue : ''}
                    onChange={(v) => updateShot(idx, { dialogue: v || '无' })}
                    placeholder="逐字台词：角色：台词（每句一行），无台词留空；用于配音与字幕"
                    className="flex-1 rounded-md bg-white/[0.03] px-1.5 py-0.5 text-[11px] leading-relaxed text-zinc-200 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                </div>
                <div className="mt-1 flex gap-1.5">
                  <span className="w-8 shrink-0 text-right text-[10px] leading-[1.9] text-zinc-500">声场</span>
                  <AutoTextarea
                    value={shot.dialogueAudio || ''}
                    onChange={(v) => updateShot(idx, { dialogueAudio: v })}
                    placeholder="环境音 / 拟音 / 音效…"
                    className="flex-1 rounded-md bg-white/[0.03] px-1.5 py-0.5 text-[11px] leading-relaxed text-zinc-300 outline-none placeholder-zinc-600 hover:bg-white/[0.05] focus:bg-white/[0.07] focus:ring-1 focus:ring-sky-400/30"
                  />
                </div>

                {/* 光影 / 音效 / 站位（短剧分镜规范字段） */}
                {(shot.lighting || shot.sfx || shot.space) && (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-9 text-[9.5px] text-zinc-500">
                    {shot.lighting && (
                      <span title="光影时辰（光线方向+色温+时段+叙事功能）">
                        光影 <span className="text-zinc-400">{shot.lighting}</span>
                      </span>
                    )}
                    {shot.sfx && (
                      <span title="环境 / 动作 / 空间音效">
                        音效 <span className="text-zinc-400">{shot.sfx}</span>
                      </span>
                    )}
                    {shot.space && (
                      <span title="角色站位 / 面向 / 距离">
                        站位 <span className="text-zinc-400">{shot.space}</span>
                      </span>
                    )}
                  </div>
                )}

                {/* 元信息：角色 / 模式 / 场景 / 道具 */}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-500">
                  <label className="flex items-center gap-1">
                    <Users className="h-3 w-3 shrink-0 text-sky-400/70" />
                    <select
                      value={shot.character || ''}
                      onChange={(e) => updateShot(idx, { character: e.target.value })}
                      title="绑定角色（生成镜头时作为参考图）"
                      className="rounded bg-transparent px-0.5 py-0.5 text-[10px] text-zinc-300 outline-none hover:bg-white/[0.06] focus:bg-white/[0.08]"
                    >
                      <option value="" className="bg-[#1e1e1f]">
                        未指定角色
                      </option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.name} className="bg-[#1e1e1f]">
                          {c.name}
                        </option>
                      ))}
                      {shot.character && !characters.some((c) => c.name === shot.character) && (
                        <option value={shot.character} className="bg-[#1e1e1f]">
                          {shot.character}
                        </option>
                      )}
                    </select>
                  </label>
                  <label className="flex items-center gap-1">
                    模式
                    <select
                      value={shot.recommendedMode || 'ref2va'}
                      onChange={(e) => updateShot(idx, { recommendedMode: e.target.value as VideoGenMode })}
                      title="推荐生成模式"
                      className="rounded bg-sky-500/15 px-1 py-0.5 text-[10px] text-sky-300 outline-none"
                    >
                      <option value="ref2va" className="bg-[#1e1e1f]">
                        Ref2VA 多图一致
                      </option>
                      <option value="flf2v" className="bg-[#1e1e1f]">
                        FLF2V 首尾帧续接
                      </option>
                      <option value="i2v" className="bg-[#1e1e1f]">
                        I2V 首帧驱动
                      </option>
                      <option value="t2v" className="bg-[#1e1e1f]">
                        T2V 文生视频
                      </option>
                    </select>
                  </label>
                  {shot.scene && (
                    <span>
                      场景 <span className="text-zinc-300">{shot.scene}</span>
                    </span>
                  )}
                  {(shot.props || []).length > 0 && (
                    <span>
                      道具 <span className="text-zinc-300">{shot.props!.join('、')}</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className="mb-1.5 text-[10px] text-zinc-600">速览视图 · 切到「剧本」可逐镜编辑画面 / 台词 / 景别 / 时长</div>
            <table className="w-full table-fixed border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-[#1B1B1D] text-[10px] text-zinc-400">
                <tr className="border-b border-white/[0.08]">
                  <th className="w-10 px-2 py-2">#</th>
                  <th className="w-[110px] px-2 py-2">景别 / 运镜</th>
                  <th className="px-2 py-2">画面与提示词</th>
                  <th className="w-[160px] px-2 py-2">对白 / 音效</th>
                  <th className="w-12 px-2 py-2">时长</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {shots.map((shot, idx) => (
                  <tr key={shot.id || idx} className="align-top hover:bg-white/[0.02]">
                    <td className="px-2 py-2 font-semibold text-sky-400">#{shot.shotNumber ?? idx + 1}</td>
                    <td className="px-2 py-2">
                      <div className="text-zinc-200">{shot.scale || '—'}</div>
                      <div className="text-[10px] text-zinc-500">{shot.camera || ''}</div>
                      {shot.character && <div className="mt-0.5 text-[10px] text-zinc-400">{shot.character}</div>}
                    </td>
                    <td className="px-2 py-2 whitespace-pre-wrap break-words text-zinc-200">
                      {shot.visual || shot.h3Prompt || '—'}
                    </td>
                    <td className="px-2 py-2 whitespace-pre-wrap break-words text-zinc-300">{shot.dialogueAudio || '—'}</td>
                    <td className="px-2 py-2 text-zinc-300">{shot.duration || 5}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};
