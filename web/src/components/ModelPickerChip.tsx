import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check, Settings2, HardDrive, Cpu } from 'lucide-react';
import { api } from '../services/api';
import { useStudioStore } from '../store/studioStore';
import { LLM_MODEL_CATALOG, BADGE_LABEL } from '../data/llmModels';
import type { LlmModelEntry } from '../data/llmModels';

/**
 * 大语言模型选择器胶囊（对齐 LibTV 输入栏右侧的「模型 ▾」格式）。
 * 弹层向上展开，适用于面板底部输入栏；选择即写入 llmConfig 并立即生效。
 */
export const ModelPickerChip: React.FC<{ className?: string }> = ({ className }) => {
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const pushToast = useStudioStore((s) => s.pushToast);
  const [open, setOpen] = useState(false);
  const [locals, setLocals] = useState<Array<{ id: string; label: string; baseUrl: string; models: string[] }>>([]);
  const [probing, setProbing] = useState(false);
  const [builtin, setBuiltin] = useState<{ running: boolean; starting: boolean; port: number; baseUrl: string; model: string } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const ready = Boolean(llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.model);
  const active = LLM_MODEL_CATALOG.find(
    (m) => m.model === llmConfig?.model && m.baseUrl === llmConfig?.baseUrl
  );
  const label = ready ? active?.name || llmConfig!.model : '未配置大模型';
  // 只展示「当前已配置的远程服务商」下的模型；其他服务商的模型一律不出现
  const providerModels = llmConfig?.baseUrl
    ? LLM_MODEL_CATALOG.filter((m) => m.baseUrl === llmConfig.baseUrl)
    : [];
  // 当前模型是否已在「本地模型」区块中出现（避免再渲染一次「自定义」重复行）
  const isLocalActive = locals.some(
    (p) => p.baseUrl === llmConfig?.baseUrl && p.models.includes(llmConfig?.model || '')
  );

  useEffect(() => {
    if (!open) return;
    // 打开时探测本机 Ollama / LM Studio（未运行则不显示任何本地条目）
    setProbing(true);
    api
      .localLlmModels()
      .then((r) => setLocals(r.providers || []))
      .catch(() => setLocals([]))
      .finally(() => setProbing(false));
    api
      .localEngineStatus()
      .then((r) => setBuiltin(r.engineInstalled && r.modelPresent ? { running: r.running, starting: r.starting, port: r.port, baseUrl: r.baseUrl, model: r.model } : null))
      .catch(() => setBuiltin(null));
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as HTMLElement)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pickLocal = async (p: { label: string; baseUrl: string }, model: string) => {
    await saveLlmConfig({
      enabled: true,
      protocol: 'openai',
      providerName: p.label,
      baseUrl: p.baseUrl,
      model,
    });
    setOpen(false);
    pushToast(`已切换到 ${p.label} · ${model}（本地推理，数据不出机器）`, 'success');
  };

  const pick = async (m: LlmModelEntry) => {
    const prevBase = llmConfig?.baseUrl || '';
    await saveLlmConfig({
      enabled: true,
      protocol: m.protocol,
      providerName: m.providerName,
      baseUrl: m.baseUrl,
      model: m.model,
    });
    setOpen(false);
    const crossProvider = prevBase && prevBase !== m.baseUrl;
    pushToast(
      crossProvider
        ? `已切换到 ${m.name}；该服务商的 API Key 如未配置，请到「自定义配置」里补上`
        : `大模型已切换为 ${m.name}`,
      'success'
    );
  };

  return (
    <div ref={wrapRef} className={`relative shrink-0 ${className || ''}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="选择大语言模型"
        className={`flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11px] transition-colors ${
          ready
            ? 'border-white/[0.1] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]'
            : 'border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
        }`}
      >
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: active?.dot || (ready ? '#4f8ef7' : '#f59e0b') }}
        />
        <span className="max-w-[128px] truncate">{label}</span>
        <ChevronDown className={`h-3 w-3 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute bottom-[calc(100%+6px)] right-0 z-[70] w-[286px] rounded-[14px] libtv-glass p-1.5">
          <div className="px-2 py-1 text-[10.5px] text-zinc-500">
            {ready ? `${llmConfig?.providerName || '远程 API'} · 可选模型` : '大语言模型 · 尚未配置'}
          </div>
          {!ready && (
            <div className="px-2 pb-1.5 text-[11px] leading-relaxed text-zinc-500">
              先生成一次远程 API 配置（BaseURL / Key / 模型名），配置好后这里只显示该服务商可用的模型。
            </div>
          )}
          {providerModels.map((m) => {
            const isActive =
              ready && m.model === llmConfig?.model && m.baseUrl === llmConfig?.baseUrl;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => pick(m)}
                className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  isActive ? 'bg-sky-500/15' : 'hover:bg-white/[0.07]'
                }`}
              >
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: m.dot }} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] text-zinc-100">{m.name}</span>
                    {m.badge && (
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 text-[9px] ${
                          m.badge === 'free'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : m.badge === 'new'
                              ? 'bg-sky-500/15 text-sky-300'
                              : 'bg-violet-500/15 text-violet-300'
                        }`}
                      >
                        {BADGE_LABEL[m.badge]}
                      </span>
                    )}
                    {isActive && <Check className="ml-auto h-3 w-3 text-sky-300" />}
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-[10.5px] leading-snug text-zinc-500">
                    {m.description}
                  </span>
                </span>
              </button>
            );
          })}
          {builtin && (
            <div className="mt-1 border-t border-white/[0.06] pt-1">
              <div className="flex items-center gap-1 px-2 pb-1 text-[10.5px] text-zinc-500">
                <Cpu className="h-3 w-3" /> 内置引擎（llama.cpp）
              </div>
              <button
                type="button"
                onClick={async () => {
                  const isCur = ready && llmConfig?.baseUrl?.includes(`:${builtin.port}/`);
                  if (!builtin.running) {
                    pushToast('内置引擎未启动，正在启动…', 'info');
                    const r = await api.localEngineStart();
                    if (!r.ok) {
                      pushToast(r.error || '启动失败', 'error');
                      return;
                    }
                  }
                  await saveLlmConfig({
                    enabled: true,
                    protocol: 'openai',
                    providerName: '内置引擎 (llama.cpp)',
                    baseUrl: builtin.baseUrl,
                    model: builtin.model,
                  });
                  setOpen(false);
                  pushToast(isCur ? '已设为当前大模型' : `已切换到内置引擎 · ${builtin.model}`, 'success');
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${ready && llmConfig?.baseUrl === builtin.baseUrl ? 'bg-sky-500/15' : 'hover:bg-white/[0.07]'}`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] text-zinc-100">{builtin.model}</span>
                    <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] ${builtin.running ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.08] text-zinc-400'}`}>
                      {builtin.running ? '运行中' : '点击启动'}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-zinc-500">本机 GPU · 端口 {builtin.port}</span>
                </span>
                {ready && llmConfig?.baseUrl === builtin.baseUrl && <Check className="h-3 w-3 shrink-0 text-sky-300" />}
              </button>
            </div>
          )}
          {(probing || locals.length > 0) && (
            <>
              <div className="mt-1 flex items-center gap-1 border-t border-white/[0.06] px-2 pt-1.5 text-[10.5px] text-zinc-500">
                <HardDrive className="h-3 w-3" /> 本地模型（本机检测）
              </div>
              {probing && locals.length === 0 && (
                <div className="px-2 pb-1 text-[11px] text-zinc-500">正在检测 Ollama / LM Studio…</div>
              )}
              {locals.map((p) => (
                <div key={p.id} className="pb-1">
                  {p.models.slice(0, 10).map((m) => {
                    const isActiveLocal = ready && llmConfig?.baseUrl === p.baseUrl && llmConfig?.model === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => pickLocal(p, m)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                          isActiveLocal ? 'bg-sky-500/15' : 'hover:bg-white/[0.07]'
                        }`}
                      >
                        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                        <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-100">{m}</span>
                        <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] text-emerald-300">
                          {p.label}
                        </span>
                        {isActiveLocal && <Check className="h-3 w-3 shrink-0 text-sky-300" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </>
          )}
          {ready && !active && !isLocalActive && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex w-full items-start gap-2 rounded-lg bg-sky-500/15 px-2 py-1.5 text-left"
            >
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: '#4f8ef7' }} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] text-zinc-100">{llmConfig?.model}</span>
                  <span className="shrink-0 rounded bg-white/[0.08] px-1 py-0.5 text-[9px] text-zinc-400">自定义</span>
                  <Check className="ml-auto h-3 w-3 text-sky-300" />
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] text-zinc-500">{llmConfig?.baseUrl}</span>
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setHardwareModalOpen(true, 'llm');
            }}
            className="mt-1 flex w-full items-center gap-1.5 rounded-lg border-t border-white/[0.06] px-2 py-2 text-left text-[11.5px] text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-200"
          >
            <Settings2 className="h-3.5 w-3.5" /> 配置远程 API（BaseURL / Key / 模型名）
          </button>
        </div>
      )}
    </div>
  );
};
