# -*- coding: utf-8 -*-
"""前端：缓存目录可切换 + MCP 预留配置表单（幂等）"""
import io

# ---------- 1) CacheSection：目录切换 ----------
p = 'web/src/components/settings/CacheSection.tsx'
s = io.open(p, encoding='utf-8').read()

if 'getSystemPaths' not in s:
    s = s.replace(
        "type Info = Awaited<ReturnType<typeof api.getSystemInfo>>;",
        "type Info = Awaited<ReturnType<typeof api.getSystemInfo>>;\ntype Paths = Awaited<ReturnType<typeof api.getSystemPaths>>;",
        1,
    )
    s = s.replace(
        "  const [confirmArmed, setConfirmArmed] = useState(false);",
        "  const [confirmArmed, setConfirmArmed] = useState(false);\n  const [paths, setPaths] = useState<Paths | null>(null);\n  const [dirDraft, setDirDraft] = useState('');\n  const [savingDir, setSavingDir] = useState(false);",
        1,
    )
    s = s.replace(
        """  const load = async () => {
    setLoading(true);
    try {
      setInfo(await api.getSystemInfo());
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };""",
        """  const load = async () => {
    setLoading(true);
    try {
      const [i, p] = await Promise.all([api.getSystemInfo(), api.getSystemPaths()]);
      setInfo(i);
      setPaths(p);
      setDirDraft(p.envDataDir || p.dataDir);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const saveDataDir = async () => {
    const target = dirDraft.trim();
    if (!target) {
      pushToast('请填写目录路径', 'error');
      return;
    }
    setSavingDir(true);
    try {
      const r = await api.setSystemDataDir(target);
      pushToast(
        r.requiresRestart
          ? `已保存到 .env（${r.saved}），重启工作台后生效`
          : '目录与当前一致，无需切换',
        'success'
      );
      await load();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingDir(false);
    }
  };""",
        1,
    )

    # 在「当前数据目录」Card 之前插入目录切换 Card
    old_card_start = """      <Card>
        <CardTitle
          icon={<Server className="h-3.5 w-3.5 text-sky-400" />}
          title="当前数据目录\""""
    new_card = """      <Card className="!border-sky-400/25 !bg-sky-500/[0.05]">
        <CardTitle
          icon={<FolderOpen className="h-3.5 w-3.5 text-sky-300" />}
          title="切换数据 / 缓存目录"
          hint="写入 .env 的 STUDIO_DATA_DIR，重启工作台后整个数据目录（媒体、资产、队列、项目）一起搬过去。切换前请先停止服务，并把旧目录里的 media / db.json 一起复制到新目录。"
          right={
            <button
              type="button"
              disabled={savingDir}
              onClick={saveDataDir}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-sky-500 px-2.5 py-1 text-[10.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {savingDir ? <Loader2 className="h-3 w-3 animate-spin" /> : null} 保存并重启生效
            </button>
          }
        />
        <input
          value={dirDraft}
          onChange={(e) => setDirDraft(e.target.value)}
          placeholder="例如 D:/QiyuData 或 /Volumes/SSD/qiyu-data"
          className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-zinc-500">
          <span>当前生效：<span className="font-mono text-zinc-300">{paths?.dataDir || '—'}</span></span>
          {paths?.envDataDir ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">已配置 .env 覆盖，重启后使用</span>
          ) : (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5">使用默认目录（server/data）</span>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle
          icon={<Server className="h-3.5 w-3.5 text-sky-400" />}
          title="当前数据目录\""""
    if old_card_start not in s:
        raise SystemExit('未找到当前数据目录卡片')
    s = s.replace(old_card_start, new_card, 1)

    s = s.replace(
        """            <KV k="缓存目录切换" v="需修改 .env 后重启（暂不支持热切换）" />""",
        """            <KV k="缓存目录切换" v="上方输入框保存后写入 .env，重启生效" />""",
        1,
    )

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('CacheSection 已支持目录切换')

# ---------- 2) AgentSection：MCP 预留配置 ----------
p2 = 'web/src/components/settings/AgentSection.tsx'
s2 = io.open(p2, encoding='utf-8').read()

if 'getMcpConfig' not in s2:
    s2 = s2.replace(
        "import React, { useState } from 'react';",
        "import React, { useEffect, useState } from 'react';",
        1,
    )
    s2 = s2.replace(
        "  const [busy, setBusy] = useState<string | null>(null);",
        """  const [busy, setBusy] = useState<string | null>(null);
  const [mcp, setMcp] = useState<{ enabled: boolean; transport: 'http' | 'sse'; host: string; port: number; note?: string } | null>(null);
  const [mcpSaving, setMcpSaving] = useState(false);

  useEffect(() => {
    api.getMcpConfig().then((r) => setMcp(r.config)).catch(() => setMcp(null));
  }, []);""",
        1,
    )

    old_mcp = """      <Card>
        <CardTitle
          icon={<Plug className="h-3.5 w-3.5 text-violet-400" />}
          title="MCP / 插件"
          hint="当前版本尚未接入 MCP 服务器，Agent 工具集为本机内置（读画布、写节点、调提示词工坊）。"
        />
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/[0.1] px-3 py-2.5 text-[10.5px] text-zinc-500">
          <Layers className="h-3.5 w-3.5 text-zinc-500" />
          插件配置格式已预留（name@builtin + enabled），接入后可直接在此开关。
        </div>
      </Card>"""
    new_mcp = """      <Card>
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
      </Card>"""
    if old_mcp not in s2:
        raise SystemExit('未找到 MCP 占位卡片')
    s2 = s2.replace(old_mcp, new_mcp, 1)

io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('AgentSection MCP 预留表单已就位')
