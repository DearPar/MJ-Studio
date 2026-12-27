/**
 * Script breakdown, prompt enhancement, ZH<->EN optimization, and Creation Agent action engine.
 * Automatically leverages local Ollama (if running on 127.0.0.1:11434) and falls back cleanly
 * to a deterministic cinematic MiniMax H3 storyboard planner so every action works offline reliably.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chatComplete } from './llmClient.js';
import { localVlm } from './localVlmService.js';
import { STUDIO_CONFIG } from './config.js';
import { getAgentRole } from './agents.js';
import { orchestrateAgent } from './agentOrchestrator.js';

const execFileAsync = promisify(execFile);
const PYTHON_EXE = STUDIO_CONFIG.pythonExe;

const SHOT_SCALES = ['远景 Establishing', '全景 Wide', '中景 Medium', '中近景 Medium Close-Up', '特写 Close-Up', '推轨跟拍 Tracking'];
const CAMERA_MOVES = [
  '缓慢推镜 Slow Push-In',
  '横移跟拍 Lateral Tracking',
  '低机位仰拍 Low-Angle Hero',
  '环绕运镜 Orbit 45°',
  '手持呼吸感 Handheld Subtle',
  '拉远收束 Slow Pull-Out',
];

async function tryOllamaChat(systemPrompt, userPrompt) {
  try {
    const tagsRes = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1200) });
    if (!tagsRes.ok) return null;
    const tags = await tagsRes.json();
    const model = tags?.models?.[0]?.name;
    if (!model) return null;

    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        keep_alive: 0, // Immediately unload from VRAM so MiniMax H3 keeps 16GB clean!
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return { text: data?.message?.content || '', provider: `Ollama (${model})` };
  } catch {
    return null;
  }
}

const LOCAL_LLM_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:\d+)?/i;

async function tryCustomLlmChat(llmConfig, systemPrompt, userPrompt) {
  const keyOk = Boolean(llmConfig?.apiKey) || LOCAL_LLM_URL_RE.test(llmConfig?.baseUrl || '');
  if (!llmConfig?.enabled || !llmConfig?.baseUrl || !keyOk || !llmConfig?.model) {
    return null;
  }
  try {
    // 协议由 llmClient 自动判定：OpenAI (/chat/completions) 或 Anthropic (/v1/messages)
    const r = await chatComplete(llmConfig, {
      system: systemPrompt,
      user: userPrompt,
      timeoutMs: 45000,
    });
    return { text: r.text, provider: r.provider, protocol: r.protocol };
  } catch {
    return null;
  }
}

export async function callConfiguredLLM(llmConfig, systemPrompt, userPrompt) {
  const custom = await tryCustomLlmChat(llmConfig, systemPrompt, userPrompt);
  if (custom) return custom;
  const ollama = await tryOllamaChat(systemPrompt, userPrompt);
  if (ollama) return ollama;
  // Local RTX 4080 SUPER Qwen2.5-VL-3B-Instruct offline semantic engine (zero cloud API needed!)
  try {
    const vlmText = await localVlm.chatText(systemPrompt, userPrompt, { maxTokens: 512 });
    if (vlmText?.text) return vlmText;
  } catch {
    // Graceful fallback to deterministic cinematic rule engine
  }
  return null;
}

export async function testLlmConnection(llmConfig) {
  const t0 = Date.now();
  const keyOk = Boolean(llmConfig?.apiKey) || LOCAL_LLM_URL_RE.test(llmConfig?.baseUrl || '');
  if (llmConfig?.enabled && llmConfig?.baseUrl && keyOk && llmConfig?.model) {
    try {
      const r = await chatComplete(llmConfig, {
        user: '请回复：连接成功',
        maxTokens: 256,
        timeoutMs: 20000,
      });
      return {
        ok: true,
        provider: r.provider,
        protocol: r.protocol,
        latencyMs: Date.now() - t0,
        sampleReply: String(r.text).trim().slice(0, 80),
      };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, error: err.message };
    }
  }
  const ollama = await tryOllamaChat('Reply briefly in Chinese.', '测试连接，请回复连接成功');
  if (ollama?.text) {
    return { ok: true, provider: ollama.provider, latencyMs: Date.now() - t0, sampleReply: ollama.text.slice(0, 80) };
  }
  return {
    ok: false,
    latencyMs: Date.now() - t0,
    error: '未启用自定义大模型 API，且本机 Ollama (11434) 未运行。填入 Base URL + API Key + Model 即可连接满血大模型。',
  };
}

/** 从模型输出里抠出第一个完整 JSON 对象（容忍前后多余文字或代码块） */
function extractJsonObject(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  if (start < 0) return '';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i];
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
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return '';
}

const clampShotSec = (value, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(3, Math.min(15, Math.round(n)));
};

/**
 * 用大模型做真实拆解：镜头的画面/声音、以及从故事里抽出的角色/场景/道具资产。
 * 之前这里是纯规则模板，角色写死成「林夏 / 陈默」，所以资产永远是默认的。
 */
