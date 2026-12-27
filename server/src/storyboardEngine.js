/**
 * 剧本 & 分镜（大模型版）。
 *
 * 与 scriptEngine.breakdownScript 的区别：
 * - breakdownScript 是**规则模板**（场景库 + 景别轮转），只保证"能出片"，不理解内容；
 * - 这里调用本地大模型，产出**结构化剧本 + 分镜表 + 三类资产（角色/场景/道具）**，
 *   资产清单可直接派生成图任务，供后续每镜做参考图，保证角色与场景一致性。
 *
 * 两条链路都保留：大模型不可用（没配置 / 超时 / JSON 跑偏）时自动回落规则引擎，
 * 只是没有资产清单，保证"不会因为模型挂了就出不了片"。
 */
import { breakdownScript } from './scriptEngine.js';
import { chatComplete } from './llmClient.js';
import { buildBoardSystem, applyShotGroups, composeShotPrompt } from './dramaRules.js';

// 与前端「拆解镜头数」上限保持一致（24 镜 3 分钟短片），此前写死 12 会把用户的 24 镜请求截半
const MAX_SHOTS = 24;

// ---------------------------------------------------------------- 工具
/** 从可能夹带说明文字的模型输出里抽出第一个完整 JSON 对象（括号配平，忽略字符串内的括号） */
export function extractJson(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v, min, max, fallback) => {
  const parsed = Number(v);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

function skillsHint(activeSkills = []) {
  if (!activeSkills?.length) return '';
  return `\n\n参考以下已挂载的创作规则（技能），在不违反 JSON 结构的前提下应用：\n${activeSkills
    .map((s) => `- ${s.name}：${clip(s.promptPrefix || s.description || '', 200)}`)
    .join('\n')}`;
}

// ---------------------------------------------------------------- 写剧本
const SCRIPT_SYSTEM = `你是短剧/漫剧编剧（遵循短剧剧本规范）。根据用户给出的一句话梗概或素材，写一份可直接开拍的场次级剧本，并输出**严格 JSON**（不要 markdown 代码块、不要解释）。

JSON 结构：
{
  "title": "不超过 12 个字的片名",
  "logline": "一句话故事核心（30 字内）",
  "style": "整体影调与类型，如 冷蓝赛博/暖调日常/水墨国风",
  "durationSec": 总时长（数字，秒，按剧本实际体量估算）,
  "characters": [{"name":"角色本名（简短）","look":"外形、年龄、发型、服装面料颜色、专属记忆点","role":"主角/配角/反派"}],
  "scenes": [{"name":"场景名（简短）","look":"时间、光线、材质、陈设、时代特征"}],
  "props": [{"name":"关键道具名","look":"材质、磨损、尺寸、归属与生命周期"}],
  "beats": [{"act":"场次标题","summary":"这一场发生什么（1~2 句，含人物动作与冲突）","dialogue":"该场关键台词，逐字保留，按「角色：台词」每句一行；无台词留空"}]
}

要求：
- characters 1~3 个，scenes 1~4 个，props 0~3 个；beats 3~8 场，按时间顺序推进，冲突逐场升级，结尾必须留钩子/悬念。
- 对白口语化、可演、每句 4~22 字；必须写说话人（角色：台词），无台词写「无」。
- 所有 look 描述必须"可视化"（写清年龄、脸型、发型、服装材质与颜色、光线），会直接拿去生图。
- 不要写镜头语言（景别/运镜），那是下一步分镜的事；只写故事、场面与台词。
- 只输出 JSON。`;

export async function writeScriptLlm({ idea = '', durationSec = 60, styleHint = '', llmConfig = null, activeSkills = [] }) {
  const theme = clip(idea, 2000) || '雨夜霓虹都市，信使护送一枚记忆核心穿过旧城';
  const user = [
    `用户素材 / 梗概：${theme}`,
    `目标时长：约 ${durationSec} 秒`,
    styleHint ? `风格倾向：${styleHint}` : '',
    '',
    '请写剧本并只输出 JSON。',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await chatComplete(llmConfig, {
    system: SCRIPT_SYSTEM + skillsHint(activeSkills),
    user,
    maxTokens: 2600,
    temperature: 0.8,
    timeoutMs: 90000,
  });

  const jsonText = extractJson(res?.text || '');
  if (!jsonText) throw new Error('模型没有返回 JSON 剧本，请重试或换更强的模型');
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`剧本 JSON 解析失败：${err.message}`);
  }

  const characters = (Array.isArray(parsed.characters) ? parsed.characters : [])
    .slice(0, 3)
    .map((c) => ({ name: clip(c.name, 20), look: clip(c.look, 200), role: clip(c.role, 12) || '角色' }))
    .filter((c) => c.name);
  const scenes = (Array.isArray(parsed.scenes) ? parsed.scenes : [])
    .slice(0, 4)
    .map((s) => ({ name: clip(s.name, 20), look: clip(s.look, 200) }))
    .filter((s) => s.name);
  const props = (Array.isArray(parsed.props) ? parsed.props : [])
    .slice(0, 3)
    .map((p) => ({ name: clip(p.name, 20), look: clip(p.look, 200) }))
    .filter((p) => p.name);
  const beats = (Array.isArray(parsed.beats) ? parsed.beats : [])
    .slice(0, 8)
    .map((b) => ({ act: clip(b.act, 24), summary: clip(b.summary, 300), dialogue: clip(b.dialogue, 200) }))
    .filter((b) => b.summary);

  if (!beats.length) throw new Error('剧本缺少分场内容，请重试');

  const scriptText = [
    `《${clip(parsed.title, 20) || '未命名'}》`,
    `类型：${clip(parsed.style, 40) || '剧情'}｜目标时长：约 ${num(parsed.durationSec, 15, 300, durationSec)} 秒`,
    '',
    `【故事梗概】${clip(parsed.logline, 80)}`,
    '',
    '【角色】',
    ...characters.map((c) => `- ${c.name}（${c.role}）：${c.look}`),
    '',
    '【场景级剧本】',
    ...beats.map((b, i) => {
      const lines = [];
      lines.push(`### 场景${i + 1}｜${b.act}`);
      lines.push(b.summary);
      if (b.dialogue) lines.push(b.dialogue);
      return lines.join('\n');
    }),
  ].join('\n');

  return {
    title: clip(parsed.title, 20) || '未命名短片',
    logline: clip(parsed.logline, 60),
    style: clip(parsed.style, 40),
    durationSec: num(parsed.durationSec, 15, 300, durationSec),
    characters,
    scenes,
    props,
    beats,
    scriptText,
    provider: res?.provider || 'llm',
  };
}

