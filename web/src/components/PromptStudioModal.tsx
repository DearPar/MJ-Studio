import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  FolderUp,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type { CanvasNode } from '../types/canvas';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

interface Props {
  node: CanvasNode;
  onClose: () => void;
  onApply: (prompt: string) => void;
}

const STYLE_PRESETS = [
  '电影实拍',
  '赛博霓虹',
  '东方水墨',
  '高精动画',
  '纪实手持',
  '硬核科幻',
  '日系清新',
  '暗黑奇幻',
];

const NO_TEMPLATE = 'none';

/**
 * AI 提示词工坊：把 /api/prompt/generate 接到画布。
 * 左栏选模板（skills/ 目录里的 .md 提示词体系），右栏填题材 → 生成 → 一键写入节点。
 */
export const PromptStudioModal: React.FC<Props> = ({ node, onClose, onApply }) => {
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const pushToast = useStudioStore((s) => s.pushToast);

  const defaultSkill = useMemo(() => {
    return (
      promptSkills.find((s) => s.filename.includes('漫剧提示词体系')) ||
      promptSkills.find((s) => /漫剧|分镜|提示词/.test(`${s.name} ${s.description}`)) ||
      promptSkills[0] ||
      null
    );
  }, [promptSkills]);

  const [skillId, setSkillId] = useState<string>(defaultSkill?.id || NO_TEMPLATE);
  const [shotType, setShotType] = useState<'video' | 'image'>(node.kind === 'image' ? 'image' : 'video');
  const [topic, setTopic] = useState('');
  const [style, setStyle] = useState(STYLE_PRESETS[0]);
  const [extra, setExtra] = useState('');
  const [result, setResult] = useState('');
  const [provider, setProvider] = useState('');
  const [usedSkill, setUsedSkill] = useState('');
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const folderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!promptSkills.length) refreshPromptSkills();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!skillId || (skillId !== NO_TEMPLATE && !promptSkills.some((s) => s.id === skillId))) {
      setSkillId(defaultSkill?.id || NO_TEMPLATE);
    }
  }, [defaultSkill, promptSkills, skillId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const activeSkill = promptSkills.find((s) => s.id === skillId) || null;
  const llmReady = Boolean(llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.model);

  const handleGenerate = async () => {
    if (!topic.trim()) {
      pushToast('先填一句题材/内容，比如：雨夜霓虹下，信使穿过旧城区', 'info');
      return;
    }
    setGenerating(true);
    try {
      const res = await api.generatePrompt({
        topic: topic.trim(),
        style,
        shotType,
        extra: extra.trim(),
        skillId,
      });
      setResult(res.prompt);
      setProvider(res.provider || '');
      setUsedSkill(res.usedSkill || '');
      pushToast(`提示词已生成（${res.provider || 'LLM'}）`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleImportFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;

    const allowed = picked.filter((f) => /\.(md|markdown|txt|json|docx)$/i.test(f.name));
    if (!allowed.length) {
      pushToast('该文件夹里没有 .md / .txt / .json / .docx；.doc / .xlsx 请先另存为 .docx 或 Markdown', 'info');
      return;
    }
    try {
      const res = await api.importPromptSkills(allowed.slice(0, 60));
      await refreshPromptSkills();
      if (res.imported[0]) setSkillId(res.imported[0].id);
      pushToast(
        `已导入 ${res.count} 个模板${res.skipped.length ? `，跳过 ${res.skipped.length} 个` : ''}`,
        res.count > 0 ? 'success' : 'info'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleCopy = async () => {
    if (!result.trim()) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      pushToast('浏览器拒绝了剪贴板权限，请手动选中复制', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-5 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[80vh] w-full max-w-[940px] flex-col overflow-hidden rounded-[22px] border border-white/[0.11] bg-[#161618] shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <span>AI 提示词工坊</span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  选模板 → 填题材 → 生成
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">
                以 skills/ 里的提示词体系为骨架，由本地配置的大模型产出可直接出片的提示词，写入「{node.title}」
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* 左：模板库 */}
          <div className="flex w-[264px] shrink-0 flex-col border-r border-white/[0.07] bg-[#131315]">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2.5">
              <span className="text-[12px] font-medium text-zinc-200">提示词模板 ({promptSkills.length})</span>
              <button
                type="button"
                onClick={async () => {
                  await refreshPromptSkills();
                  pushToast('已热重载 skills/ 目录', 'success');
                }}
                title="热重载 skills/ 目录"
                className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              <button
                type="button"
                onClick={() => setSkillId(NO_TEMPLATE)}
                className={`w-full rounded-xl border px-2.5 py-2 text-left transition-colors ${
                  skillId === NO_TEMPLATE
                    ? 'border-sky-400/55 bg-sky-500/12'
                    : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15] hover:bg-white/[0.05]'
                }`}
              >
                <div className="text-[12px] font-medium text-zinc-100">不使用模板</div>
                <div className="mt-0.5 text-[10.5px] text-zinc-400">只按通用影视级公式生成，不注入任何体系</div>
              </button>

              {promptSkills.map((sk) => (
                <button
                  key={sk.id}
                  type="button"
                  onClick={() => setSkillId(sk.id)}
                  className={`w-full rounded-xl border px-2.5 py-2 text-left transition-colors ${
                    skillId === sk.id
                      ? 'border-emerald-400/55 bg-emerald-500/12'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15] hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="truncate text-[12px] font-medium text-zinc-100">{sk.name}</div>
                  <div className="mt-0.5 truncate text-[10px] text-zinc-500">{sk.filename}</div>
                  <div className="mt-1 line-clamp-2 text-[10.5px] text-zinc-400">{sk.description}</div>
                </button>
              ))}

              {promptSkills.length === 0 && (
                <div className="rounded-xl border border-dashed border-white/[0.12] px-2.5 py-3 text-[11px] leading-relaxed text-zinc-500">
                  还没有提示词模板。到「Skill 技能节点」上传 .md，或把文件放进 skills/ 目录后点右上角刷新。
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.06] p-2.5">
              <input
                ref={folderRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleImportFolder}
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
              />
              <button
                type="button"
                onClick={() => folderRef.current?.click()}
                title="导入从网盘下载的提示词文件夹（.md / .txt / .json / .docx）"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-400/35 bg-sky-500/10 px-2 py-1.5 text-[11.5px] text-sky-200 hover:bg-sky-500/20"
              >
                <FolderUp className="h-3.5 w-3.5" />
                导入网盘提示词文件夹
              </button>
            </div>
          </div>

          {/* 右：生成区 */}
          <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            <div className="flex items-center gap-2 text-[11.5px] text-zinc-400">
              <span className="text-zinc-500">当前模板：</span>
              <span className="rounded bg-white/[0.06] px-2 py-0.5 text-zinc-200">
                {activeSkill ? activeSkill.name : '不使用模板'}
              </span>
              <span className="ml-auto flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${llmReady ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                {llmReady ? (
                  `${llmConfig?.providerName || 'LLM'} · ${llmConfig?.model}`
                ) : (
                  <button
                    type="button"
                    onClick={() => setHardwareModalOpen(true, 'llm')}
                    className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-amber-200 hover:bg-amber-500/25"
                  >
                    未配置大模型 · 点此去配置
                  </button>
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[11px] text-zinc-400">出片类型</div>
                <div className="grid grid-cols-2 gap-1">
                  {([['video', '视频镜头'], ['image', '静态图片']] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setShotType(key)}
                      className={`rounded-lg py-1.5 text-[11.5px] ${
                        shotType === key
                          ? 'border border-sky-400/50 bg-sky-500/25 text-sky-200'
                          : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.09]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {shotType !== (node.kind === 'image' ? 'image' : 'video') && (
                  <div className="mt-1 text-[10px] text-amber-300/90">与当前节点类型不一致，填入后需自行确认</div>
                )}
              </div>
              <div>
                <div className="mb-1 text-[11px] text-zinc-400">目标风格</div>
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.09] bg-black/40 px-2 py-1.5 text-[11.5px] text-zinc-100 outline-none focus:border-emerald-400/60"
                >
                  {STYLE_PRESETS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex min-h-0 flex-col">
              <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
                <span>题材 / 内容</span>
                <span className="text-zinc-600">越具体越好：主体 + 动作 + 场景</span>
              </div>
              <textarea
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="例：雨夜霓虹下的赛博都市，信使穿过旧城区，追兵从上方掠过，湿滑地面反光"
                className="h-[86px] resize-none rounded-xl border border-white/[0.09] bg-black/40 p-2.5 text-[12px] leading-relaxed text-zinc-100 outline-none focus:border-emerald-400/60 select-text"
              />
            </div>

            <div>
              <div className="mb-1 text-[11px] text-zinc-400">额外要求（可选）</div>
              <input
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                placeholder="例：35mm 手持、不要字幕、人物保持同一件风衣"
                className="w-full rounded-xl border border-white/[0.09] bg-black/40 px-2.5 py-1.5 text-[11.5px] text-zinc-100 outline-none focus:border-emerald-400/60 select-text"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={generating}
                onClick={handleGenerate}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-1.5 text-[12px] font-semibold text-emerald-950 hover:bg-emerald-300 disabled:opacity-50"
              >
                {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                {generating ? '正在生成…' : '生成提示词'}
              </button>
              <span className="text-[10.5px] text-zinc-500">
                生成结果会同时包含正向与负面提示词，用 | 分隔
              </span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
                <span>生成结果（可直接编辑）</span>
                <span className="text-zinc-600">
                  {result.length > 0 ? `${result.length} 字符` : '等待生成'}
                  {usedSkill ? ` · 模板 ${usedSkill}` : ''}
                  {provider ? ` · ${provider}` : ''}
                </span>
              </div>
              <textarea
                value={result}
                onChange={(e) => setResult(e.target.value)}
                placeholder="生成后这里会出现提示词；也可以直接手写/粘贴，再点右下角写入节点。"
                className="min-h-[96px] flex-1 resize-none rounded-xl border border-white/[0.09] bg-black/45 p-2.5 text-[11.5px] leading-relaxed text-zinc-100 outline-none focus:border-emerald-400/50 select-text"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-[10.5px] text-zinc-500">
                {llmReady ? '提示词只在本机 LLM 上生成，不会外发画布素材。' : '到「创作 Agent」配置 OpenAI / Anthropic 兼容接口后即可生成。'}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  disabled={!result.trim()}
                  className="flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-40"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? '已复制' : '复制'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!result.trim()) {
                      pushToast('先生成或手写一段提示词', 'info');
                      return;
                    }
                    onApply(result.trim());
                  }}
                  disabled={!result.trim()}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-1.5 text-[12px] font-semibold text-emerald-950 hover:bg-emerald-300 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  写入当前节点
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