async function planShotsWithLLM({ story, resolvedCount, perShotSec, llmConfig }) {
  const base = String(llmConfig?.baseUrl || '');
  const keyOk = Boolean(llmConfig?.apiKey) || /127\.0\.0\.1|localhost/.test(base);
  if (!llmConfig?.enabled || !base || !llmConfig?.model || !keyOk) return null;
  if (process.env.STUDIO_AGENT_MODE === 'rules') return null;

  const system = [
    '你是电影分镜导演兼美术指导。把用户的故事拆成分镜，并从故事里抽取可复用的角色/场景/道具资产。',
    '严格只输出一个 JSON 对象，不要解释，不要 markdown 代码块。',
    'schema:',
    '{"title":"片名(≤14字)",',
    ' "assets":{"characters":[{"name":"角色本名","prompt":"生成该角色定妆图的中文提示词，含年龄/外貌/服装/气质"}],',
    '           "scenes":[{"name":"场景名","prompt":"生成场景图的中文提示词"}],',
    '           "props":[{"name":"道具名","prompt":"生成道具图的中文提示词"}]},',
    ' "shots":[{"arc":"叙事功能","scale":"景别","camera":"运镜","duration":8,',
    '           "characters":["角色名"],"scene":"场景名","props":["道具名"],',
    '           "visual":"这一镜画面内容 + 人物动作与表情（谁/在哪/做什么/**当前情绪对应的面部表情与肢体动作**，禁止只写站位）",',
    '           "dialogue":"逐字台词，格式「角色：台词」，多句换行，无则写无",',
    '           "lighting":"光线方向+色温+时段+叙事功能","sfx":"环境/动作/空间音效","space":"角色位置/面向/距离",',
    '           "audio":"环境音/台词/配乐"}]}',
    '要求：',
    '- 表演优先：visual 必须写清人物面部表情（眼神/眉/嘴角随情绪变化）与连续肢体动作（手势/头部微动/重心变化），禁止"站立不动/面无表情"；camera 必须是真实运镜，禁止全部写固定机位。',
    `- 镜头必须正好 ${resolvedCount} 个，每镜时长约 ${perShotSec} 秒（3~15 秒），相邻镜头累计不超过 15 秒可组成一个视频镜组。`,
    '- 台词必须逐字保留剧本原文，不得改写、删减或压缩语速；每镜时长要能容纳台词（约 3.5 字/秒）加 1 秒动作/换气。',
    '- assets 必须从故事里真实抽取，不要照搬示例，也不要出现与故事无关的人名。',
    '- 每个角色/场景/道具都必须在至少一个镜头里被用到；没有的道具就留空数组。',
    '- characters.name 用故事里的本名，不要加「· 职业」这类后缀。',
    '- 全部使用中文。',
  ].join('\n');

  const user = `故事/剧本：\n${story}\n\n镜头数：${resolvedCount}，单镜时长约 ${perShotSec} 秒。`;

  try {
    const res = await chatComplete(llmConfig, {
      system,
      user,
      // 24 镜的 JSON（镜头 + 资产 + 画面/声音）体量很大，token 预算随镜头数增长，否则会被截断后误判失败
      maxTokens: Math.min(18000, 3600 + resolvedCount * 900),
      temperature: 0.4,
      timeoutMs: 300000,
    });
    const json = extractJsonObject(res?.text);
    if (!json) return null;
    const plan = JSON.parse(json);
    if (!Array.isArray(plan?.shots) || plan.shots.length === 0) return null;
    return plan;
  } catch {
    return null;
  }
}

/** 把 LLM 计划落成与规则引擎一致的镜头结构（含 MiniMax H3 三段式提示词） */
function buildFromPlan(plan, { resolvedCount, perShotSec }) {
  const norm = (arr, limit = 8) =>
    (Array.isArray(arr) ? arr : [])
      .map((a) => ({ name: String(a?.name || '').trim(), prompt: String(a?.prompt || '').trim() }))
      .filter((a) => a.name)
      .slice(0, limit);

  const assets = {
    characters: norm(plan?.assets?.characters),
    scenes: norm(plan?.assets?.scenes, 6),
    props: norm(plan?.assets?.props),
  };
  // 镜头里出现但资产清单漏列的角色，自动补进 assets（否则后续无法生成定妆图做参考）
  const listedChars = new Set(assets.characters.map((c) => c.name));
  for (const s of plan.shots || []) {
    for (const raw of Array.isArray(s?.characters) ? s.characters : []) {
      const name = String(raw || '').trim();
      if (!name || listedChars.has(name)) continue;
      listedChars.add(name);
      assets.characters.push({
        name,
        prompt: `电影定妆照，${name}，四分之三侧脸，中性灰背景，柔和轮廓光，35mm，清晰五官与服装材质`,
      });
    }
  }

  const fallbackChar = assets.characters[0]?.name || '主角';
  const shots = (plan.shots || []).slice(0, resolvedCount).map((s, i) => {
    const scale = String(s?.scale || SHOT_SCALES[i % SHOT_SCALES.length]);
    const camera = String(s?.camera || CAMERA_MOVES[i % CAMERA_MOVES.length]);
    const duration = clampShotSec(s?.duration, perShotSec);
    const chars = (Array.isArray(s?.characters) ? s.characters : [])
      .map((x) => String(x || '').trim())
      .filter(Boolean);
    const lead = chars[0] || fallbackChar;
    const visual = String(s?.visual || '').trim() || '画面待补充';
    const audio = String(s?.audio || '').trim() || '自然空间环境音，情绪随镜头递进';

    const cutAt = Math.max(1.5, Number((duration * 0.48).toFixed(1)));
    const cutTs = `00:${String(Math.floor(cutAt)).padStart(2, '0')}.${String(Math.round((cutAt - Math.floor(cutAt)) * 1000)).padStart(3, '0')}`;
    const h3Prompt = [
      'integrated_multimodal_description:',
      `[Shot 1] 35mm live-action cinema photography, natural volumetric lighting, ${scale}, ${camera}. ${visual}. Maintain the exact facial features, hairstyle, and wardrobe of <Picture 1> (${lead}) with clear optical focus. The character performs continuous body motion and a clear emotional facial expression (eyes, brows, mouth change with the emotion); no static pose, no frozen frame.`,
      `[Shot 2] At ${cutTs}, the camera cuts to a closer angle capturing expressive eyes, natural movement, and crisp tactile detail.`,
      `overall_soundscape: ${audio}.`,
      'non_diegetic_music: Subtle atmospheric cinematic score matching the scene mood.',
    ].join('\n');

    return {
      id: `shot-${i + 1}`,
      shotNumber: i + 1,
      arc: String(s?.arc || '叙事推进'),
      scale,
      camera,
      duration,
      character: chars.join(' / ') || lead,
      characters: chars.length ? chars : [lead],
      scene: String(s?.scene || ''),
      props: (Array.isArray(s?.props) ? s.props : []).map((x) => String(x || '').trim()).filter(Boolean),
      recommendedMode: i === 0 ? 'ref2va' : i % 2 === 1 ? 'flf2v' : 'ref2va',
      visual,
      dialogue: String(s?.dialogue || '').trim() || '无',
      lighting: String(s?.lighting || '').trim() || '自然电影光，主体受光清晰',
      sfx: String(s?.sfx || '').trim() || '环境空间氛围音与自然拟音',
      space: String(s?.space || '').trim(),
      dialogueAudio: audio,
      h3Prompt,
    };
  });

  return {
    title: String(plan?.title || '未命名短片').slice(0, 16),
    totalDurationSec: shots.reduce((acc, s) => acc + s.duration, 0),
    shotCount: shots.length,
    provider: '大模型拆解',
    mode: 'llm',
    shots,
    assets,
  };
}

