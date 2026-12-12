# -*- coding: utf-8 -*-
"""编排器：动作说明补 update_node，上下文列出全部节点 id（幂等）"""
import io

p = 'server/src/agentOrchestrator.js'
s = io.open(p, encoding='utf-8').read()

old_action_line = """    '- 需要动作时：intents 里放 {"kind":"node","nodeType":"video","prompt":"...","label":"按钮文案"} 或 {"kind":"pipeline","story":"...","shotCount":6,"durationSec":30,"label":"一键搭建 6 镜头流水线"}',"""
new_action_line = """    '- 需要动作时，intents 里放以下之一：',
    '  {"kind":"node","nodeType":"video","prompt":"...","label":"按钮文案"} —— 新建节点',
    '  {"kind":"update_node","nodeId":"画布上已列出的节点 id","prompt":"改写后的完整提示词","label":"按钮文案"} —— 改写已有节点（用户说"把刚才那个镜头改冷一点"就用这个，id 必须来自节点清单）',
    '  {"kind":"pipeline","story":"...","shotCount":6,"durationSec":30,"label":"一键搭建 6 镜头流水线"}',"""
if '"update_node","nodeId"' not in s:
    if old_action_line not in s:
        raise SystemExit('未找到动作说明行')
    s = s.replace(old_action_line, new_action_line, 1)

old_nodes = """  const nodes = Array.isArray(canvasSummary.attachedNodes) ? canvasSummary.attachedNodes : [];
  const nodeLines = nodes.slice(0, 8).map((n) => `- ${n.title || n.kind}${n.prompt ? `：${String(n.prompt).slice(0, 60)}` : ''}`);"""
new_nodes = """  const allNodes = Array.isArray(canvasSummary.nodes) ? canvasSummary.nodes : [];
  const attached = Array.isArray(canvasSummary.attachedNodes) ? canvasSummary.attachedNodes : [];
  const attachedIds = new Set(attached.map((n) => n.id));
  const nodeLines = allNodes.slice(0, 16).map((n) => {
    const mark = attachedIds.has(n.id) ? '（用户已 @ 引用）' : '';
    const snippet = n.promptSnippet ? ' | 现提示词：' + String(n.promptSnippet).replace(/\\s+/g, ' ').slice(0, 80) : ' | 提示词为空';
    return `- id=${n.id} | ${n.kind} | ${n.title || '未命名'}${mark}${snippet}`;
  });"""
if 'promptSnippet' not in s:
    if old_nodes not in s:
        raise SystemExit('未找到节点行构建代码')
    s = s.replace(old_nodes, new_nodes, 1)

s = s.replace(
    "nodeLines.length ? `画布上的节点：\\n${nodeLines.join('\\n')}` : '',",
    "nodeLines.length ? `画布上的节点（改写已有节点时必须用这里的 id）：\\n${nodeLines.join('\\n')}` : '',",
)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('agentOrchestrator 已更新')
