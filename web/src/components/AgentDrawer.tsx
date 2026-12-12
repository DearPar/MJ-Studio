import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  Search,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { useAgentRoles } from '../hooks/useAgentRoles';
import { planRoleSkills, rememberAuto } from '../utils/agentSkillSync';
import { ModelPickerChip } from './ModelPickerChip';
import { PipelinePreviewModal } from './PipelinePreviewModal';
import { api } from '../services/api';
import { groupSkills } from '../utils/skillGroups';
import type { ScriptShot } from '../types/canvas';

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: Array<{ type: string; label: string; payload: Record<string, unknown>; done?: boolean }>;
  /** 本回复由谁生成：LLM 编排 / 规则引擎 */
  meta?: string;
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
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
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
  const updateNode = useStudioStore((s) => s.updateNode);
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
  const { roles: agentRoles, role, agentId, setAgentId } = useAgentRoles();
  const [pipelinePreview, setPipelinePreview] = useState<{ story: string; shots: ScriptShot[]; title?: string } | null>(null);
  const [regeneratingPreview, setRegeneratingPreview] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [collapsedCats, setCollapsedCats] = useState<string[]>([]);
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

  // 技能分组（按 category 归类，空分组自动隐藏）—— 必须在提前 return 之前调用，避免 hooks 数量变化
  const skillGroups = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    const filtered = q
      ? promptSkills.filter((sk) =>
          [sk.name, sk.description, sk.filename].join(' ').toLowerCase().includes(q)
        )
      : promptSkills;
    return groupSkills(filtered);
  }, [promptSkills, skillQuery]);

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


  const categorySkillIds = (items: { id: string }[]) => items.map((i) => i.id);

  const toggleCategorySkills = async (items: { id: string }[]) => {
    const ids = categorySkillIds(items);
    const allOn = ids.every((id) => activeSkillIds.includes(id));
    const next = allOn
      ? activeSkillIds.filter((id) => !ids.includes(id))
      : [...new Set([...activeSkillIds, ...ids])];
    setActiveSkillIds(next);
    await saveLlmConfig({ activeAgentSkillIds: next }).catch(() => {});
  };

  // 切换角色：若用户没自定义过技能挂载，自动套用该角色的推荐技能
  const switchRole = async (nextId: string) => {
    const prevId = agentId;
    const nextRole = agentRoles.find((r) => r.id === nextId);
    if (!nextRole || nextId === prevId) return;
    const availableIds = promptSkills.map((s) => s.id);
    // 以 store 里的最新配置为准，避免抽屉本地 state 落后于外部改动
    const liveIds = (useStudioStore.getState().llmConfig?.activeAgentSkillIds || activeSkillIds) as string[];
    const plan = planRoleSkills(nextRole.id, nextRole.recommendedSkills || [], liveIds, availableIds, prevId);
    setAgentId(nextId);
    if (plan.apply) {
      setActiveSkillIds(plan.ids);
      rememberAuto(nextId, plan.ids);
      await saveLlmConfig({ activeAgentSkillIds: plan.ids }).catch(() => {});
      pushToast(`已切换为「${nextRole.name}」，并套用 ${plan.ids.length} 个推荐技能`, 'success');
    } else if ((nextRole.recommendedSkills || []).length > 0) {
      pushToast(`已切换为「${nextRole.name}」，保留你的自定义技能挂载（设置页可一键套用推荐）`, 'info');
    } else {
      pushToast(`已切换为「${nextRole.name}」`, 'info');
    }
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
      const res = await api.agentChat(
        text,
        {
          nodeCount: nodes.length,
          selectedNodeIds: useStudioStore.getState().selectedNodeIds || [],
          nodes: nodes.slice(0, 16).map((n) => ({
            id: n.id,
            title: n.title,
            kind: n.kind,
            promptSnippet: String(n.prompt || '').slice(0, 120),
          })),
          attachedNodes: attachedNodes.map((n) => ({ id: n.id, title: n.title, kind: n.kind, prompt: n.prompt })),
          attachedAssets: agentAttachedAssets.map((a) => ({ id: a.id, name: a.name, type: a.type, url: a.url, duration: a.duration })),
        },
        agentId,
        messages
          .filter((m) => m.id !== 'welcome')
          .slice(-6)
          .map((m) => ({ role: m.role, text: m.text }))
      );
      const msgId = `a-${Date.now()}`;
      setMessages((m) => [
        ...m,
        {
          id: msgId,
          role: 'assistant',
          text: res.reply,
          actions: res.actions,
          meta: res.mode === 'orchestrated' ? `LLM 编排 · ${res.provider || '大模型'}` : '规则引擎 · 本地离线',
        },
      ]);
      // 剧本/文案类动作：用户已经开口要了，直接落到画布，不必再点一次按钮
      (res.actions || []).forEach((act, idx) => {
        if (act.type !== 'spawn_text') return;
        executeAction(act);
        setMessages((list) =>
          list.map((msg) =>
            msg.id !== msgId
              ? msg
              : { ...msg, actions: (msg.actions || []).map((a, i) => (i === idx ? { ...a, done: true } : a)) }
          )
        );
      });
      if (attachedNodes.length || agentAttachedAssets.length) clearAgentAttachments();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const executeAction = (act: { type: string; payload: Record<string, unknown> }) => {
    if (act.type === 'spawn_pipeline') {
      const bd = act.payload.breakdown as { shots: ScriptShot[]; title?: string };
      const shots = bd?.shots || [];
      if (!shots.length) {
        pushToast('分镜为空，未创建流水线', 'error');
        return;
      }
      // 先给分镜预览，确认后才真正铺画布
      setPipelinePreview({ story: String(act.payload.story || ''), shots, title: bd?.title });
    } else if (act.type === 'spawn_text') {
      // 剧本 / 文案：落到画布上以文字为主的文本节点，并推到视野中央（否则会建在视口外看不见）
      const content = String(act.payload.content ?? act.payload.text ?? '');
      if (!content.trim()) {
        pushToast('剧本文本为空，未创建节点', 'error');
        return;
      }
      const title = String(act.payload.title || '剧本').slice(0, 40);
      const st = useStudioStore.getState();
      const { panX, panY, zoom } = st;
      const w = 560;
      const h = 560;
      // 抽屉占右侧 420px，视觉中心要往左让位
      const screenCx = Math.max(260, (window.innerWidth - 420) / 2);
      const screenCy = Math.max(240, window.innerHeight / 2);
      const worldX = (screenCx - panX) / zoom - w / 2;
      const worldY = (screenCy - panY) / zoom - h / 2;
      const created = addNode('text', worldX, worldY, {
        text: content,
        title,
        width: w,
        height: h,
      });
      // 直接把视口对准新节点（保持当前缩放，太小则抬到 0.55 保证能读）
      const z = Math.min(1.05, Math.max(0.55, zoom));
      st.setViewport(screenCx - (created.x + w / 2) * z, screenCy - (created.y + h / 2) * z, z);
      st.selectNodes([created.id]);
      pushToast(`已生成「${title}」文本节点（${content.length} 字）`, 'success');
    } else if (act.type === 'spawn_node') {
      const kind = (act.payload.nodeType as 'video' | 'image' | 'audio') || 'video';
      addNode(kind, 220 + nodes.length * 40, 160 + nodes.length * 30, {
        prompt: String(act.payload.prompt || ''),
      });
      pushToast('创作Agent 已在画布创建节点', 'success');
    } else if (act.type === 'update_nodes') {
      const items = Array.isArray(act.payload.items)
        ? (act.payload.items as Array<{ nodeId: string; prompt: string }>)
        : [];
      let changed = 0;
      const missing: string[] = [];
      for (const item of items) {
        const target = nodes.find((n) => n.id === item.nodeId);
        if (!target) {
          missing.push(item.nodeId);
          continue;
        }
        updateNode(item.nodeId, { prompt: String(item.prompt || '') });
        changed += 1;
      }
      if (changed) pushToast(`已批量改写 ${changed} 个节点的提示词`, 'success');
      if (missing.length) pushToast(`${missing.length} 个节点已不在画布上，已跳过`, 'info');
    } else if (act.type === 'update_node') {
      const nodeId = String(act.payload.nodeId || '');
      const target = nodes.find((n) => n.id === nodeId);
      if (!target) {
        pushToast('该节点已不在画布上，动作未执行', 'error');
        return;
      }
      updateNode(nodeId, { prompt: String(act.payload.prompt || '') });
      pushToast(`已改写「${target.title}」的提示词`, 'success');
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
      <div data-i18n="true" className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="agent-orb h-5 w-5" />
          <div>
            <div className="flex items-center gap-1.5 text-[13.5px] font-medium text-white">
              <span>创作Agent</span>
              <span
                className="rounded px-1.5 py-0.5 text-[9.5px]"
                style={{ background: `${role?.dot || '#38bdf8'}22`, color: role?.dot || '#38bdf8' }}
              >
                {role?.name || '总导演'}
              </span>
              {cfgEnabled && cfgApiKey && (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                  {cfgModel.slice(0, 14)}
                </span>
              )}
            </div>
            <div className="text-[10.5px] text-zinc-500">
              {role?.tagline || '剧本拆解 · 提示词精修 · 画布搭流'}
              {activeSkillIds.length > 0 ? ` · 已挂载 ${activeSkillIds.length} 个 Skill` : ''}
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

      {/* Agent 角色切换（对齐 LibTV 的多 Agent） */}
      <div data-i18n="true" className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.05] px-2.5 py-1.5">
        <span className="shrink-0 pr-0.5 text-[10px] text-zinc-500">角色</span>
        {agentRoles.map((r) => {
          const on = r.id === agentId;
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => switchRole(r.id)}
              title={`${r.name} · ${r.tagline}`}
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                on ? 'border-sky-400/50 bg-sky-500/15 text-sky-200' : 'border-white/[0.07] bg-white/[0.02] text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: r.dot }} />
              {r.short}
            </button>
          );
        })}
      </div>

      {/* 三分页标签栏 */}
      <div data-i18n="true" className="flex items-center gap-1.5 border-b border-white/[0.07] px-3 py-2">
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
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[12px]">
          {/* 统一到设置页的「模型」分区，这里只保留状态摘要与跳转 */}
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-white">
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                当前文本大模型
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[9.5px] ${
                  llmConfig?.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'
                }`}
              >
                {llmConfig?.enabled ? '已启用' : '未启用（离线规则）'}
              </span>
            </div>
            <div className="mt-2 space-y-1 text-[11px]">
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-zinc-500">服务商</span>
                <span className="min-w-0 truncate text-right text-zinc-200">{llmConfig?.providerName || '未配置'}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-zinc-500">模型</span>
                <span className="min-w-0 truncate text-right font-mono text-zinc-200">{llmConfig?.model || '—'}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="shrink-0 text-zinc-500">接口</span>
                <span className="min-w-0 truncate text-right font-mono text-[10px] text-zinc-400">{llmConfig?.baseUrl || '—'}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHardwareModalOpen(true, 'llm')}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400"
            >
              <Settings2 className="h-3.5 w-3.5" /> 在设置中切换供应商 / 模式 / 模型
            </button>
          </div>

          <div className="rounded-2xl border border-white/[0.06] bg-black/20 p-3 text-[10.5px] leading-relaxed text-zinc-400">
            设置页「模型」分区支持：供应商 → 模式（文本 / 视觉理解 / 生图 / 生视频）→ 模型 三级选择、
            从服务商 /models 刷新真实可用列表、按供应商分别记住 API Key、以及内置 llama.cpp 引擎启停。
            Key 只保存在本机，不会上传。
          </div>
        </div>
      ) : tab === 'skills' ? (
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[12px]">
          {/* Hot-Reload External skills/ folder */}
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-white">
                <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
                技能库 ({promptSkills.length})
                {activeSkillIds.length > 0 && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    已启用 {activeSkillIds.length}
                  </span>
                )}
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

            {/* 搜索 */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
              <input
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                placeholder="搜索技能名 / 用途"
                className="w-full rounded-lg border border-white/[0.09] bg-white/[0.04] py-1.5 pl-7 pr-14 text-[11px] text-white outline-none placeholder:text-zinc-500 focus:border-emerald-400/60 select-text"
              />
              {skillQuery && (
                <button
                  type="button"
                  onClick={() => setSkillQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-zinc-400 hover:text-white"
                >
                  清除
                </button>
              )}
            </div>

            {skillsDir && (
              <div className="text-[10px] text-zinc-500 break-all select-text">
                把 `.md` / `SKILL.md` / `.json` 直接放进：{skillsDir}
              </div>
            )}
          </div>

          {skillGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.1] px-3 py-6 text-center text-[11px] text-zinc-500">
              没有匹配「{skillQuery}」的技能
            </div>
          ) : (
            skillGroups.map(({ meta, items }) => {
              const collapsed = collapsedCats.includes(meta.id);
              const allOn = items.every((sk) => activeSkillIds.includes(sk.id));
              const onCount = items.filter((sk) => activeSkillIds.includes(sk.id)).length;
              return (
                <div
                  key={meta.id}
                  className={`overflow-hidden rounded-xl border ${meta.border} ${meta.bg}`}
                >
                  <div className="flex items-center gap-1.5 px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedCats((prev) =>
                          prev.includes(meta.id) ? prev.filter((x) => x !== meta.id) : [...prev, meta.id]
                        )
                      }
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3 w-3 shrink-0 text-zinc-500" />
                      ) : (
                        <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
                      )}
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
                      <span className={`shrink-0 text-[11.5px] font-medium ${meta.text}`}>{meta.label}</span>
                      <span className="shrink-0 rounded bg-white/[0.06] px-1 text-[9.5px] text-zinc-400">
                        {items.length}
                      </span>
                      <span className="truncate text-[10px] text-zinc-500">{meta.hint}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleCategorySkills(items)}
                      title={allOn ? '取消该组全部技能' : '启用该组全部技能'}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                    >
                      {allOn ? '清空' : onCount > 0 ? `全选(${onCount})` : '全选'}
                    </button>
                  </div>

                  {!collapsed && (
                    <div className="space-y-1.5 px-2 pb-2">
                      {items.map((sk) => {
                        const checked = activeSkillIds.includes(sk.id);
                        return (
                          <label
                            key={sk.id}
                            className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 transition-colors ${
                              checked
                                ? 'border-emerald-400/40 bg-emerald-500/10'
                                : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05]'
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
                  )}
                </div>
              );
            })
          )}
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
                {m.meta && (
                  <div className="mt-1 flex items-center gap-1 text-[9.5px] text-zinc-500">
                    <span className={`h-1 w-1 rounded-full ${m.meta.startsWith('LLM') ? 'bg-sky-400' : 'bg-zinc-500'}`} />
                    {m.meta}
                  </div>
                )}
                {m.actions && m.actions.length > 0 && (
                  <div className="mt-2 flex w-[90%] flex-col gap-1.5">
                    {m.actions.map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => executeAction(act)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-medium transition-all ${
                          act.done
                            ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300/80 hover:bg-emerald-500/15'
                            : 'border-sky-400/40 bg-gradient-to-r from-sky-500/25 to-blue-500/25 text-sky-200 hover:from-sky-500/35 hover:to-blue-500/35 hover:text-white'
                        }`}
                      >
                        {act.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Wand2 className="h-3.5 w-3.5" />}
                        <span>{act.done ? `${act.label} · 已放到画布` : act.label}</span>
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
            data-i18n="true"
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

      {createPortal(
        <PipelinePreviewModal
          open={Boolean(pipelinePreview)}
          story={pipelinePreview?.story || ''}
          title={pipelinePreview?.title}
          shots={pipelinePreview?.shots || []}
          regenerating={regeneratingPreview}
          onRegenerate={async (shotCount, durationSec) => {
            if (!pipelinePreview) return;
            setRegeneratingPreview(true);
            try {
              const res = await api.breakdownScript({
                story: pipelinePreview.story,
                targetDurationSec: durationSec,
                shotCount,
              });
              const shots = (res.shots || []) as unknown as ScriptShot[];
              if (!shots.length) throw new Error('重排返回空分镜');
              setPipelinePreview({ story: pipelinePreview.story, shots, title: res.title });
              pushToast(`已按 ${shots.length} 镜头 / 约 ${res.totalDurationSec}s 重排`, 'success');
            } catch (err) {
              pushToast(`重排失败：${(err as Error).message}`, 'error');
            } finally {
              setRegeneratingPreview(false);
            }
          }}
          onCancel={() => setPipelinePreview(null)}
          onConfirm={() => {
            if (!pipelinePreview) return;
            try {
              spawnStoryboardPipeline(pipelinePreview.story, pipelinePreview.shots);
              pushToast(`已按预览搭建 ${pipelinePreview.shots.length} 镜头流水线`, 'success');
            } catch (err) {
              pushToast(`搭建失败：${(err as Error).message}`, 'error');
            }
            setPipelinePreview(null);
          }}
        />,
        document.body
      )}
    </div>
  );
};
