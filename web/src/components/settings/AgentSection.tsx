import React, { useEffect, useState } from 'react';
import { Bot, Sparkles, Layers, Plug, ScrollText, Check } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { useAgentRoles } from '../../hooks/useAgentRoles';
import { api } from '../../services/api';
import { Card, CardTitle, Row, Toggle } from './ui';
import { groupSkills } from '../../utils/skillGroups';
import { rememberAuto } from '../../utils/agentSkillSync';

/** 创作 Agent：角色、内置能力、挂载技能、工具链 */
export const AgentSection: React.FC = () => {
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const pushToast = useStudioStore((s) => s.pushToast);
  const { roles, agentId, setAgentId } = useAgentRoles();
  const [busy, setBusy] = useState<string | null>(null);
  const [mcp, setMcp] = useState<{ enabled: boolean; transport: 'http' | 'sse'; host: string; port: number; note?: string } | null>(null);
  const [mcpSaving, setMcpSaving] = useState(false);

  useEffect(() => {
    api.getMcpConfig().then((r) => setMcp(r.config)).catch(() => setMcp(null));
  }, []);

  const activeIds = Array.isArray(llmConfig?.activeAgentSkillIds) ? llmConfig!.activeAgentSkillIds : [];
  const groups = groupSkills(promptSkills);

  const toggleSkill = async (id: string) => {
    const next = activeIds.includes(id) ? activeIds.filter((x) => x !== id) : [...activeIds, id];
    setBusy(id);
    try {
      await saveLlmConfig({ activeAgentSkillIds: next });
    } finally {
      setBusy(null);
    }
  };

  const setGroup = async (ids: string[], on: boolean) => {
    const next = on ? [...new Set([...activeIds, ...ids])] : activeIds.filter((x) => !ids.includes(x));
    await saveLlmConfig({ activeAgentSkillIds: next });
    pushToast(on ? `已挂载 ${ids.length} 个技能` : `已卸载 ${ids.length} 个技能`, 'info');
  };

  return (
    <div className="space-y-3">
      <Card>
        <CardTitle
          icon={<Bot className="h-3.5 w-3.5 text-sky-400" />}
          title={`Agent 角色（${roles.length}）`}
          hint="角色只改变提示词改写口径与回复语气，不改变画布与 ComfyUI 工作流结构；可在创作 Agent 顶部随时切换。"
        />
        <div className="grid grid-cols-3 gap-2">
          {roles.map((r) => {
            const on = r.id === agentId;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setAgentId(r.id);
                  pushToast(`默认角色已切换为「${r.name}」`, 'success');
                }}
                className={`rounded-xl border p-2.5 text-left transition-colors ${
                  on ? 'border-sky-400/50 bg-sky-500/10' : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.16]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: r.dot }} />
                  <span className="truncate text-[11.5px] font-medium text-zinc-100">{r.name}</span>
                  {on && <Check className="ml-auto h-3 w-3 shrink-0 text-emerald-400" />}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-zinc-500">{r.tagline}</div>
                <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-zinc-500">{r.desc}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {r.capabilities.slice(0, 3).map((c) => (
                    <span key={c} className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] text-zinc-400">
                      {c}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardTitle
          title="创作 Agent"
          hint="对话式拆解剧本、生成分镜、批量铺画布；技能与模型都从这里继承。"
        />
        <Row title="Agent 对话入口" hint="右下角「创作Agent」胶囊按钮，或节点输入框内的 ✨ 按钮">
          <button
            type="button"
            onClick={() => useStudioStore.getState().setAgentOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-3 py-1 text-[11px] text-sky-200 hover:bg-sky-500/35"
          >
            <Sparkles className="h-3 w-3" /> 打开创作 Agent
          </button>
        </Row>
        <Row title="剧本 / 分镜改写走 Skill 规则" hint="关闭后仅拼接 prompt_prefix / suffix，不做大模型二次改写">
          <Toggle
            checked={Boolean(llmConfig?.enabled)}
            onChange={async (v) => {
              if (!v && !llmConfig?.model) {
                pushToast('尚未选择模型，无需关闭', 'info');
                return;
              }
              await saveLlmConfig({ enabled: v });
              pushToast(v ? '已启用大模型改写' : '已切回离线规则拼接', 'success');
            }}
          />
        </Row>
      </Card>

      {/* 当前角色的推荐技能 */}
      <Card>
        <CardTitle
          title={`当前角色「${roles.find((r) => r.id === agentId)?.name || '总导演'}」推荐技能`}
          hint="切换角色时会自动套用；如果你手动改过挂载，则保留你的选择，需要时点右侧一键套用。"
          right={
            <button
              type="button"
              onClick={async () => {
                const rec = roles.find((r) => r.id === agentId)?.recommendedSkills || [];
                const usable = rec.filter((id) => promptSkills.some((s) => s.id === id));
                await saveLlmConfig({ activeAgentSkillIds: usable });
                rememberAuto(agentId, usable);
                pushToast(usable.length ? `已套用 ${usable.length} 个推荐技能` : '该角色没有推荐技能（技能助手用于写规则，不套规则）', 'success');
              }}
              className="rounded-lg bg-sky-500/20 px-2.5 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/35"
            >
              套用推荐技能
            </button>
          }
        />
        <div className="flex flex-wrap gap-1">
          {(roles.find((r) => r.id === agentId)?.recommendedSkills || []).length === 0 ? (
            <span className="text-[10.5px] text-zinc-500">该角色不预设技能，避免与它要写的规则自相矛盾。</span>
          ) : (
            (roles.find((r) => r.id === agentId)?.recommendedSkills || []).map((id) => {
              const sk = promptSkills.find((s) => s.id === id);
              const on = activeIds.includes(id);
              return (
                <span
                  key={id}
                  className={`rounded-lg border px-1.5 py-0.5 text-[10.5px] ${
                    on ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200' : 'border-white/[0.08] bg-white/[0.02] text-zinc-400'
                  }`}
                  title={sk?.description}
                >
                  {sk?.name || id}
                </span>
              );
            })
          )}
        </div>
      </Card>

      <Card>
        <CardTitle
          icon={<ScrollText className="h-3.5 w-3.5 text-emerald-400" />}
          title={`Agent 技能（已挂载 ${activeIds.length} / 共 ${promptSkills.length}）`}
          hint="挂载后 Agent 拆解剧本与生成提示词时会自动套用这些规则"
          right={
            <button
              type="button"
              onClick={async () => {
                await refreshPromptSkills();
                pushToast('已热重载 skills/ 文件夹', 'success');
              }}
              className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.12]"
            >
              热重载
            </button>
          }
        />
        <div className="space-y-2">
          {groups.map(({ meta, items }) => {
            const onCount = items.filter((s) => activeIds.includes(s.id)).length;
            return (
              <div key={meta.id} className={`rounded-xl border ${meta.border} ${meta.bg} p-2`}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className={`flex items-center gap-1.5 text-[11px] font-medium ${meta.text}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                    {meta.label}
                    <span className="text-[9.5px] text-zinc-500">{onCount}/{items.length}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setGroup(items.map((i) => i.id), onCount !== items.length)}
                    className="rounded px-1.5 py-0.5 text-[9.5px] text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                  >
                    {onCount === items.length ? '清空' : '全选'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {items.map((sk) => {
                    const on = activeIds.includes(sk.id);
                    return (
                      <button
                        key={sk.id}
                        type="button"
                        disabled={busy === sk.id}
                        onClick={() => toggleSkill(sk.id)}
                        title={sk.description}
                        className={`rounded-lg border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                          on
                            ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                            : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {sk.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardTitle
          icon={<Plug className="h-3.5 w-3.5 text-violet-400" />}
          title="MCP / 插件（预留）"
          hint="这里只保存连接参数，不会真的去连；你后续自行接入 MCP 服务时直接改下面几项即可。"
          right={
            <button
              type="button"
              disabled={mcpSaving || !mcp}
              onClick={async () => {
                if (!mcp) return;
                setMcpSaving(true);
                try {
                  const r = await api.saveMcpConfig(mcp);
                  setMcp(r.config);
                  pushToast('MCP 参数已保存（预留，未建立连接）', 'success');
                } catch (err) {
                  pushToast((err as Error).message, 'error');
                } finally {
                  setMcpSaving(false);
                }
              }}
              className="flex items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[10.5px] text-violet-200 hover:bg-violet-500/35 disabled:opacity-50"
            >
              保存参数
            </button>
          }
        />
        {mcp ? (
          <div className="space-y-2">
            <Row title="启用 MCP（预留开关）" hint="打开后仅作为标记，Agent 仍使用内置工具">
              <Toggle checked={mcp.enabled} onChange={(v) => setMcp({ ...mcp, enabled: v })} />
            </Row>
            <div className="grid grid-cols-[110px_1fr_90px] gap-2">
              <div>
                <div className="mb-1 text-[10px] text-zinc-400">传输方式</div>
                <select
                  value={mcp.transport}
                  onChange={(e) => setMcp({ ...mcp, transport: e.target.value as 'http' | 'sse' })}
                  className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-white outline-none focus:border-violet-400/60"
                >
                  <option value="http">HTTP</option>
                  <option value="sse">SSE</option>
                </select>
              </div>
              <div>
                <div className="mb-1 text-[10px] text-zinc-400">服务地址</div>
                <input
                  value={mcp.host}
                  onChange={(e) => setMcp({ ...mcp, host: e.target.value })}
                  placeholder="127.0.0.1 或 http://host"
                  className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-violet-400/60 select-text"
                />
              </div>
              <div>
                <div className="mb-1 text-[10px] text-zinc-400">端口</div>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={mcp.port}
                  onChange={(e) => setMcp({ ...mcp, port: Number(e.target.value) || 7300 })}
                  className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 font-mono text-[11px] text-white outline-none focus:border-violet-400/60"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-500">
              <Layers className="h-3 w-3 shrink-0" />
              当前为预留状态：<span className="text-zinc-300">{mcp.transport}://{mcp.host}:{mcp.port}</span>
              ，未建立任何连接。插件格式仍沿用 name@builtin + enabled。
            </div>
          </div>
        ) : (
          <div className="text-[10.5px] text-zinc-500">读取中…</div>
        )}
      </Card>
    </div>
  );
};
