/**
 * 创作 Agent 编排器（LLM 决策层）
 *
 * 目标：让 Agent 真的"会说人话 + 会自己判断要不要动手"，
 * 而不是关键词路由到固定函数。
 *
 * 设计要点：
 * - 只允许以下真实动作（与前端 executeAction 对齐）：
 *     node     → 在画布创建一个节点（image / video / audio）+ 提示词
 *     text     → 在画布创建一个以文字为主的文本节点，content 是剧本/文案正文
 *     pipeline → 把故事扩成多镜头流水线（服务端用规则引擎补 breakdown）
 * - 强约束 JSON 输出，解析失败 / 字段非法 / 超时 → 返回 null，由调用方回落到规则引擎
 * - 不导入 scriptEngine，避免循环依赖（breakdown 由调用方补齐）
 */
import { chatComplete } from './llmClient.js';

const ALLOWED_NODE_TYPES = ['image', 'video', 'audio'];
const MAX_INTENTS = 3;
/** 文本节点正文上限：够放 1200~1500 字剧本，同时防模型灌爆画布（配合 maxTokens 4200） */
const MAX_TEXT_CONTENT = 4000;

function stripFences(text = '') {
  return String(text)
    .replace(/^\uFEFF/, '')
    .replace(/```(?:json)?/gi, '')
    .trim();
}

/** 从模型输出里抽出第一个平衡的 JSON 对象 */
function extractJsonObject(text = '') {
  const s = stripFences(text);
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function clampNumber(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** 校验并规范化 LLM 输出的计划；任何硬伤都返回 null（触发回落） */
export function validatePlan(raw, allowedNodeIds = []) {
  if (!raw || typeof raw !== 'object') return null;
  const reply = String(raw.reply ?? '').trim();
  if (!reply || reply.length > 4000) return null;

  const rawIntents = Array.isArray(raw.intents) ? raw.intents.slice(0, MAX_INTENTS) : [];
  const intents = [];

  for (const it of rawIntents) {
    if (!it || typeof it !== 'object') continue;
    const kind = String(it.kind || '').toLowerCase();

    if (kind === 'node') {
      const nodeType = String(it.nodeType || '').toLowerCase();
      const prompt = String(it.prompt || '').trim();
      if (!ALLOWED_NODE_TYPES.includes(nodeType)) continue;
      if (prompt.length < 4) continue;
      intents.push({
        kind: 'node',
        nodeType,
        prompt: prompt.slice(0, 2000),
        label: String(it.label || `在画布创建${nodeType === 'image' ? '图片' : nodeType === 'video' ? '视频' : '音频'}节点`).slice(0, 60),
      });
    } else if (kind === 'update_node') {
      const nodeId = String(it.nodeId || '').trim();
      const prompt = String(it.prompt || '').trim();
      if (!nodeId || !allowedNodeIds.includes(nodeId)) continue;
      if (prompt.length < 4) continue;
      intents.push({
        kind: 'update_node',
        nodeId,
        prompt: prompt.slice(0, 2000),
        label: String(it.label || '改写该节点提示词').slice(0, 60),
      });
    } else if (kind === 'update_nodes') {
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
    } else if (kind === 'text') {
      // 剧本 / 文案 / 旁白：落到画布上的文本节点（用户明确要"写出来并放到画布"）
      const content = String(it.content ?? it.text ?? it.prompt ?? '').trim();
      if (content.length < 10) continue;
      intents.push({
        kind: 'text',
        content: content.slice(0, MAX_TEXT_CONTENT),
        title: String(it.title || '剧本').trim().slice(0, 40) || '剧本',
        label: String(it.label || '在画布生成剧本文本节点').slice(0, 60),
      });
    } else if (kind === 'pipeline') {
      const story = String(it.story || '').trim();
      if (story.length < 4) continue;
      intents.push({
        kind: 'pipeline',
        story: story.slice(0, 800),
        shotCount: clampNumber(it.shotCount, 4, 8, 6),
        durationSec: clampNumber(it.durationSec, 15, 180, 30),
        label: String(it.label || '一键搭建多镜头流水线').slice(0, 60),
      });
    }
    // kind === 'chat' 或其他未知类型：只当纯对话，不加动作
  }

  return { reply, intents };
}

/** 模型爱"嘴上动手"：没有动作却在回复里声称已建好，需要纠正 */
const ACTION_CLAIM_RE = /已(经)?(在画布|为你|帮你)?(创建|建好|新建|放好|放上|添加|加好|生成好)/;

export function reconcileClaims(plan) {
  if (!plan || plan.intents.length > 0) return plan;
  if (!ACTION_CLAIM_RE.test(plan.reply)) return plan;
  return {
    ...plan,
    reply: `${plan.reply}\n\n（说明：本次只给了建议，没有实际在画布上动节点；需要我直接建的话说一声「建节点」即可。）`,
  };
}

function buildSystemPrompt(role) {
  return [
    `你是本机 AI 短片/漫剧工作台的创作 Agent，当前身份：${role?.name || '总导演'}。`,
    role?.directive || '',
    '',
    '你可以做四件事：',
    '1) 纯对话：回答问题、给方案、改稿、解释参数；',
    '2) 在画布建一个节点：nodeType 只能是 image / video / audio，prompt 填进节点提示词框（要能直接拿去生成，不要写"参考上面的想法"这种空话）；',
    '3) 在画布建一个文本节点：kind=text，title 是标题，content 是完整正文（剧本/文案/旁白/大纲都放这里，可用 \\n 分段）。用户说"写剧本 / 写个故事 / 来段文案 / 帮我出旁白"就用这个，把正文写全，画布上会直接出现一个文字窗口；',
    '4) 把故事扩成多镜头流水线：给 story（故事梗概）、shotCount（4-8）、durationSec（15-180）。',
    '',
    '判断规则：',
    '- 用户只是聊天、问建议、改文案 → intents 留空数组；',
    '- 用户要剧本/故事/文案/台词/旁白/大纲，但没说要出片/分镜/视频 → 必须给 kind=text 动作，把完整正文写进 content；reply 只写 3-6 行摘要与看点，不要把整篇剧本重复贴在 reply 里；',
    '- 用户明确要出图/出视频 → 用 kind=node；要分镜或整片 → 用 kind=pipeline；',
    '- 已经写了一篇剧本又让"顺便配几个镜头" → text + pipeline 一起给，最多 3 个动作；',
    '- 不要凭空捏造用户没要求的大量节点。',
    '- 严禁在 reply 里声称"已创建 / 已放好 / 已修改"画布，除非 intents 里确实给出了对应动作；只描述你打算做什么。',
    '',
    '输出要求：',
    '- 只输出一个 JSON 对象，不要代码块、不要解释、不要多余文字。',
    '- 结构：{"reply":"给用户看的中文回复","intents":[]}',
    '- 需要动作时，intents 里放以下之一：',
    '  {"kind":"node","nodeType":"video","prompt":"...","label":"按钮文案"} —— 新建节点',
    '  {"kind":"text","title":"剧本《雨夜信使》","content":"完整剧本文本，含分场与台词","label":"在画布生成剧本文本节点"} —— 新建文本/剧本节点',
    '  {"kind":"update_node","nodeId":"画布上已列出的节点 id","prompt":"改写后的完整提示词","label":"按钮文案"} —— 改写已有节点（用户说"把刚才那个镜头改冷一点"就用这个，id 必须来自节点清单）',
    '  {"kind":"update_nodes","items":[{"nodeId":"...","prompt":"..."}],"label":"批量改写按钮文案"} —— 一次改写多个节点（用户说"这几个镜头/所有镜头/我选中的"时用，items 最多 8 个，id 必须来自节点清单）',
    '  {"kind":"pipeline","story":"...","shotCount":6,"durationSec":30,"label":"一键搭建 6 镜头流水线"}',
    '- reply 用中文，3-8 行，可用短横线列表，不要用 Markdown 标题。',
  ]
    .filter((l) => l !== undefined)
    .join('\n');
}

function buildUserPrompt({ message, history = [], canvasSummary = {}, activeSkillNames = [] }) {
  const allNodes = Array.isArray(canvasSummary.nodes) ? canvasSummary.nodes : [];
  const attached = Array.isArray(canvasSummary.attachedNodes) ? canvasSummary.attachedNodes : [];
  const attachedIds = new Set(attached.map((n) => n.id));
  const selectedIds = Array.isArray(canvasSummary.selectedNodeIds) ? canvasSummary.selectedNodeIds : [];
  const nodeLines = allNodes.slice(0, 16).map((n) => {
    const mark = attachedIds.has(n.id) ? '（用户已 @ 引用）' : '';
    const snippet = n.promptSnippet ? ' | 现提示词：' + String(n.promptSnippet).replace(/\s+/g, ' ').slice(0, 80) : ' | 提示词为空';
    return `- id=${n.id} | ${n.kind} | ${n.title || '未命名'}${mark}${snippet}`;
  });
  const tx = (history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '用户' : '你'}：${String(m.text || '').slice(0, 300)}`)
    .join('\n');

  return [
    `画布节点数：${canvasSummary.nodeCount || 0}`,
    selectedIds.length
      ? `用户当前选中的节点 id：${selectedIds.join(', ')}（说「这些 / 选中的镜头」时优先用它们）`
      : '',
    nodeLines.length ? `画布上的节点（改写已有节点时必须用这里的 id）：\n${nodeLines.join('\n')}` : '',
    activeSkillNames.length ? `已挂载技能：${activeSkillNames.join(' · ')}` : '',
    tx ? `最近对话：\n${tx}` : '',
    '',
    `用户最新消息：${message}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 内置引擎刚被拉起时 /v1/chat 会返回 503 "Loading model"（35B 要加载 1~3 分钟）。
 * 这种失败值得等一次，而不是直接降级到规则引擎——用户往往就在刚开机时提问。
 */
async function withModelLoadRetry(fn, waitMs = 20000) {
  try {
    return await fn();
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (!/503|Loading model|unavailable/i.test(msg)) throw err;
    if (process.env.STUDIO_AGENT_DEBUG) console.warn('[Agent] 引擎正在加载模型，等待后重试一次…');
    await new Promise((r) => setTimeout(r, waitMs));
    return fn();
  }
}

/**
 * 调用 LLM 生成计划；任何异常都吞掉并返回 null，交由规则引擎兜底。
 */
export async function orchestrateAgent({ llmConfig, role, message, history, canvasSummary, activeSkillNames, timeoutMs }) {
  const allowedIds = (Array.isArray(canvasSummary?.nodes) ? canvasSummary.nodes : []).map((n) => String(n.id)).filter(Boolean);
  if (!llmConfig?.enabled || !llmConfig?.baseUrl || !llmConfig?.model) return null;
  if (process.env.STUDIO_AGENT_MODE === 'rules') return null;

  // 写剧本 / 长文案时输出量远大于普通对话：900 token 会把 JSON 截断成不可解析
  const longForm = /剧本|故事|文案|台词|旁白|大纲|小说|脚本|分场|旁白/i.test(String(message || ''));
  const maxTokens = longForm ? 4200 : 1200;
  const budgetMs = timeoutMs || (longForm ? 240000 : 60000);

  try {
    let lastText = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await withModelLoadRetry(() =>
        chatComplete(llmConfig, {
          system: buildSystemPrompt(role),
          user:
            attempt === 1
              ? buildUserPrompt({ message, history, canvasSummary, activeSkillNames })
              : `${buildUserPrompt({ message, history, canvasSummary, activeSkillNames })}\n\n（上一次输出不是合法 JSON。请严格只输出一个 JSON 对象：{"reply":"...","intents":[...]}，不要任何解释或代码块。）`,
          maxTokens,
          temperature: attempt === 1 ? 0.2 : 0.1,
          timeoutMs: budgetMs,
        })
      );
      lastText = res?.text || '';
      const jsonText = extractJsonObject(lastText);
      if (!jsonText) {
        if (process.env.STUDIO_AGENT_DEBUG) console.warn(`[Agent] 第 ${attempt} 次输出里没有 JSON:`, JSON.stringify(lastText.slice(0, 300)));
        continue;
      }
      let parsed;
      try {
        parsed = JSON.parse(jsonText);
      } catch (err) {
        if (process.env.STUDIO_AGENT_DEBUG) console.warn(`[Agent] 第 ${attempt} 次 JSON 解析失败:`, err.message);
        continue;
      }
      const plan = validatePlan(parsed, allowedIds);
      if (!plan) {
        if (process.env.STUDIO_AGENT_DEBUG) console.warn(`[Agent] 第 ${attempt} 次校验未通过:`, JSON.stringify(parsed).slice(0, 300));
        continue;
      }
      return { ...reconcileClaims(plan), provider: res.provider, raw: lastText, attempt };
    }
    return null;
  } catch (err) {
    if (process.env.STUDIO_AGENT_DEBUG) console.warn('[Agent] 编排异常:', err?.message || err);
    return null;
  }
}
