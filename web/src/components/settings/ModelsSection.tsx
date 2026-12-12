import React, { useEffect, useMemo, useState } from 'react';
import { ModelCenter } from './ModelCenter';
import {
  Boxes,
  Search,
  RefreshCw,
  Check,
  Plug,
  Play,
  Square,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { LLM_PROVIDERS, BADGE_TEXT, MODE_LABEL, providerById, resolveConfig } from '../../data/llmProviders';
import type { LlmProvider, LlmModeId } from '../../data/llmProviders';
import { RecommendPanel } from '../RecommendPanel';
import { EnginePanel } from './EnginePanel';
import { Card, CardTitle, Segmented } from './ui';

type SubTab = 'llm' | 'engine' | 'hardware';

const KEYS_STORE = 'qiyu-llm-keys';
const loadKeys = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(KEYS_STORE) || '{}');
  } catch {
    return {};
  }
};
const saveKey = (providerId: string, key: string) => {
  try {
    const map = loadKeys();
    if (key) map[providerId] = key;
    else delete map[providerId];
    localStorage.setItem(KEYS_STORE, JSON.stringify(map));
  } catch {
    /* 忽略 */
  }
};

export const ModelsSection: React.FC<{
  subtab: SubTab;
  onSubtabChange: (t: SubTab) => void;
}> = ({ subtab, onSubtabChange }) => {
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const pushToast = useStudioStore((s) => s.pushToast);

  const resolved = useMemo(() => resolveConfig(llmConfig), [llmConfig]);
  const [providerId, setProviderId] = useState<string>(resolved.provider?.id || 'builtin');
  const provider: LlmProvider = providerById(providerId) || LLM_PROVIDERS[0];

  const [modeId, setModeId] = useState<LlmModeId>('text');
  const [query, setQuery] = useState('');
  const [remoteModels, setRemoteModels] = useState<string[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const [baseUrlDraft, setBaseUrlDraft] = useState(provider.baseUrl);
  const [protocolDraft, setProtocolDraft] = useState<'openai' | 'anthropic'>(provider.protocol);
  const [apiKeyDraft, setApiKeyDraft] = useState('');

  const [engine, setEngine] = useState<{
    engineInstalled: boolean;
    modelPresent: boolean;
    running: boolean;
    starting: boolean;
    port: number;
    baseUrl: string;
    model: string;
    modelFile: string;
    error: string;
  } | null>(null);
  const [engineBusy, setEngineBusy] = useState(false);
  const comfy = useStudioStore((s) => s.comfy);

  // 切换供应商时同步草稿与本地保存的 Key
  useEffect(() => {
    setBaseUrlDraft(provider.baseUrl);
    setProtocolDraft(provider.protocol);
    const saved = loadKeys()[provider.id] || '';
    const sameAsActive = String(llmConfig?.baseUrl || '').replace(/\/+$/, '') === provider.baseUrl.replace(/\/+$/, '');
    setApiKeyDraft(saved || (sameAsActive ? llmConfig?.apiKey || '' : ''));
    setRemoteModels(null);
    setQuery('');
    setTestResult(null);
    if (!provider.modes.some((m) => m.id === modeId && m.selectable)) {
      setModeId(provider.modes.find((m) => m.selectable)?.id || provider.modes[0].id);
    }
  }, [provider.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshEngine = async () => {
    try {
      setEngine(await api.localEngineStatus());
    } catch {
      setEngine(null);
    }
  };

  useEffect(() => {
    refreshEngine();
    const t = setInterval(refreshEngine, 5000);
    return () => clearInterval(t);
  }, []);

  const mode = provider.modes.find((m) => m.id === modeId) || provider.modes[0];

  const models = useMemo(() => {
    const base = mode.models;
    const merged = remoteModels
      ? [
          ...base,
          ...remoteModels
            .filter((id) => !base.some((m) => m.model === id))
            .map((id): { name: string; model: string; desc: string; badge?: undefined; ctx?: string } => ({
              name: id,
              model: id,
              desc: '来自服务商 /models 返回',
              badge: undefined,
            })),
        ]
      : base;
    const q = query.trim().toLowerCase();
    return q ? merged.filter((m) => `${m.name} ${m.model} ${m.desc || ''}`.toLowerCase().includes(q)) : merged;
  }, [mode, remoteModels, query]);

  const isActive = (model: string) =>
    Boolean(
      llmConfig?.enabled &&
        String(llmConfig?.model || '') === model &&
        String(llmConfig?.baseUrl || '').replace(/\/+$/, '') === provider.baseUrl.replace(/\/+$/, '')
    );

  const applyModel = async (model: string) => {
    setApplying(model);
    try {
      const key = provider.local ? '' : apiKeyDraft.trim();
      if (!provider.local && !key && apiKeyDraft !== '') pushToast('该服务商需要 API Key', 'error');
      await saveLlmConfig({
        enabled: true,
        protocol: protocolDraft,
        providerName: provider.name,
        baseUrl: (baseUrlDraft || provider.baseUrl).trim(),
        model,
        ...(provider.local ? { apiKey: '' } : key ? { apiKey: key } : {}),
      });
      if (key) saveKey(provider.id, key);
      pushToast(`已切换为 ${provider.short} · ${model}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApplying(null);
    }
  };

  const handleRefreshModels = async () => {
    setRefreshing(true);
    try {
      const r = await api.listProviderModels({
        baseUrl: (baseUrlDraft || provider.baseUrl).trim(),
        apiKey: apiKeyDraft.trim(),
        protocol: protocolDraft,
      });
      setRemoteModels(r.models);
      pushToast(`已从服务商拉取 ${r.models.length} 个模型`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection({
        enabled: true,
        protocol: protocolDraft,
        providerName: provider.name,
        baseUrl: (baseUrlDraft || provider.baseUrl).trim(),
        apiKey: apiKeyDraft.trim(),
        model: llmConfig?.model || mode.models[0]?.model || '',
      });
      setTestResult(
        res.ok
          ? { ok: true, msg: `连接成功：${res.provider || provider.name}（${res.latencyMs || '?'}ms）` }
          : { ok: false, msg: res.error || '连接失败' }
      );
    } catch (err) {
      setTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const startEngine = async () => {
    setEngineBusy(true);
    try {
      const r = await api.localEngineStart();
      if (r.ok) {
        await saveLlmConfig({
          enabled: true,
          protocol: 'openai',
          providerName: '内置引擎 (llama.cpp)',
          baseUrl: r.baseUrl || 'http://127.0.0.1:11435/v1',
          model: r.model || 'qwen4-35b-a3b',
          apiKey: '',
        });
        pushToast('内置引擎已启动并设为当前大模型', 'success');
      } else {
        pushToast(r.error || '内置引擎启动失败', 'error');
      }
      await refreshEngine();
    } finally {
      setEngineBusy(false);
    }
  };

  const stopEngine = async () => {
    setEngineBusy(true);
    try {
      await api.localEngineStop();
      pushToast('内置引擎已停止', 'info');
      await refreshEngine();
    } finally {
      setEngineBusy(false);
    }
  };

  const providerBadge = (p: LlmProvider) => {
    const active = p.modes.some((m) => m.models.some((x) => isActive(x.model)));
    if (active) return <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] text-emerald-300">使用中</span>;
    if (p.builtin) {
      return (
        <span className={`rounded px-1 py-0.5 text-[9px] ${engine?.running ? 'bg-sky-500/20 text-sky-300' : 'bg-white/[0.08] text-zinc-400'}`}>
          {engine?.running ? '运行中' : '已停止'}
        </span>
      );
    }
    if (p.id === 'comfyui') {
      return (
        <span className={`rounded px-1 py-0.5 text-[9px] ${comfy.connected ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'}`}>
          {comfy.connected ? '已连接' : '未启动'}
        </span>
      );
    }
    if (p.local) return <span className="rounded bg-white/[0.08] px-1 py-0.5 text-[9px] text-zinc-400">本地</span>;
    return null;
  };

  return (
    <div className="space-y-3">
      {/* 分区切换 */}
      <div className="flex items-center justify-between">
        <Segmented
          value={subtab}
          onChange={(v) => onSubtabChange(v)}
          options={[
            { value: 'llm' as const, label: '大模型（供应商 · 模式 · 模型）' },
            { value: 'engine' as const, label: '生成引擎与工作流' },
            { value: 'hardware' as const, label: '硬件与推荐' },
          ]}
        />
        <span className="text-[10.5px] text-zinc-500">
          当前生效：{resolved.provider?.short || (llmConfig?.providerName ?? '未配置')} · {llmConfig?.model || '—'}
        </span>
      </div>

      {subtab === 'engine' ? (
        <EnginePanel />
      ) : subtab === 'hardware' ? (
        <RecommendPanel />
      ) : (
        <div className="flex gap-3">
        {/* 第一级：供应商 */}
        <div className="w-[196px] shrink-0">
          <Card className="!p-2">
            <div className="px-1.5 pb-1.5 pt-0.5 text-[10.5px] font-medium text-zinc-400">供应商 {LLM_PROVIDERS.length}</div>
            <div className="max-h-[430px] space-y-1 overflow-y-auto pr-0.5">
              {LLM_PROVIDERS.map((p) => {
                const on = p.id === providerId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setProviderId(p.id)}
                    className={`flex w-full items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition-colors ${
                      on
                        ? 'border-sky-400/50 bg-sky-500/12'
                        : 'border-transparent bg-white/[0.02] hover:border-white/[0.1] hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: p.dot }} />
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-zinc-100">{p.short}</span>
                    {providerBadge(p)}
                  </button>
                );
              })}
            </div>
          </Card>
        </div>

        {/* 第二级：模式 + 第三级：模型 */}
        <div className="min-w-0 flex-1 space-y-3">
          <Card>
            <CardTitle
              icon={<Boxes className="h-3.5 w-3.5 text-sky-400" />}
              title={`${provider.name} · 模式`}
              hint={
                provider.builtin
                  ? '本工作台内置 llama.cpp 引擎，完全本机推理，不消耗 API 额度'
                  : provider.id === 'comfyui'
                    ? '生图 / 生视频 / 视觉理解由 ComfyUI 与本地 VLM 托管，无需在此选择'
                    : provider.custom
                      ? '填任意 OpenAI 兼容网关地址后即可复用下面的模型名'
                      : '文本模式选择后立即生效，用于提示词、剧本与分镜'
              }
            />
            <div className="flex flex-wrap gap-1.5">
              {provider.modes.map((m) => {
                const on = m.id === modeId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeId(m.id)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] transition-colors ${
                      on
                        ? 'border-sky-400/55 bg-sky-500/15 text-sky-100'
                        : 'border-white/[0.08] bg-white/[0.02] text-zinc-300 hover:border-white/[0.16] hover:text-white'
                    }`}
                  >
                    <span>{MODE_LABEL[m.id]}</span>
                    <span className={`rounded px-1 text-[9px] ${m.selectable ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'}`}>
                      {m.selectable ? `${m.models.length || '∞'}` : '受管'}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 text-[10.5px] text-zinc-500">{mode.hint}</div>
          </Card>

          {mode.selectable ? (
            <Card>
              <CardTitle
                icon={<Sparkles className="h-3.5 w-3.5 text-emerald-400" />}
                title={`${MODE_LABEL[mode.id]}模型 ${models.length}`}
                hint="选择即写入本机配置并立即生效；API Key 只保存在本机"
                right={
                  <div className="flex items-center gap-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="搜索模型"
                        className="w-[130px] rounded-lg border border-white/[0.09] bg-white/[0.04] py-1 pl-7 pr-2 text-[10.5px] text-white outline-none placeholder:text-zinc-500 focus:border-sky-400/60"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={refreshing || provider.id === 'comfyui'}
                      onClick={handleRefreshModels}
                      className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50"
                      title="调用服务商 /models 拉取真实可用模型"
                    >
                      {refreshing ? <RefreshCw className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} 刷新列表
                    </button>
                  </div>
                }
              />

              <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
                {models.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.1] px-3 py-5 text-center text-[11px] text-zinc-500">
                    {query ? `未找到匹配「${query}」的模型` : '该供应商暂无内置目录，可点击「刷新列表」从服务商拉取'}
                  </div>
                ) : (
                  models.map((m) => {
                    const active = isActive(m.model);
                    const local = mode.models.some((x) => x.model === m.model);
                    return (
                      <div
                        key={m.model}
                        className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                          active ? 'border-emerald-400/45 bg-emerald-500/10' : 'border-white/[0.06] bg-white/[0.02]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[11.5px] font-medium text-zinc-100">{m.name}</span>
                            {m.badge && (
                              <span
                                className={`shrink-0 rounded px-1 py-0.5 text-[9px] ${
                                  m.badge === 'local'
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : m.badge === 'free'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : m.badge === 'new'
                                        ? 'bg-violet-500/20 text-violet-300'
                                        : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {BADGE_TEXT[m.badge] || m.badge}
                              </span>
                            )}
                            {!local && <span className="shrink-0 rounded bg-white/[0.08] px-1 py-0.5 text-[9px] text-zinc-400">线上</span>}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px] text-zinc-500">
                            <span className="truncate font-mono">{m.model}</span>
                            {m.ctx && <span className="shrink-0">· {m.ctx}</span>}
                          </div>
                          {m.desc && <div className="mt-0.5 line-clamp-1 text-[10px] text-zinc-500">{m.desc}</div>}
                        </div>
                        <button
                          type="button"
                          disabled={active || applying === m.model}
                          onClick={() => applyModel(m.model)}
                          className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[10.5px] font-medium ${
                            active
                              ? 'bg-emerald-500/20 text-emerald-200'
                              : 'bg-sky-500/20 text-sky-200 hover:bg-sky-500/35 disabled:opacity-50'
                          }`}
                        >
                          {applying === m.model ? <Loader2 className="h-3 w-3 animate-spin" /> : active ? <Check className="h-3 w-3" /> : null}
                          {active ? '使用中' : '使用'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {provider.builtin && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                  <div className="min-w-0 text-[10.5px] text-zinc-400">
                    引擎：{engine?.engineInstalled ? '已安装' : '未安装'} · 模型：{engine?.modelPresent ? engine.modelFile : '未就绪'} · 端口{' '}
                    {engine?.port || '—'}
                    {engine?.error ? <span className="text-rose-300"> · {engine.error.slice(0, 80)}</span> : null}
                    {engine && (!engine.engineInstalled || !engine.modelPresent) && (
                      <div className="mt-1 break-all text-[10px] leading-relaxed text-amber-200/80">
                        {(engine as unknown as { hint?: string }).hint || '引擎或模型未就位，请按提示放置文件'}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {engine?.running ? (
                      <button
                        type="button"
                        onClick={stopEngine}
                        disabled={engineBusy}
                        className="flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[10.5px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-60"
                      >
                        <Square className="h-3 w-3" /> 停止
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={startEngine}
                        disabled={engineBusy || !engine?.engineInstalled || !engine?.modelPresent}
                        className="flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" /> {engineBusy ? '启动中…' : '启动引擎'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSubtabChange('engine')}
                      className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2 py-1 text-[10.5px] text-zinc-300 hover:bg-white/[0.12]"
                    >
                      生成引擎 <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}

              {/* 本地模型：国内镜像直接下载 + 多模型切换 */}
              {provider.builtin && <ModelCenter />}
            </Card>
          ) : (
            <Card>
              <CardTitle
                title={`${MODE_LABEL[mode.id]}由生成引擎托管`}
                hint={mode.managedBy}
                right={
                  <button
                    type="button"
                    onClick={() => onSubtabChange('engine')}
                    className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/35"
                  >
                    打开生成引擎 <ExternalLink className="h-3 w-3" />
                  </button>
                }
              />
              <div className="flex flex-wrap gap-1.5">
                {mode.models.map((m) => (
                  <span key={m.model} className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[10.5px] text-zinc-300">
                    {m.name}
                  </span>
                ))}
              </div>
            </Card>
          )}

          {/* 接入参数 */}
          {provider.id !== 'comfyui' && (
            <Card>
              <CardTitle
                icon={<KeyRound className="h-3.5 w-3.5 text-amber-400" />}
                title="接入参数"
                hint="仅在选择远程服务商时需要 Key；本地引擎与生成引擎不需要"
                right={
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTest}
                    className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.12]"
                  >
                    {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plug className="h-3 w-3" />} 测试连接
                  </button>
                }
              />
              <div className="grid grid-cols-[1fr_150px] gap-2">
                <div>
                  <div className="mb-1 text-[10px] text-zinc-400">Base URL</div>
                  <input
                    value={baseUrlDraft}
                    onChange={(e) => setBaseUrlDraft(e.target.value)}
                    placeholder="https://api.deepseek.com/v1"
                    className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
                  />
                </div>
                <div>
                  <div className="mb-1 text-[10px] text-zinc-400">接口协议</div>
                  <select
                    value={protocolDraft}
                    onChange={(e) => setProtocolDraft(e.target.value as 'openai' | 'anthropic')}
                    className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-white outline-none focus:border-sky-400/60"
                  >
                    <option value="openai">OpenAI 兼容</option>
                    <option value="anthropic">Anthropic</option>
                  </select>
                </div>
              </div>
              {!provider.local && (
                <div className="mt-2">
                  <div className="mb-1 text-[10px] text-zinc-400">API Key（仅保存在本机，按供应商分别记住）</div>
                  <input
                    type="password"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder={provider.apiKeyPlaceholder || 'sk-...'}
                    className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
                  />
                </div>
              )}
              {testResult && (
                <div
                  className={`mt-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10.5px] ${
                    testResult.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
                  }`}
                >
                  {testResult.ok ? <CheckCircle2 className="h-3 w-3 shrink-0" /> : <AlertCircle className="h-3 w-3 shrink-0" />}
                  <span className="truncate">{testResult.msg}</span>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