export async function breakdownScript({ story = '', targetDurationSec = 60, shotCount, characters = [], llmConfig = null, activeSkills = [] }) {
  const rawInput = story.trim() || '一个关于勇气与重逢的短片：清晨的旧城巷口，主角发现一封迟到多年的信，踏上了寻找故人的路。';
  // Strip command prefixes like "帮我写一个1分钟..." to extract the pure creative theme
  const theme = rawInput
    .replace(/^(请|帮我|给我|我想|需要)?(写|生成|做|创作)?(一个|一部|一段)?(\d+\s*(分钟|分|秒))?(的)?/g, '')
    .replace(/(长视频|短片|微电影)?(剧本|分镜)?(并|然后)?(搭建|搭|生成)?(画布)?(流水线|工作流)?$/g, '')
    .trim() || '赛博雨夜都市';

  const resolvedCount = Math.max(3, Math.min(24, Number(shotCount) || Math.round(Number(targetDurationSec || 60) / 5)));
  const perShotSec = Math.max(5, Math.min(15, Math.round(Number(targetDurationSec || resolvedCount * 5) / resolvedCount)));

  // 优先让大模型做真实拆解：镜头内容按故事走，资产也从故事里抽；失败才退回下面的规则模板
  const llmPlan = await planShotsWithLLM({ story: rawInput, resolvedCount, perShotSec, llmConfig });
  if (llmPlan) return buildFromPlan(llmPlan, { resolvedCount, perShotSec });

  const isGuofeng = /古风|仙侠|水墨|江湖|剑|武侠|长安|东方/i.test(rawInput);
  const isScifi = /科幻|太空|星际|飞船|火星|机甲/i.test(rawInput);

  const sceneBank = isGuofeng
    ? [
        '晨雾缭绕的青瓦飞檐与墨色远山在云海中徐徐展开，红绸旌旗随山风轻扬',
        '主角立于古桥石栏旁，衣袂翻飞，回头凝望雾气深处若隐若现的灯火',
        '特写腰间长剑与古玉佩饰，露珠顺着剑鞘滑落，光影在金属纹理间流动',
        '竹林小径急行跟拍，落叶卷起气流，脚步踏碎石板积水激起细微水花',
        '古旧藏经阁木门推开，一束金色斜阳穿透尘埃，案几上的卷轴缓缓展平',
        '双人庭院对峙中景，风声骤紧，衣摆与灯笼同步摇曳，情绪张力拉满',
        '高空俯冲升格镜头，剑气掠过水面泛起涟漪，水墨烟雾与朝阳交织',
        '晚霞映照宁静湖面，主角收剑远眺天际，镜头缓慢拉远留下诗意余韵',
      ]
    : isScifi
      ? [
          '轨道空间站外景大远景，深空星云与蓝色行星弧线在舷窗外缓缓旋转',
          '宇航员穿过金属反光的冷蓝走廊，面罩倒映着闪烁的全息导航数据',
          '控制台特写，指尖划过发光星图，警报红光与冷白照明交替闪烁',
          '失重舱内平滑跟拍，悬浮工具随惯性漂移，推进器点亮深邃舷窗',
          '行星表面尘暴前哨站全景，探照灯刺破漫天沙雾照亮着陆支架',
          '双人在观察穹顶前对话，玻璃外极光掠过苍穹，光影落在面部轮廓',
          '引擎点火推进高潮镜头，尾焰照亮冰原峡谷，机身震颤极具临场感',
          '飞船驶入黎明轨道，阳光越过行星边缘，舱内恢复静谧祥和',
        ]
      : [
          `雨后霓虹倒映在「${theme}」潮湿街道，高架轻轨穿过薄雾划出青橙光轨`,
          `主角在霓虹雨巷中停步回头，雨水顺着防雨风衣帽檐滴落，眼神冷静锐利`,
          `特写主角手中泛着微光的胶片记忆盒，霓虹折射在金属表面细节清晰`,
          `横移跟拍主角快速穿过拥挤旧城夜市，雨伞光影交错，追兵身影隐现`,
          `推开旧档案室铁门，暖钨丝台灯照亮满墙胶片卷轴与修复师工作台`,
          `双人隔桌对视中近景，窗外雨滴滑落玻璃，光影对比强烈，气氛紧绷`,
          `天台雨幕高潮跃起镜头，城市天际线巨幕霓虹在身后闪烁，水花四溅`,
          `破晓微光照亮云层与屋顶，主角望向逐渐苏醒的城市，镜头缓慢拉远收尾`,
        ];

  const userBeats = rawInput.length > 35
    ? rawInput.split(/[\n。！？!?]+/).map((s) => s.trim()).filter((s) => s.length >= 10 && !/^帮我|^请帮/.test(s))
    : [];

  // 角色只来自角色库；库为空时用中性占位「主角」，绝不回落到演示角色（林夏/陈默）
  const charFullNames = characters.length ? characters.map((c) => String(c.name || '').trim()).filter(Boolean) : ['主角'];
  const charNames = charFullNames.map((n) => n.split(' · ')[0].trim()).filter(Boolean);

  const arcLabels = ['开场定调', '人物登场', '道具特写', '雨巷推进', '密室揭示', '情绪对峙', '高潮转折', '黎明余韵'];

  const shots = [];
  for (let i = 0; i < resolvedCount; i++) {
    const beat = userBeats[i] || sceneBank[i % sceneBank.length];
    const arc = arcLabels[Math.min(arcLabels.length - 1, Math.floor((i / resolvedCount) * arcLabels.length))];
    const scale = SHOT_SCALES[i % SHOT_SCALES.length];
    const camera = CAMERA_MOVES[i % CAMERA_MOVES.length];
    const boundChar = charNames[i % charNames.length];
    const mode = i === 0 ? 'ref2va' : i % 2 === 1 ? 'flf2v' : 'ref2va';

    const visualPrompt = `[镜头 ${i + 1} · ${arc}] ${scale}，${camera}。${beat}。主体保持与 <Picture 1> (${boundChar}) 高度一致，35mm 变形宽银幕电影质感。`;
    const audioDesc =
      i === 0
        ? '空间雨声与城市低频氛围铺底，电影弦乐轻柔渐入'
        : i === resolvedCount - 1
          ? '克制钢琴与弦乐尾奏渐弱，清晨微风与远方城市苏醒环境音'
          : `同步环境音效、脚步与材质拟音，情绪递进配乐；角色台词自然贴合口型`;

    const cutAt = Math.max(1.5, Number((perShotSec * 0.48).toFixed(1)));
    const cutTs = `00:${String(Math.floor(cutAt)).padStart(2, '0')}.${String(Math.round((cutAt - Math.floor(cutAt)) * 1000)).padStart(3, '0')}`;
    const fullH3Prompt = [
      'integrated_multimodal_description:',
      `[Shot 1] 35mm live-action cinema photography, natural volumetric lighting, ${scale}, ${camera}. ${beat}. Maintain the exact facial features, hairstyle, and wardrobe of <Picture 1> (${boundChar}) with clear optical focus.`,
      `[Shot 2] At ${cutTs}, the camera cuts to a closer angle capturing expressive eyes, natural movement, and crisp tactile detail.`,
      `overall_soundscape: ${audioDesc}.`,
      'non_diegetic_music: Subtle atmospheric cinematic score matching the scene mood.',
    ].join('\n');

    shots.push({
      id: `shot-${i + 1}`,
      shotNumber: i + 1,
      arc,
      scale,
      camera,
      duration: perShotSec,
      character: boundChar,
      characters: [boundChar],
      scene: '',
      props: [],
      recommendedMode: mode,
      visual: visualPrompt,
      dialogueAudio: audioDesc,
      h3Prompt: fullH3Prompt,
    });
  }

  return {
    title: `${theme.slice(0, 14)} · 长视频`,
    totalDurationSec: shots.reduce((acc, s) => acc + s.duration, 0),
    shotCount: shots.length,
    provider: '本地电影分镜规则引擎',
    mode: 'rules',
    warning: '当前用规则模板拆解（大模型不可用）。角色取自角色库（库为空时用「主角」占位，不会自动套用演示角色）；请确认设置里的大模型可用后重新「AI 拆解分镜」。',
    shots,
    // 规则模式也给出资产，避免前端拿到空清单只能回退到资产库默认角色
    assets: {
      characters: charFullNames.map((n) => ({
        name: n.split(' · ')[0].trim(),
        prompt: `电影级角色定妆照：${n.replace(/ · /g, '，')}。35mm 实拍质感，中性灰背景，柔和主光，清晰面部结构与服装材质。`,
      })),
      scenes: [],
      props: [],
    },
  };
}

