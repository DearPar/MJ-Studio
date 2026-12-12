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

const MAX_SHOTS = 12;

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
const SCRIPT_SYSTEM = `你是短片/漫剧的编剧。根据用户给出的一句话梗概或素材，写一份可直接开拍的短剧本，并输出**严格 JSON**（不要 markdown 代码块、不要解释）。

JSON 结构：
{
  "title": "不超过 12 个字的片名",
  "logline": "一句话故事核心（30 字内）",
  "style": "整体影调与类型，如 冷蓝赛博/暖调日常/水墨国风",
  "durationSec": 总时长（数字，秒，贴合用户要求）,
  "characters": [{"name":"角色名（简短）","look":"外形与服装的一句话描述（可视觉化）","role":"主角/配角/反派"}],
  "scenes": [{"name":"场景名（简短）","look":"场景的一句视觉描述（光线、时间、材质）"}],
  "props": [{"name":"关键道具名","look":"道具的一句视觉描述"}],
  "beats": [{"act":"分场标题","summary":"这一场发生什么（1~2 句，含人物动作与冲突）","dialogue":"该场关键台词，可为空字符串"}]
}

要求：
- characters 1~3 个，scenes 1~4 个，props 0~3 个；beats 3~8 场，按时间顺序推进，冲突逐场升级。
- 所有 look 描述必须"可视化"（写清年龄、发型、服装材质、颜色、光线），这些会直接拿去生图，所以要具体。
- 不要写镜头语言（景别/运镜），那是下一步分镜的事；这里只写故事与场面。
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
    clip(parsed.logline, 60),
    '',
    ...beats.map((b, i) => `${i + 1}. ${b.act}\n${b.summary}${b.dialogue ? `\n台词：${b.dialogue}` : ''}`),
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
const BOARD_SYSTEM = `你是分镜师 + 美术指导。把给定的剧本拆成可拍的分镜表，并抽出需要先做的**资产图**（角色定妆、场景、道具），输出**严格 JSON**。

JSON 结构：
{
  "title": "片名（沿用剧本）",
  "assets": {
    "characters": [{"name":"角色名","prompt":"英文或中文的生图提示词：单人定妆照，正面/四分之三侧，中性背景，写清年龄发型服装材质颜色光线"}],
    "scenes": [{"name":"场景名","prompt":"场景空镜的生图提示词：时间、光线、材质、氛围、镜头焦段"}],
    "props": [{"name":"道具名","prompt":"道具特写的生图提示词：材质、磨损、光源"}]
  },
  "shots": [
    {
      "shotNumber": 1,
      "arc": "本镜在全片中的作用（4~8 字，如 开场定调/人物登场/情绪对峙/高潮转折）",
      "scale": "景别（大远景/远景/全景/中景/中近景/近景/特写/大特写 之一）",
      "camera": "运镜（固定机位/缓慢推近/横移跟拍/手持跟随/升降/环绕/俯冲 等，可加一句运动描述）",
      "duration": 5,
      "characters": ["出现在本镜的角色名（必须来自 assets.characters）"],
      "scene": "本镜场景名（必须来自 assets.scenes）",
      "props": ["本镜出现的道具名（来自 assets.props，可空）"],
      "visual": "这一镜的画面内容：谁、在哪、做什么、什么情绪（中文，1~2 句）",
      "dialogueAudio": "本镜的声音设计：环境音、拟音、台词、配乐走向（中文一句）",
      "h3Prompt": "可直接投喂视频模型的提示词（英文，不超过 110 词），三段式：[Shot 1] 景别+运镜+画面+光线+质感；[Shot 2] 明确切点时间戳+更近机位；overall_soundscape 与 non_diegetic_music 各一小句。有角色时写 Maintain the exact facial features, hairstyle, and wardrobe of <Picture 1>（角色名）"
    }
  ]
}

