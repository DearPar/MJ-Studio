import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  ArrowUp,
  Plus,
  Sparkles,
  Loader2,
  Wand2,
  Settings2,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ScrollText,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { ModelPickerChip } from './ModelPickerChip';
import { LLMConfigPanel } from './LLMConfigPanel';
import { api } from '../services/api';
import type { ScriptShot } from '../types/canvas';

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: Array<{ type: string; label: string; payload: Record<string, unknown> }>;
}

const LLM_PRESETS = [
  { label: 'DeepSeek', providerName: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'MiniMax 云端', providerName: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-Text-01' },
  { label: 'OpenAI', providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: '硅基流动', providerName: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  // Anthropic 走 /v1/messages 协议，填 api.anthropic.com 即可自动识别
  { label: 'Anthropic Claude', providerName: 'Anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  { label: '智谱 GLM', providerName: 'Zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
];

const QUICK_ACTIONS = [
  '帮我写一个剧本：',
  '把这段剧情拆成分镜脚本：',
  '优化下面的提示词，让画面更电影感：',
  '在画布批量创建 6 个视频节点，主题：',
];

export const AgentDrawer: React.FC = () => {
  const agentOpen = useStudioStore((s) => s.agentOpen);
  const setAgentOpen = useStudioStore((s) => s.setAgentOpen);
  const nodes = useStudioStore((s) => s.nodes);
  const agentAttachedNodeIds = useStudioStore((s) => s.agentAttachedNodeIds);
  const agentAttachedAssets = useStudioStore((s) => s.agentAttachedAssets);
  const removeAttachedAsset = useStudioStore((s) => s.removeAttachedAsset);
  const clearAgentAttachments = useStudioStore((s) => s.clearAgentAttachments);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const skillsDir = useStudioStore((s) => s.skillsDir);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const addNode = useStudioStore((s) => s.addNode);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const pushToast = useStudioStore((s) => s.pushToast);

  const attachedNodes = nodes.filter((n) => agentAttachedNodeIds.includes(n.id));

  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'chat' | 'skills' | 'llm'>('chat');
  const [showQuick, setShowQuick] = useState(false);
  const [cfgEnabled, setCfgEnabled] = useState(false);
  const [cfgProvider, setCfgProvider] = useState('DeepSeek');
  const [cfgBaseUrl, setCfgBaseUrl] = useState('https://api.deepseek.com/v1');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgModel, setCfgModel] = useState('deepseek-chat');
  const [activeSkillIds, setActiveSkillIds] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const skillUploadRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!agentOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (drawerRef.current?.contains(target)) return;
      if (target?.closest('[data-agent-toggle]') || target?.closest('[data-keep-agent]')) return;
      setAgentOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (tab !== 'chat') setTab('chat');
      else setAgentOpen(false);
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [agentOpen, tab, setAgentOpen]);

  useEffect(() => {
    if (!llmConfig) return;
    setCfgEnabled(Boolean(llmConfig.enabled));
    setCfgProvider(llmConfig.providerName || 'DeepSeek');
    setCfgBaseUrl(llmConfig.baseUrl || 'https://api.deepseek.com/v1');
    setCfgApiKey(llmConfig.apiKey || '');
    setCfgModel(llmConfig.model || 'deepseek-chat');
    setActiveSkillIds(Array.isArray(llmConfig.activeAgentSkillIds) ? llmConfig.activeAgentSkillIds : []);
  }, [llmConfig]);

  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '我是你的本地 MiniMax H3 创作Agent。告诉我你的剧情创意，我能帮你写剧本、按当前显卡显存预算拆分多镜头并一键铺画布；点击右上角「API / Skill」可接入自定义满血大模型 API 与外部 .md 技能包。',
    },
  ]);

  if (!agentOpen) return null;

  const handleSaveSettings = async () => {
    try {
      await saveLlmConfig({
        enabled: cfgEnabled,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        apiKey: cfgApiKey.trim(),
        model: cfgModel.trim(),
        activeAgentSkillIds: activeSkillIds,
      });
      pushToast('已保存大模型 API 与外部 Skill 配置（立即生效）', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleTestLlm = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection({
        enabled: cfgEnabled,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        apiKey: cfgApiKey.trim(),
        model: cfgModel.trim(),
      });
      if (res.ok) {
        setTestResult({ ok: true, msg: `${res.provider} 连接成功 (${res.latencyMs}ms)` });
      } else {
        setTestResult({ ok: false, msg: res.error || '连接失败' });
      }
    } catch (err) {
      setTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const toggleAgentSkill = async (id: string) => {
    const next = activeSkillIds.includes(id) ? activeSkillIds.filter((x) => x !== id) : [...activeSkillIds, id];
    setActiveSkillIds(next);
    await saveLlmConfig({ activeAgentSkillIds: next }).catch(() => {});
  };

  const send = async (presetText?: string) => {
    const raw = (presetText ?? input).trim();
    if (!raw || busy) return;
    const parts: string[] = [];
    if (attachedNodes.length) {
      parts.push(`[引用画布节点: ${attachedNodes.map((n) => `@${n.title}`).join(', ')}]`);
    }
    if (agentAttachedAssets.length) {
      parts.push(`[引用资产库素材: ${agentAttachedAssets.map((a) => `@${a.name}(${a.type})`).join(', ')}]`);
    }
    const contextPrefix = parts.length ? `${parts.join('\n')}\n` : '';
    const text = `${contextPrefix}${raw}`;
    setInput('');
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: 'user', text }]);
    setBusy(true);
    try {
      const res = await api.agentChat(text, {
        nodeCount: nodes.length,
        attachedNodes: attachedNodes.map((n) => ({ id: n.id, title: n.title, kind: n.kind, prompt: n.prompt })),
        attachedAssets: agentAttachedAssets.map((a) => ({ id: a.id, name: a.name, type: a.type, url: a.url, duration: a.duration })),
      });
      setMessages((m) => [
        ...m,
        { id: `a-${Date.now()}`, role: 'assistant', text: res.reply, actions: res.actions },
      ]);
      if (attachedNodes.length || agentAttachedAssets.length) clearAgentAttachments();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const executeAction = (act: { type: string; payload: Record<string, unknown> }) => {
    if (act.type === 'spawn_pipeline') {
      const bd = act.payload.breakdown as { shots: ScriptShot[] };
      spawnStoryboardPipeline(String(act.payload.story || ''), bd?.shots || []);
    } else if (act.type === 'spawn_node') {
      const kind = (act.payload.nodeType as 'video' | 'image' | 'audio') || 'video';
      addNode(kind, 220 + nodes.length * 40, 160 + nodes.length * 30, {
        prompt: String(act.payload.prompt || ''),
      });
      pushToast('创作Agent 已在画布创建节点', 'success');
    }
  };

  return (
    <div
      ref={drawerRef}
      className="fixed right-0 top-12 bottom-0 z-[52] flex w-[420px] flex-col overflow-hidden rounded-l-[20px] libtv-glass shadow-[0_0_60px_rgba(0,0,0,0.45)]"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <input
        ref={skillUploadRef}
        type="file"
        accept=".md,.txt,.json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const { skill } = await api.uploadPromptSkill(f);
            await refreshPromptSkills();
            const next = [...new Set([...activeSkillIds, skill.id])];
            setActiveSkillIds(next);
            await saveLlmConfig({ activeAgentSkillIds: next });
            pushToast(`已上传并启用外部 Skill「${skill.name}」`, 'success');
          } catch (err) {
            pushToast((err as Error).message, 'error');
          }
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="agent-orb h-5 w-5" />
          <div>
            <div className="flex items-center gap-1.5 text-[13.5px] font-medium text-white">
              <span>创作Agent</span>
              {cfgEnabled && cfgApiKey && (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                  {cfgModel.slice(0, 14)}
                </span>
              )}
            </div>
            <div className="text-[10.5px] text-zinc-500">
              {activeSkillIds.length > 0 ? `已挂载 ${activeSkillIds.length} 个外部 Skill` : '剧本拆解 · 提示词精修 · 画布搭流'}
            </div>
          </div>
        </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setAgentOpen(false)}
              title="关闭创作Agent"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
                  </div>
      </div>

      {/* 三分页标签栏 */}
      <div className="flex items-center gap-1.5 border-b border-white/[0.07] px-3 py-2">
        {([['chat', '创作对话'], ['skills', '技能 Skill'], ['llm', '大模型']] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-[11.5px] transition-colors ${
              tab === key
                ? 'border border-sky-400/40 bg-sky-500/20 text-sky-200'
                : 'border border-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'llm' ? (
        <div className="flex-1 overflow-y-auto p-4 text-[12px]">
          <LLMConfigPanel />
        </div>
      ) : tab === 'skills' ? (
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-[12px]">
          {/* Hot-Reload External skills/ folder */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-white">
                <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
                外部 skills/ 文件夹热加载 ({promptSkills.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    await refreshPromptSkills();
                    pushToast('已热重载 skills/ 文件夹', 'success');
                  }}
                  title="刷新热加载"
                  className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => skillUploadRef.current?.click()}
                  className="flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/30"
                >
                  <Upload className="h-3 w-3" /> 上传 .md
                </button>
              </div>
            </div>
            {skillsDir && (
              <div className="text-[10px] text-zinc-500 break-all select-text">
                把 `.md` / `SKILL.md` / `.json` 直接放进：{skillsDir}
              </div>
            )}
            <div className="space-y-1.5">
              {promptSkills.map((sk) => {
                const checked = activeSkillIds.includes(sk.id);
                return (
                  <label
                    key={sk.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2 transition-colors ${
                      checked ? 'border-emerald-400/40 bg-emerald-500/10' : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAgentSkill(sk.id)}
                      className="mt-0.5 accent-emerald-400"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11.5px] font-medium text-zinc-100">{sk.name}</div>
                      <div className="line-clamp-1 text-[10px] text-zinc-400">{sk.description}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Quick Prompts */}
          <div className="flex flex-wrap gap-1.5 border-b border-white/[0.05] px-3.5 py-2.5">
            {[
              '帮我写一个1分钟赛博雨夜长视频剧本并搭流水线',
              '东方水墨仙侠预告片分镜',
              '生成角色定妆照提示词',
            ].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => send(q)}
                className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-sky-400/40 hover:text-white"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[12.5px]">
            {messages.map((m) => (
              <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 leading-relaxed select-text ${
                    m.role === 'user'
                      ? 'border border-sky-400/25 bg-sky-500/20 text-sky-100'
                      : 'border border-white/[0.06] bg-white/[0.05] text-zinc-200'
                  }`}
                >
                  {m.text}
                </div>
                {m.actions && m.actions.length > 0 && (
                  <div className="mt-2 flex w-[90%] flex-col gap-1.5">
                    {m.actions.map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => executeAction(act)}
                        className="flex items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-gradient-to-r from-sky-500/25 to-blue-500/25 px-3 py-2 text-[12px] font-medium text-sky-200 transition-all hover:from-sky-500/35 hover:to-blue-500/35 hover:text-white"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-[12px] text-zinc-400">
                <Sparkles className="h-3.5 w-3.5 animate-pulse text-sky-400" />
                正在规划分镜与画布拓扑…
              </div>
            )}
          </div>

          {/* Attached Context Nodes & Library Assets from "添加到Chat" */}
          {(attachedNodes.length > 0 || agentAttachedAssets.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] bg-sky-500/[0.06] px-3 py-2">
              <span className="text-[10.5px] text-sky-300">已引用上下文：</span>
              {attachedNodes.map((n) => (
                <span key={n.id} className="rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10.5px] text-sky-200">
                  @{n.title}
                </span>
              ))}
              {agentAttachedAssets.map((a) => (
                <span
                  key={a.id}
                  className="flex items-center gap-1.5 rounded-lg border border-sky-400/35 bg-black/40 py-0.5 pl-1 pr-1.5 text-[10.5px] text-sky-100"
                >
                  {a.type === 'image' ? (
                    <img src={a.url} alt="" className="h-4 w-4 rounded object-cover" />
                  ) : a.type === 'video' ? (
                    <video src={a.url} muted className="h-4 w-4 rounded object-cover" />
                  ) : (
                    <span className="flex h-4 w-4 items-center justify-center rounded bg-sky-500/25 text-[9px]">♪</span>
                  )}
                  <span className="max-w-[110px] truncate">{a.name}</span>
                  <button type="button" onClick={() => removeAttachedAsset(a.id)} className="text-zinc-400 hover:text-white">
                    ×
                  </button>
                </span>
              ))}
              <button type="button" onClick={clearAgentAttachments} className="ml-auto text-[10.5px] text-zinc-400 hover:text-white">
                清除
              </button>
            </div>
          )}

          {/* Input（对齐参考图：左侧快捷功能/技能，右侧模型选择器 + 发送） */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="flex items-center gap-2 border-t border-white/[0.07] bg-black/25 px-3 py-2.5"
          >
            <div className="relative shrink-0">
              <button
                type="button"
                title="快捷功能"
                onClick={() => setShowQuick((v) => !v)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
              >
                <Plus className="h-4 w-4" />
              </button>
              {showQuick && (
                <div className="absolute bottom-[calc(100%+6px)] left-0 z-[70] w-[210px] rounded-[14px] libtv-glass p-1.5">
                  <div className="px-2 py-1 text-[10.5px] text-zinc-500">快捷功能</div>
                  {QUICK_ACTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setInput(q);
                        setShowQuick(false);
                      }}
                      className="w-full rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              title="调用技能"
              onClick={() => setTab('skills')}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入 / 使用快捷功能或调用技能"
              className="w-full bg-transparent text-[12.5px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
            />
            <ModelPickerChip />
            <button
              type="submit"
              disabled={!input.trim() || busy}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 disabled:bg-white/10 disabled:text-zinc-500"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5 stroke-[2.2]" />}
            </button>
          </form>
        </>
      )}
    </div>
  );
};
