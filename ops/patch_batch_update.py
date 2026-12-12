# -*- coding: utf-8 -*-
"""① 批量改同类节点：编排器新增 update_nodes 动作（幂等）"""
import io

p = 'server/src/agentOrchestrator.js'
s = io.open(p, encoding='utf-8').read()

# --- 1) validatePlan 增加 update_nodes 分支 ---
if "kind === 'update_nodes'" not in s:
    anchor = "    } else if (kind === 'pipeline') {"
    block = """    } else if (kind === 'update_nodes') {
      const items = Array.isArray(it.items) ? it.items.slice(0, 8) : [];
      const clean = items
        .map((x) => ({ nodeId: String(x?.nodeId || '').trim(), prompt: String(x?.prompt || '').trim() }))
        .filter((x) => x.nodeId && allowedNodeIds.includes(x.nodeId) && x.prompt.length >= 4);
      if (!clean.length) continue;
      intents.push({
        kind: 'update_nodes',
        items: clean,
        label: String(it.label || `批量改写 ${clean.length} 个节点`).slice(0, 60),
      });
"""
    if anchor not in s:
        raise SystemExit('未找到 pipeline 分支锚点')
    s = s.replace(anchor, block + anchor, 1)

# --- 2) 系统提示补充动作说明 ---
marker = "'  {\"kind\":\"update_node\","
idx = s.find(marker)
if idx < 0:
    raise SystemExit('未找到 update_node 说明行')
if '"kind":"update_nodes"' not in s:
    line_end = s.find("\n", s.find("'", idx + 260))
    # 直接在 update_node 说明行之后插入 update_nodes 一行
    insert_at = s.find("\n", idx)
    extra = "\n    '  {\"kind\":\"update_nodes\",\"items\":[{\"nodeId\":\"...\",\"prompt\":\"...\"}],\"label\":\"批量改写按钮文案\"} —— 一次改写多个节点（用户说\"这几个镜头/所有镜头/我选中的\"时用，items 最多 8 个，id 必须来自节点清单）',"
    s = s[:insert_at] + extra + s[insert_at:]

# --- 3) 上下文带用户选中节点 ---
if 'selectedNodeIds' not in s:
    old = "  const attachedIds = new Set(attached.map((n) => n.id));"
    new = """  const attachedIds = new Set(attached.map((n) => n.id));
  const selectedIds = Array.isArray(canvasSummary.selectedNodeIds) ? canvasSummary.selectedNodeIds : [];"""
    if old in s:
        s = s.replace(old, new, 1)

    old2 = "    nodeLines.length ? `画布上的节点（改写已有节点时必须用这里的 id）：`"
    # 在画布节点行之前插入选中提示
    if old2 in s:
        s = s.replace(
            old2,
            "    selectedIds.length ? `用户当前选中的节点 id：${selectedIds.join(', ')}（说\"这些/选中的镜头\"时优先用它们）` : '',\n" + old2,
            1,
        )

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('orchestrator 已支持 update_nodes')