export async function enhancePrompt({
  prompt = '',
  kind = 'video',
  presets = {},
  duration = 5,
  llmConfig = null,
  activeSkills = [],
  agentDirective = '',
}) {
  const base = prompt.trim() || '雨后黄昏的城市天台，主角回头望向霓虹天际线';
  const styleTags = Object.entries(presets || {})
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}: ${v}`)
    .join('，');
  const skillHints = (activeSkills || [])
    .map((s) => `[Skill: ${s.name}] ${s.promptPrefix || ''} ${s.promptSuffix || ''} ${s.body || ''}`.trim())
    .join('\n');

  const cutAt = Math.min(Math.max(2.0, Number((duration * 0.48).toFixed(1))), Math.max(2.0, duration - 1.5));
  const cutStamp = `00:${String(Math.floor(cutAt)).padStart(2, '0')}.${String(Math.round((cutAt - Math.floor(cutAt)) * 1000)).padStart(3, '0')}`;

  const llmPrompt =
    kind === 'image'
      ? `You are a photographic prompt director for MOSS-Image / MiniMax H3 Image. Rewrite the user's idea into ONE vivid, razor-sharp positive photographic prompt (80-140 words, matching the user's language) covering subject, wardrobe texture, lighting, lens bokeh, and atmosphere. Reply ONLY with the clean prompt.`
      : `You are a MiniMax H3 film director prompt writer. Write ONLY positive visual and audio descriptions (MiniMax H3 runs at CFG=1, so use positive wording only). Rewrite the user's idea into MiniMax H3's official 3-section format (${duration}s total, matching the user's language, 100-180 words):
integrated_multimodal_description:
[Shot 1] <Concrete scene, lighting, character movement, and exact camera motion>
[Shot 2] At ${cutStamp}, the camera cuts to <contrasting tighter angle with sharp facial expression and follow-through motion>
overall_soundscape: <1-3 crisp sentences of concrete ambient sound and material impact Foley>
non_diegetic_music: <concrete music description or N/A>
Keep all <Picture 1>, <Picture 2>, <Audio 1> tags intact if present. Reply ONLY with the prompt starting with "integrated_multimodal_description:".`;

  const llm = await callConfiguredLLM(
    llmConfig,
    `${llmPrompt}${skillHints ? `\n\nApply these active Skill rules:\n${skillHints}` : ''}${
      agentDirective ? `\n\nRole directive (follow strictly):\n${agentDirective}` : ''
    }`,
    `Target: ${kind} (${duration}s)${styleTags ? `, Style: ${styleTags}` : ''}\nIdea: ${base}`
  );
  if (llm?.text) {
    const cleaned = llm.text.trim();
    if (kind !== 'video' || (/integrated_multimodal_description\s*:/i.test(cleaned) && !/Concrete\s+scene|forbid|NO\s+standing/i.test(cleaned))) {
      return { enhanced: cleaned, provider: llm.provider };
    }
  }

  if (kind === 'image') {
    const enhanced = `${base}。电影级实拍剧照质感，35mm 变形镜头浅景深，柔和电影级主光与青橙冷暖轮廓光，皮肤纹理与服装材质高度清晰锐利${styleTags ? `，视觉设定（${styleTags}）` : ''}。`;
    return { enhanced, provider: '本地 MiniMax H3 提示词精修器' };
  }

  const enhanced = [
    'integrated_multimodal_description:',
    `[Shot 1] 35mm 电影实拍质感，自然方向性轮廓光与清晰面部焦点${styleTags ? `（${styleTags}）` : ''}。${base}。镜头平滑横移跟拍，完整呈现人物步法与自然肢体动态。`,
    `[Shot 2] At ${cutStamp}, the camera cuts to 手持中近景特写，清晰捕捉人物眼神、面部神情与衣料动态细节。`,
    'overall_soundscape: 真实空间环境底噪、清晰脚步与材质接触拟音，随镜头切换精准对齐。',
    'non_diegetic_music: N/A',
  ].join('\n');
  return { enhanced, provider: '本地 MiniMax H3 官方三段式提示词精修器' };
}

export async function translatePrompt({ prompt = '', llmConfig = null }) {
  const text = prompt.trim();
  if (!text) return { translated: '', direction: 'none' };

  const isChinese = /[\u4e00-\u9fa5]/.test(text);
  const llm = await callConfiguredLLM(
    llmConfig,
    isChinese
      ? 'Translate this Chinese film prompt into vivid, natural English optimized for MiniMax H3 video generation (preserve <Picture N> tags and [0s-5s] timestamps). Output only the translation.'
      : 'Translate this English film prompt into natural, vivid cinematic Chinese (preserve <Picture N> tags and [0s-5s] timestamps). Output only the translation.',
    text
  );
  if (llm?.text) {
    return { translated: llm.text.trim(), direction: isChinese ? 'zh->en' : 'en->zh', provider: llm.provider };
  }

  if (isChinese) {
    const dict = [
      ['赛博朋克', 'cyberpunk'],
      ['霓虹', 'neon'],
      ['雨夜', 'rainy night'],
      ['特写', 'close-up shot'],
      ['全景', 'wide establishing shot'],
      ['中景', 'medium shot'],
      ['推镜', 'slow camera push-in'],
      ['拉镜', 'slow pull-out'],
      ['电影级', 'cinematic live-action film look'],
      ['浅景深', 'shallow depth of field'],
      ['慢动作', 'subtle slow motion'],
      ['环境音', 'natural spatial ambience'],
      ['配乐', 'cinematic score'],
      ['无字幕', 'no subtitles'],
      ['无水印', 'no watermarks'],
    ];
    let adapted = text;
    const matchedEn = [];
    for (const [zh, en] of dict) {
      if (adapted.includes(zh)) matchedEn.push(en);
    }
    const bilingual = `Cinematic MiniMax H3 prompt (${matchedEn.length ? matchedEn.join(', ') : 'live-action film, 35mm anamorphic lens, natural motion, native 32kHz stereo audio'}): ${text}`;
    return { translated: bilingual, direction: 'zh->en-hybrid', provider: '本地双语提示词结构化引擎（Qwen3-VL 原生支持中英双语）' };
  }

  return {
    translated: `【中文导演注释】电影级实拍画面，保持自然光影与连贯运镜，原生 32kHz 立体声音画同步。\n${text}`,
    direction: 'en->zh-hybrid',
    provider: '本地双语提示词结构化引擎',
  };
}

export async function reversePromptFromImage({ imagePath, llmConfig = null, targetKind = 'video' }) {
  if (!imagePath || !fs.existsSync(imagePath)) {
    throw new Error('未找到参考图片文件，请先上传或生成参考图片');
  }
  const ext = path.extname(imagePath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const dataUri = `data:${mime};base64,${b64}`;

  const sysInstruction =
    targetKind === 'image'
      ? 'You are an expert visual director. Analyze this image in vivid detail and write a concise, production-ready Chinese + English cinematic image generation prompt (subject, clothing, pose, lighting, lens, color palette, composition, mood). Output ONLY the prompt.'
      : 'You are a MiniMax H3 film director. Analyze this reference image and write a vivid, production-ready Chinese + English cinematic video prompt suitable for Image-to-Video (describe exact subject, lighting, environment, natural camera movement, and fitting 32kHz spatial ambient sound). Output ONLY the prompt.';

  // 1. Try user-configured OpenAI-compatible Vision API (GPT-4o / Qwen-VL / Gemini / SiliconFlow / MiniMax)
  if (llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.apiKey && llmConfig?.model) {
    const base = String(llmConfig.baseUrl).replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: llmConfig.model,
          temperature: 0.4,
          messages: [
            { role: 'system', content: sysInstruction },
            {
              role: 'user',
              content: [
                { type: 'text', text: '请详细反推这张画面的摄影提示词：' },
                { type: 'image_url', image_url: { url: dataUri } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text && String(text).trim().length > 10) {
          return {
            prompt: String(text).trim(),
            provider: `${llmConfig.providerName || 'Vision LLM'} (${llmConfig.model})`,
            usedVisionModel: true,
          };
        }
      }
    } catch {
      // fall through to Ollama or local inspector
    }
  }

  // 2. Try local Ollama Vision model if running on 11434
  try {
    const tagsRes = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1200) });
    if (tagsRes.ok) {
      const tags = await tagsRes.json();
      const vModel = (tags?.models || []).find((m) => /vl|llava|vision|minicpm|qwen2\.5vl|gemma3/i.test(m.name))?.name;
      if (vModel) {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: vModel,
            stream: false,
            keep_alive: 0,
            messages: [
              { role: 'system', content: sysInstruction },
              { role: 'user', content: '请反推这张图的画面与光影提示词', images: [b64] },
            ],
          }),
          signal: AbortSignal.timeout(45000),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.message?.content) {
            return { prompt: String(data.message.content).trim(), provider: `Ollama Vision (${vModel})`, usedVisionModel: true };
          }
        }
      }
    }
  } catch {
    // offline fallback
  }

  // 3. Local RTX 4080 SUPER Qwen2.5-VL-3B-Instruct True Multimodal Vision-Language Reverse-Prompting!
  try {
    const localCaption = await localVlm.captionImage(imagePath, {
      system:
        targetKind === 'video'
          ? '你是专业电影导演与 MiniMax H3 提示词专家。请仔细观察图片中的真实人物/物体、衣着外观、动作神态、场景环境、构图景别、光影色调与画面风格，用中文输出一段可直接用于 MiniMax H3 图生视频的高精电影级提示词（包含画面主体细节、推荐镜头运动以及适配的 32kHz 环境音效 Audio 描述）。仅输出提示词本身，不要解释。'
          : '你是专业摄影师与 AI 绘画提示词专家。请仔细观察图片中的真实主体、服饰/材质细节、表情姿态、背景元素、构图角度、光影质感与艺术风格，输出一段高质量、细节丰富的中文文生图复刻提示词。仅输出提示词本身，不要解释。',
      prompt:
        targetKind === 'video'
          ? '请精准识别这张图里的全部视觉细节，并反推出适合 MiniMax H3 视频生成的完整电影提示词（含主体、场景、光影、运镜与音效）。'
          : '请精准识别这张图里的全部视觉细节，并反推出高质量文生图提示词。',
      maxTokens: 320,
    });
    if (localCaption?.text) {
      return {
        prompt: localCaption.text,
        provider: localCaption.provider,
        usedVisionModel: true,
      };
    }
  } catch {
    // Fallback to local optical/colorimetric analysis if VLM not ready
  }

  // 4. Honest local optical/colorimetric analysis via PIL (never fabricates fake objects!)
  let stats = { width: 1280, height: 736, tone: '自然中性色调', lighting: '柔和电影光影', aspect: '16:9 宽银幕构图' };
  try {
    const pyCode = `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
sm = im.resize((64, 64))
px = list(sm.getdata())
r = sum(p[0] for p in px)/len(px)
g = sum(p[1] for p in px)/len(px)
b = sum(p[2] for p in px)/len(px)
lum = 0.299*r + 0.587*g + 0.114*b
lighting = '暗调高对比夜景光影' if lum < 75 else ('明快通透自然高调光影' if lum > 170 else '平衡自然电影立体光影')
tone = '暖金琥珀色调' if (r - b) > 25 else ('冷青蓝电影色调' if (b - r) > 22 else '自然写实胶片色彩')
ratio = w / max(1, h)
aspect = '9:16 竖屏特写构图' if ratio < 0.8 else ('1:1 方形居中构图' if ratio < 1.15 else '16:9 宽银幕电影构图')
print(json.dumps({'width': w, 'height': h, 'tone': tone, 'lighting': lighting, 'aspect': aspect}, ensure_ascii=False))
`;
    const { stdout } = await execFileAsync(PYTHON_EXE, ['-c', pyCode, imagePath], { timeout: 10000 });
    stats = JSON.parse(stdout.trim());
  } catch {
    // ignore
  }

  const prompt = `参考 <Picture 1> 主体造型与画面构图（${stats.aspect}，${stats.width}×${stats.height}），保持原图${stats.lighting}与${stats.tone}，35mm 电影镜头缓慢推镜，主体自然呼吸与微动作，原生 32kHz 空间环境音效。（提示：在右下角「创作Agent → API / Skill」填入视觉大模型 API Key 或运行本地 Ollama 视觉模型，可解锁完整语义级反推）`;
  return {
    prompt,
    provider: '本地光学/色彩分析（配置视觉大模型 API 可升级全语义反推）',
    usedVisionModel: false,
    stats,
  };
}

export async function runCreationAgent({ message = '', canvasSummary = {}, llmConfig = null, activeSkills = [], agentId = 'director', history = [] }) {
  const role = getAgentRole(agentId);
  const lead = role?.replyLead ? `${role.replyLead}\n\n` : '';
  const agentDirective = role?.directive || '';

  const text = message.trim();
  if (!text) {
    return {
      reply: `【${role.name}】${role.tagline}。告诉我你想拍什么题材的长视频或分镜，我可以直接为你撰写剧本、拆解镜头，并一键在画布上搭建完整的角色锚点 + MiniMax H3 视频 + 剪辑器流水线。`,
      actions: [],
    };
  }

  // ---- LLM 编排优先：由大模型决定「怎么答 + 要不要动手」，失败自动回落规则引擎 ----
  const plan = await orchestrateAgent({
    llmConfig,
    role,
    message: text,
    history,
    canvasSummary,
    activeSkillNames: (activeSkills || []).map((s) => s.name),
  }).catch(() => null);

  if (plan) {
    const actions = [];
    for (const intent of plan.intents) {
      if (intent.kind === 'node') {
        actions.push({
          type: 'spawn_node',
          label: intent.label,
          payload: { nodeType: intent.nodeType, prompt: intent.prompt },
        });
      } else if (intent.kind === 'text') {
        actions.push({
          type: 'spawn_text',
          label: intent.label,
          payload: { title: intent.title, content: intent.content },
        });
      } else if (intent.kind === 'update_node') {
        actions.push({
          type: 'update_node',
          label: intent.label,
          payload: { nodeId: intent.nodeId, prompt: intent.prompt },
        });
      } else if (intent.kind === 'update_nodes') {
        actions.push({
          type: 'update_nodes',
          label: intent.label,
          payload: { items: intent.items },
        });
      } else if (intent.kind === 'pipeline') {
        const breakdown = await breakdownScript({
          story: intent.story,
          targetDurationSec: intent.durationSec,
          shotCount: intent.shotCount,
          llmConfig,
          activeSkills,
        });
        actions.push({
          type: 'spawn_pipeline',
          label: intent.label,
          payload: { story: intent.story, breakdown },
        });
      }
    }
    const names = (activeSkills || []).map((s) => s.name).join(' · ');
    return {
      reply: lead + plan.reply + (actions.length && names ? `\n\n✨ 已挂载：${names}` : ''),
      actions,
      provider: plan.provider,
      mode: 'orchestrated',
    };
  }

  // 「要出片」= 需要搭流水线；「要文字」= 只要剧本/文案落到画布文本节点。两者互斥，先判出片。
  const wantsPipeline = /长视频|短片|分镜|成片|出片|搭建|流水线|铺画布|生成.{0,4}(片|视频)|做.{0,4}(视频|短片|电影)|电影|预告|广告|mv|一键/i.test(text);
  const wantsDoc = !wantsPipeline && /剧本|故事|文案|台词|旁白|大纲|小说|脚本|分场|创意|设定|文本文|写一段|写个/i.test(text);
  const wantsImage = /生图|图片|角色图|海报|定妆/i.test(text) && !wantsPipeline && !wantsDoc;
  const wantsVideo = /视频|镜头|运镜/i.test(text) && !wantsPipeline && !wantsDoc;
  const wantsAudio = /音频|配乐|音效|配音/i.test(text) && !wantsPipeline && !wantsDoc;
  const skillNames = (activeSkills || []).map((s) => s.name);
  const skillTagLine = skillNames.length ? `\n✨ 已挂载外部 Skill：${skillNames.join(' · ')}` : '';

  // ---- 只要文字：直接写剧本并落到画布文本节点（不搭流水线，避免"说写了却没东西"）----
  if (wantsDoc) {
    let script = null;
    let llmError = '';
    try {
      // 动态导入：storyboardEngine 静态依赖本模块，静态互相引用会成环
      const { writeScriptLlm } = await import('./storyboardEngine.js');
      script = await writeScriptLlm({ idea: text, durationSec: 60, llmConfig, activeSkills });
    } catch (err) {
      script = null;
      llmError = String(err?.message || err || '');
    }
    const outline = script?.beats?.length
      ? script.beats.map((b, i) => `${i + 1}. ${b.act}：${String(b.summary || '').slice(0, 48)}`).join('\n')
      : '';
    const content =
      script?.scriptText
        ? script.scriptText
        : [
            text,
            '',
            '————————————',
            '【分场骨架 · 待扩写】',
            '场一 · 建立：交代时空、主角当下的处境与想要的东西。',
            '场二 · 升压：出现第一道阻拦，代价变高，主角仍要往前。',
            '场三 · 转折：对手或同伴爆出另一层动机，主角的判断被推翻。',
            '场四 · 收束：主角用行动（不是台词）给出答案，留一个可回味的画面。',
            '',
            `（本地大模型本次未产出内容${llmError ? `：${llmError.slice(0, 80)}` : ''}。多半是内置引擎还在加载模型，或「设置 → 模型」里没填 API Key；就绪后把这句话再发一次即可自动扩写成含分场与台词的完整剧本。）`,
          ].join('\n');
    return {
      reply: [
        `${lead}${script ? `剧本《${script.title}》已写好，正在放到画布上` : '本地大模型暂时没给出正文，已先把你的想法 + 分场骨架放到画布上'}：`,
        outline || '',
        script ? `风格：${script.style || '未指定'} · 目标时长 ${script.durationSec} 秒 · ${script.beats.length} 场` : '',
        '画布上会出现一个文字节点，可直接改稿；想往下走就说「拆成分镜」或「按这个剧本铺流水线」。',
        skillTagLine.trim(),
      ]
        .filter(Boolean)
        .join('\n'),
      actions: [
        {
          type: 'spawn_text',
          label: script ? `在画布生成剧本《${script.title}》文本节点` : '在画布生成剧本文本节点',
          payload: { title: script ? `剧本 · ${script.title}` : '剧本草稿', content },
        },
      ],
    };
  }

  if (wantsPipeline) {
    const durationMatch = text.match(/(\d+)\s*(分钟|分|秒|s|min)/i);
    let targetSec = 30;
    if (durationMatch) {
      const val = Number(durationMatch[1]);
      targetSec = /分|min/i.test(durationMatch[2]) ? Math.min(180, val * 60) : Math.max(15, Math.min(180, val));
    }
    const shotCount = Math.max(4, Math.min(8, Math.round(targetSec / 5)));
    const breakdown = await breakdownScript({ story: text, targetDurationSec: targetSec, shotCount, llmConfig, activeSkills });
    return {
      reply: `${lead}已为你规划《${breakdown.title}》的完整长视频方案（共 ${breakdown.shotCount} 个连贯镜头，目标总时长约 ${breakdown.totalDurationSec} 秒，适配当前显卡显存预算与 544P+8步Turbo 队列渲染）。${skillTagLine}\n\n已准备一键搭建画布流水线：\n• 1 个「脚本 NEW」分镜主控节点\n• 1 个角色锚点「图片」节点（用于 Ref2VA 一致性锁定）\n• ${breakdown.shotCount} 个已连线的「MiniMax H3 视频」节点（支持首尾帧接力）\n• 1 个「剪辑器」多轨合成节点`,
      actions: [
        {
          type: 'spawn_pipeline',
          label: `一键在画布搭建 ${breakdown.shotCount} 镜头长视频流水线`,
          payload: { story: text, breakdown },
        },
      ],
    };
  }

  if (wantsImage) {
    const { enhanced, provider } = await enhancePrompt({ prompt: text, kind: 'image', llmConfig, activeSkills, agentDirective });
    return {
      reply: `${lead}已为你提炼生图提示词（${provider}）：${skillTagLine}\n\n${enhanced}\n\n点击下方按钮可直接在画布创建图片节点并填入提示词。`,
      actions: [
        { type: 'spawn_node', label: '在画布创建图片节点', payload: { nodeType: 'image', prompt: enhanced } },
      ],
    };
  }

  if (wantsVideo) {
    const { enhanced, provider } = await enhancePrompt({ prompt: text, kind: 'video', duration: 5, llmConfig, activeSkills, agentDirective });
    return {
      reply: `${lead}已为你生成适配 MiniMax H3 的镜头与 32kHz 立体声音效提示词（${provider}）：${skillTagLine}\n\n${enhanced}`,
      actions: [
        { type: 'spawn_node', label: '在画布创建 MiniMax H3 视频节点', payload: { nodeType: 'video', prompt: enhanced } },
      ],
    };
  }

  if (wantsAudio) {
    return {
      reply: `${lead}已准备音频处理节点：你可以从 MiniMax H3 生成的视频中一键提取 32kHz 原生立体声，或上传本地 BGM/旁白并做波形裁剪与电平调节。`,
      actions: [
        { type: 'spawn_node', label: '在画布创建音频节点', payload: { nodeType: 'audio' } },
      ],
    };
  }

  const { enhanced, provider } = await enhancePrompt({ prompt: text, kind: 'video', duration: 5, llmConfig, activeSkills, agentDirective });
  return {
    reply: `${lead}收到你的创意构想（${provider}）！当前画布已有 ${canvasSummary.nodeCount || 0} 个节点。${skillTagLine}\n\n我为你整理了可直接用于 MiniMax H3 的镜头描述：\n${enhanced}\n\n你可以一键创建单个视频节点，或直接展开成多镜头长视频流水线。`,
    actions: [
      { type: 'spawn_node', label: '创建视频节点并填入提示词', payload: { nodeType: 'video', prompt: enhanced } },
      {
        type: 'spawn_pipeline',
        label: '一键拆解为 4 镜头完整流水线',
        payload: { story: text, breakdown: await breakdownScript({ story: text, targetDurationSec: 20, shotCount: 4, llmConfig, activeSkills }) },
      },
    ],
  };
}