// ---------------------------------------------------------------- 分镜 + 资产
// 分镜提示词来自 dramaRules.buildBoardSystem（对齐 MiniMax Design drama-series：
// 镜头组 ≤15s、逐字台词 + 语速账本、光影/音效/站位、资产锚点三视图模板）

function normalizeAssets(parsed) {
  const pick = (arr, n) =>
    (Array.isArray(arr) ? arr : [])
      .slice(0, n)
      .map((x) => ({ name: clip(x.name, 20), prompt: clip(x.prompt, 800) }))
      .filter((x) => x.name && x.prompt);
  return {
    characters: pick(parsed?.characters, 4),
    scenes: pick(parsed?.scenes, 5),
    props: pick(parsed?.props, 4),
  };
}

function normalizeShots(parsed, { shotCount, durationSec, plan = null }) {
  const rawShots = Array.isArray(parsed?.shots) ? parsed.shots : [];
  if (!rawShots.length) throw new Error('模型没有返回分镜');
  const perShot = Math.max(3, Math.min(15, Math.round(durationSec / Math.max(1, rawShots.length))));
  const base = rawShots.slice(0, MAX_SHOTS).map((s, idx) => {
    const chars = (Array.isArray(s.characters) ? s.characters : [])
      .map((c) => clip(c, 20))
      .filter(Boolean);
    const dialogue = clip(s.dialogue ?? s.dialogueAudio, 400) || '无';
    const sfx = clip(s.sfx, 120);
    const lighting = clip(s.lighting, 120);
    const visual = clip(s.visual, 400);
    const duration = num(s.duration, 3, 15, perShot);
    const shotDraft = {
      id: `shot-${idx + 1}`,
      shotNumber: idx + 1,
      arc: clip(s.arc, 20) || `镜头 ${idx + 1}`,
      scale: clip(s.scale, 12) || '中景',
      camera: clip(s.camera, 60) || '固定机位',
      duration,
      groupTitleRaw: clip(s.groupTitle, 24),
      character: chars.join(' / '),
      characters: chars,
      scene: clip(s.scene, 20),
      props: (Array.isArray(s.props) ? s.props : []).map((p) => clip(p, 20)).filter(Boolean),
      recommendedMode: idx === 0 ? 'ref2va' : 'flf2v',
      visual,
      dialogue,
      lighting,
      sfx,
      space: clip(s.space, 120),
      dialogueAudio: clip(s.dialogueAudio || [sfx, dialogue !== '无' ? dialogue : ''].filter(Boolean).join(' / '), 400),
    };
    // 视频提示词不再让模型写英文套话：优先用模型给的中文提示词，否则按结构化字段规则拼装
    // （真正提交给视频模型的镜组提示词由前端 dramaCompiler 统一编译，保证风格锁/素材绑定一致）
    return {
      ...shotDraft,
      h3Prompt: clip(s.h3Prompt, 1600) || composeShotPrompt(shotDraft, plan),
    };
  });
  const { shots, groups } = applyShotGroups(base);
  // 用大模型给的组名替换默认 arc 组名（每组取该组第一镜的 groupTitle）
  const titleByGroup = new Map();
  base.forEach((s) => {
    if (s.groupTitleRaw && !titleByGroup.has(s.groupId)) titleByGroup.set(s.groupId, s.groupTitleRaw);
  });
  const finalGroups = groups.map((g) => ({ ...g, title: titleByGroup.get(g.id) || g.title }));
  const gmap = new Map(finalGroups.map((g) => [g.id, g]));
  const finalShots = shots.map((s) => {
    const g = gmap.get(s.groupId);
    const { groupTitleRaw, ...rest } = s;
    return { ...rest, groupTitle: g?.title || s.groupTitle, groupDuration: g?.duration || s.duration };
  });
  return { shots: finalShots, groups: finalGroups };
}