要求：
- shots 数量 = 用户要求，duration 每镜 3~15 秒整数，合计接近目标时长。
- 景别与运镜要**成对变化**：相邻两镜不要同景别同机位；首镜建立空间，末镜收束情绪。
- 每镜只能引用 assets 里已列出的名字，不要新造。
- 资产要覆盖全片出现的角色/场景/道具，不要遗漏主角或主场景。
- 只输出 JSON。`;

function normalizeAssets(parsed) {
  const pick = (arr, n) =>
    (Array.isArray(arr) ? arr : [])
      .slice(0, n)
      .map((x) => ({ name: clip(x.name, 20), prompt: clip(x.prompt, 400) }))
      .filter((x) => x.name && x.prompt);
  return {
    characters: pick(parsed?.characters, 4),
    scenes: pick(parsed?.scenes, 5),
    props: pick(parsed?.props, 4),
  };
}

function normalizeShots(parsed, { shotCount, durationSec }) {
  const rawShots = Array.isArray(parsed?.shots) ? parsed.shots : [];
  if (!rawShots.length) throw new Error('模型没有返回分镜');
  const perShot = Math.max(3, Math.min(15, Math.round(durationSec / Math.max(1, rawShots.length))));
  return rawShots.slice(0, MAX_SHOTS).map((s, idx) => ({
    id: `shot-${idx + 1}`,
    shotNumber: idx + 1,
    arc: clip(s.arc, 20) || `镜头 ${idx + 1}`,
    scale: clip(s.scale, 12) || '中景',
    camera: clip(s.camera, 60) || '固定机位',
    duration: num(s.duration, 3, 15, perShot),
    character: (Array.isArray(s.characters) ? s.characters : []).map((c) => clip(c, 20)).join(' / '),
    characters: (Array.isArray(s.characters) ? s.characters : []).map((c) => clip(c, 20)).filter(Boolean),
    scene: clip(s.scene, 20),
    props: (Array.isArray(s.props) ? s.props : []).map((p) => clip(p, 20)).filter(Boolean),
    recommendedMode: idx === 0 ? 'ref2va' : 'flf2v',
    visual: clip(s.visual, 400),
    dialogueAudio: clip(s.dialogueAudio, 300),
    h3Prompt: clip(s.h3Prompt, 1600),
  }));
}

export async function storyboardLlm({
  story = '',
  shotCount = 6,
  targetDurationSec = 60,
  llmConfig = null,
  activeSkills = [],
}) {
  const text = clip(story, 4000);
  if (!text) throw new Error('请先写或粘贴剧本');
  const count = Math.max(3, Math.min(MAX_SHOTS, Number(shotCount) || 6));

  const user = [
    `剧本：\n${text}`,
    '',
    `请拆 ${count} 个镜头，总时长约 ${targetDurationSec} 秒，并抽出资产清单。只输出 JSON。`,
  ].join('\n');

  const baseSystem = BOARD_SYSTEM + skillsHint(activeSkills);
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
      maxTokens: 4000,
      temperature: attempt.temperature,
      timeoutMs: 150000,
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
  const shots = normalizeShots(parsed, { shotCount: count, durationSec: targetDurationSec });

  return {
    title: clip(parsed.title, 20) || '分镜表',
    totalDurationSec: shots.reduce((a, b) => a + b.duration, 0),
    shotCount: shots.length,
    shots,
    assets,
    provider,
    mode: 'llm',
  };
}

/** 兜底：大模型不可用时走规则引擎，并从剧本里粗略抽角色名，保证流程不断 */
export async function storyboardFallback({ story = '', shotCount = 6, targetDurationSec = 60, llmConfig = null, activeSkills = [] }) {
  const base = await breakdownScript({ story, targetDurationSec, shotCount, llmConfig, activeSkills });
  const names = Array.from(
    new Set(
      base.shots
        .map((s) => String(s.character || '').split(' / ')[0])
        .filter(Boolean)
    )
  ).slice(0, 3);
  return {
    ...base,
    mode: 'rules',
    assets: {
      characters: names.map((n) => ({
        name: n.split(' · ')[0],
        prompt: `电影定妆照，${n}，四分之三侧脸，中性灰背景，柔和轮廓光，35mm，清晰五官与服装材质`,
      })),
      scenes: [],
      props: [],
    },
  };
}

/** 统一入口：大模型优先，失败回落规则引擎（并透传失败原因，便于前端提示） */
export async function buildStoryboard({ story, shotCount, targetDurationSec, llmConfig, activeSkills }) {
  try {
    const llm = await storyboardLlm({ story, shotCount, targetDurationSec, llmConfig, activeSkills });
    return llm;
  } catch (err) {
    const fallback = await storyboardFallback({ story, shotCount, targetDurationSec, llmConfig, activeSkills });
    return { ...fallback, warning: `大模型分镜失败，已用规则引擎兜底：${err.message}` };
  }
}
