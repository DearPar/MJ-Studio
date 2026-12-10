import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Sparkles, HardDrive, RefreshCw, Play, Square, Cpu } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

/** 一键填入的服务商预设（均为 OpenAI/Anthropic 兼容接口） */
const LLM_PRESETS = [
  { label: 'DeepSeek', providerName: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', protocol: 'openai' as const },
  { label: 'OpenAI', providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', protocol: 'openai' as const },
  { label: 'Anthropic Claude', providerName: 'Anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5', protocol: 'anthropic' as const },
  { label: '硅基流动', providerName: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct', protocol: 'openai' as const },
  { label: '智谱 GLM', providerName: 'Zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus', protocol: 'openai' as const },
  { label: 'MiniMax 云端', providerName: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-Text-01', protocol: 'openai' as const },
  { label: '本地 Ollama', providerName: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:14b', protocol: 'openai' as const },
  { label: 'LM Studio', providerName: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', model: 'qwen3-14b', protocol: 'openai' as const },
];

export function LLMConfigPanel() {
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState('DeepSeek');
  const [protocol, setProtocol] = useState<'openai' | 'anthropic'>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('deepseek-chat');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [locals, setLocals] = useState<Array<{ id: string; label: string; baseUrl: string; models: string[] }>>([]);
  const [probing, setProbing] = useState(false);
  const [engine, setEngine] = useState<{
    engineInstalled: boolean; modelPresent: boolean; running: boolean; starting: boolean;
    port: number; baseUrl: string; model: string; modelDir: string; modelFile: string; error: string;
  } | null>(null);
  const [engineBusy, setEngineBusy] = useState(false);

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
        });
        pushToast('内置引擎已启动，并设为当前大模型', 'success');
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

  useEffect(() => {
    if (!llmConfig) return;
    setEnabled(Boolean(llmConfig.enabled));
    setProvider(llmConfig.providerName || 'DeepSeek');
    setProtocol(llmConfig.protocol === 'anthropic' ? 'anthropic' : 'openai');
    setBaseUrl(llmConfig.baseUrl || 'https://api.deepseek.com/v1');
    setApiKey(llmConfig.apiKey || '');
    setModel(llmConfig.model || 'deepseek-chat');
  }, [llmConfig]);

  const probeLocal = async () => {
    setProbing(true);
    try {
      const r = await api.localLlmModels();
      setLocals(r.providers || []);
      pushToast(
        r.providers?.length
          ? `检测到 ${r.providers.reduce((n, p) => n + p.models.length, 0)} 个本地模型`
          : '未检测到本地模型：请先启动 Ollama（ollama serve）或 LM Studio 的本地服务',
        r.providers?.length ? 'success' : 'info'
      );
    } catch {
      pushToast('本地模型检测失败', 'error');
    } finally {
      setProbing(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection({
        enabled: true,
        protocol,
        providerName: provider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
      });
      setTestResult(res.ok ? { ok: true, msg: `连接成功：${res.provider || provider}（${res.latencyMs || '?'}ms）` } : { ok: false, msg: res.error || '连接失败' });
    } catch (err) {
      setTestResult({ ok: false, msg: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    await saveLlmConfig({
      enabled,
      protocol,
      providerName: provider,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
    });
    pushToast('已保存大语言模型配置（立即生效）', 'success');
  };

  return (
    <div className="space-y-4 text-[12px]">
      <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium text-white">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            大语言模型（提示词生成 / 剧本 / 分镜）
          </span>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-sky-400" />
            启用
          </label>
        </div>
        <div className="text-[10.5px] text-zinc-500">
          这里配置的是<strong className="text-zinc-300">文本大模型</strong>（写提示词、拆分镜用）。
          生图 / 生视频模型由<strong className="text-zinc-300">本机 ComfyUI</strong>提供，不需要在此配置。
          Key 只保存在本机 db.json，不会上传。
        </div>

        {/* 服务商一键填入 */}
        <div className="flex flex-wrap gap-1.5">
          {LLM_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setEnabled(true);
                setProvider(p.providerName);
                setBaseUrl(p.baseUrl);
                setModel(p.model);
                setProtocol(p.protocol);
                setTestResult(null);
              }}
              className={`rounded-lg border px-2 py-1 text-[10.5px] transition-colors ${
                provider === p.providerName
                  ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                  : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:border-sky-400/40 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* 内置推理引擎（llama.cpp，无需安装 Ollama） */}
        {engine && (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11.5px] text-zinc-200">
                <Cpu className="h-3.5 w-3.5 text-sky-400" /> 内置引擎（llama.cpp）
                <span className={`rounded px-1 py-0.5 text-[9px] ${engine.running ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'}`}>
                  {engine.running ? '运行中' : engine.starting ? '启动中' : '已停止'}
                </span>
              </span>
              <div className="flex items-center gap-1.5">
                {engine.running ? (
                  <button type="button" onClick={stopEngine} disabled={engineBusy}
                    className="flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[10.5px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-60">
                    <Square className="h-3 w-3" /> 停止
                  </button>
                ) : (
                  <button type="button" onClick={startEngine} disabled={engineBusy || !engine.engineInstalled || !engine.modelPresent}
                    className="flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50">
                    <Play className="h-3 w-3" /> {engineBusy ? '启动中…' : '启动并使用'}
                  </button>
                )}
              </div>
            </div>
            <div className="text-[10.5px] leading-relaxed text-zinc-500">
              引擎：{engine.engineInstalled ? '已安装' : '未安装'} · 模型：{engine.modelPresent ? engine.modelFile : '未就绪'} · 端口 {engine.port}
              {engine.error ? ` · ${engine.error.slice(0, 120)}` : ''}
            </div>
          </div>
        )}

        {/* 本机模型检测（Ollama / LM Studio） */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={probeLocal}
            disabled={probing}
            className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-60"
          >
            {probing ? <RefreshCw className="h-3 w-3 animate-spin" /> : <HardDrive className="h-3 w-3" />}
            {probing ? '检测中…' : '检测本机模型'}
          </button>
          {locals.map((p) =>
            p.models.slice(0, 6).map((m) => (
              <button
                key={p.id + m}
                type="button"
                onClick={() => {
                  setEnabled(true);
                  setProvider(p.label);
                  setBaseUrl(p.baseUrl);
                  setModel(m);
                  setProtocol('openai');
                  setTestResult(null);
                }}
                className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-[10.5px] text-zinc-300 hover:border-emerald-400/40 hover:text-white"
                title={`${p.label} · ${m}`}
              >
                {m}
              </button>
            ))
          )}
        </div>

        <div className="space-y-2">
          <div className="flex gap-2">
            <div className="flex-1">
              <div className="mb-1 text-[10.5px] text-zinc-400">接口协议</div>
              <select
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as 'openai' | 'anthropic')}
                className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60"
              >
                <option value="openai">OpenAI 兼容（/chat/completions）</option>
                <option value="anthropic">Anthropic（/v1/messages）</option>
              </select>
            </div>
            <div className="flex-1">
              <div className="mb-1 text-[10.5px] text-zinc-400">服务商名称</div>
              <input
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="DeepSeek / OpenAI / 自定义"
                className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
              />
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10.5px] text-zinc-400">API Base URL</div>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.deepseek.com/v1"
              className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
            />
          </div>
          <div>
            <div className="mb-1 text-[10.5px] text-zinc-400">API Key（仅保存在本机）</div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
            />
          </div>
          <div>
            <div className="mb-1 text-[10.5px] text-zinc-400">模型名称 Model</div>
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="deepseek-chat / gpt-4o / claude-sonnet-4-5"
              className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
            />
          </div>
        </div>

        {testResult && (
          <div
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
              testResult.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
            }`}
          >
            {testResult.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{testResult.msg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400"
          >
            保存配置
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-white/[0.06] bg-black/20 p-3 text-[10.5px] leading-relaxed text-zinc-400">
        提示：配置并启用后，「提示词工坊」的生成、剧本节点的分镜拆解、Skill 节点的改写都会自动走这里的大模型；
        未启用时会回退到本机离线规则。生图/生视频权重清单来自 ComfyUI 的模型目录，始终只显示本机文件。
      </div>
    </div>
  );
}