export async function storyboardLlm({
  story = '',
  shotCount = 6,
  targetDurationSec = 60,
  llmConfig = null,
  activeSkills = [],
  plan = null,
  styleHint = '',
}) {
  const text = clip(story, 5000);
  if (!text) throw new Error('请先写或粘贴剧本');
  const count = Math.max(3, Math.min(MAX_SHOTS, Number(shotCount) || 6));
  const meta = plan?.meta || {};
  const anchor = plan?.styleAnchor || {};

  const user = [
    meta.mode || meta.era || anchor.mediumLock
      ? `已锁定的制作计划：${JSON.stringify({
          mode: meta.mode,
          subStyle: meta.subStyle,
          era: meta.era,
          region: meta.region,
          aspect: meta.aspect,
          mediumLock: anchor.mediumLock,
          styleBrief: anchor.styleBrief,
          colorPalette: anchor.colorPalette,
          lighting: anchor.lighting,
        })}`
      : '',
    styleHint ? `风格倾向：${styleHint}` : '',
    `剧本：\n${text}`,
    '',
    `目标镜头数约 ${count} 个（允许按台词实算微调，但必须完整覆盖每句台词）；目标成片约 ${targetDurationSec} 秒只作时长偏好参考，实际时长按台词字数 ÷ 语速 + 动作/换气预留实算，不得为凑秒数删改台词。`,
    '请按分镜规范编译镜头组（≤15 秒/组）、逐字台词、光影、音效、站位，并抽出角色/场景/道具资产锚点。只输出 JSON。',
  ]
    .filter(Boolean)
    .join('\n');

  const baseSystem = buildBoardSystem({ styleHint, plan }) + skillsHint(activeSkills);
  const attempts = [
    { system: baseSystem, temperature: 0.5 },
    {
      system: `${baseSystem}\n\n上一次输出不是合法 JSON。本次必须从 { 开始、到 } 结束，不要任何解释文字、不要 markdown 代码块。`,
      temperature: 0.15,
    },
  ];

  let parsed = null;
  let lastErr = null;
  let provider = 'llm';
  for (const attempt of attempts) {
    const res = await chatComplete(llmConfig, {
      system: attempt.system,
      user,
      // 新增字段比旧分镜多（台词/光影/音效/站位/锚点提示词），思考型模型的 reasoning 也要占用同一预算，
      // 按每镜 900 tokens 预留，避免 JSON 在结尾被截断（finish_reason=length）。
      maxTokens: Math.min(18000, 3600 + count * 900),
      temperature: attempt.temperature,
      timeoutMs: 300000,
    });
    provider = res?.provider || provider;
    const jsonText = extractJson(res?.text || '');
    if (!jsonText) {
      lastErr = new Error('模型没有返回 JSON 分镜（可能被截断或写成散文）');
      continue;
    }
    try {
      parsed = JSON.parse(jsonText);
      break;
    } catch (err) {
      lastErr = new Error(`分镜 JSON 解析失败：${err.message}`);
    }
  }
  if (!parsed) throw lastErr || new Error('分镜生成失败');

  const assets = normalizeAssets(parsed.assets);
  const { shots, groups } = normalizeShots(parsed, { shotCount: count, durationSec: targetDurationSec, plan });

  const listed = new Set(assets.characters.map((c) => c.name));
  for (const s of shots) {
    for (const n of s.characters || []) {
      if (!n || listed.has(n)) continue;
      listed.add(n);
      assets.characters.push({
        name: n,
        prompt: `16:9 角色设定图，${n}，左侧 50% 大正脸特写锁身份，右侧 50% 正面/侧面/背面三列全身；中性灰 #7c7c7c 背景，柔和棚拍光；写清年龄、发型、服装轮廓面料颜色与专属记忆点`,
      });
    }
  }

  return {
    title: clip(parsed.title, 20) || '分镜表',
    totalDurationSec: shots.reduce((a, b) => a + b.duration, 0),
    shotCount: shots.length,
    shots,
    clipGroups: groups,
    assets,
    provider,
    mode: 'llm',
  };
}

