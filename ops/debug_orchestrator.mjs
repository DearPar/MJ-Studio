// 直接调用编排器复现失败原因（STUDIO_AGENT_DEBUG=1 会打印校验/异常信息）
import { orchestrateAgent } from '../server/src/agentOrchestrator.js';
import { getAgentRole } from '../server/src/agents.js';

const cfg = await fetch('http://127.0.0.1:3090/api/llm/config')
  .then((r) => r.json())
  .then((d) => d.config);

console.log('llm:', cfg.enabled, cfg.model, cfg.baseUrl);

const t0 = Date.now();
const plan = await orchestrateAgent({
  llmConfig: cfg,
  role: getAgentRole('director'),
  message: '给我三个雪夜短片的开头方向，各一句话，先别建节点',
  history: [],
  canvasSummary: { nodeCount: 3, attachedNodes: [{ id: 'n1', title: '脚本', kind: 'script', prompt: '' }] },
  activeSkillNames: [],
});
console.log('耗时', ((Date.now() - t0) / 1000).toFixed(1), 's');
console.log('plan:', plan ? JSON.stringify({ reply: plan.reply?.slice(0, 80), intents: plan.intents?.length }) : 'null（触发回落）');