/** 兜底：大模型不可用时走规则引擎，并从剧本里粗略抽角色名，保证流程不断 */
export async function storyboardFallback({ story = '', shotCount = 6, targetDurationSec = 60, llmConfig = null, activeSkills = [], characters = [] }) {
  const base = await breakdownScript({ story, targetDurationSec, shotCount, llmConfig, activeSkills, characters });
  const names = Array.from(
    new Set(
      base.shots
        .map((s) => String(s.character || '').split(' / ')[0])
        .filter(Boolean)
    )
  ).slice(0, 3);
  const grouped = applyShotGroups(base.shots || []);
  return {
    ...base,
    shots: grouped.shots,
    clipGroups: grouped.groups,
    mode: 'rules',
    assets: {
      characters: names.map((n) => ({
        name: n.split(' · ')[0],
        prompt: `16:9 角色设定图，${n}，左侧 50% 大正脸特写锁身份，右侧 50% 正面/侧面/背面三列全身；中性灰 #7c7c7c 背景，柔和棚拍光，写清年龄、发型、服装材质颜色`,
      })),
      scenes: [],
      props: [],
    },
  };
}

/** 统一入口：大模型优先；失败或镜头数超出单次精细分镜能力时，降级到「大模型紧凑分镜」链路；最后才用规则模板兜底 */
export async function buildStoryboard({ story, shotCount, targetDurationSec, llmConfig, activeSkills, characters = [], plan = null, styleHint = '' }) {
  const want = Math.max(3, Math.min(MAX_SHOTS, Number(shotCount) || 6));
  let fineErr = null;

  // 精细分镜（storyboardLlm）每镜要带 1600 字提示词，超过 12 镜时在本地 57tok/s 引擎上必然截断/超时，
  // 直接走输出更紧凑的 breakdownScript（其内部同样优先调用大模型 planShotsWithLLM，且会抽角色/场景/道具资产）
  if (want <= 12) {
    try {
      return await storyboardLlm({ story, shotCount: want, targetDurationSec, llmConfig, activeSkills, plan, styleHint });
    } catch (err) {
      fineErr = err;
    }
  }

  const plan2 = await breakdownScript({ story, targetDurationSec, shotCount: want, llmConfig, activeSkills, characters });
  if (plan2.mode === 'llm') {
    const grouped = applyShotGroups(plan2.shots || []);
    // 紧凑链路成功：镜头/角色/场景/道具都来自剧本本身（只是英文提示词为模板拼装）
    return {
      title: plan2.title,
      totalDurationSec: plan2.totalDurationSec,
      shotCount: plan2.shotCount,
      shots: grouped.shots,
      clipGroups: grouped.groups,
      assets: plan2.assets || { characters: [], scenes: [], props: [] },
      provider: plan2.provider || '大模型拆解',
      mode: 'llm',
      ...(fineErr
        ? { warning: `精细分镜未完成（${fineErr.message}），已改用大模型紧凑分镜生成 ${plan2.shotCount} 镜` }
        : { warning: `已用大模型紧凑分镜生成 ${plan2.shotCount} 镜（画面/声音由大模型按剧本拆解，英文提示词为模板拼装）` }),
    };
  }
  const grouped2 = applyShotGroups(plan2.shots || []);

  // 大模型完全不可用：规则模板兜底（角色只取角色库，库空显示「主角」，不再硬编码演示角色）
  return {
    ...plan2,
    shots: grouped2.shots,
    clipGroups: grouped2.groups,
    mode: 'rules',
    warning: `大模型分镜失败，已用规则模板兜底（角色取自角色库，库空则显示「主角」）：${(fineErr || new Error(plan2.warning || '未知错误')).message}`,
  };
}
