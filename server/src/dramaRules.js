/**
 * 短剧制作规则模块（取自本机 MiniMax Design / Hilo 内置 drama-series workflow）
 *
 * 规则来源（只读参考，不复制其实现）：
 *   %LOCALAPPDATA%\Programs\MiniMax Design\current\resources\agent-profiles\v2\config\workflows\drama-series\
 * 核心思想：
 *   剧本(条件生成) → 制作计划(锁项/风格锚点/资产清单) → 资产锚点(角色/场景/道具)
 *   → 分镜(站位记忆 + 分镜列表，镜头组 ≤15s，一组 = 一个视频 clip)
 *   → 视频生成(一镜组一 clip，H3 三段式) → 后期(配音/BGM/字幕/确定性拼接)
 *
 * 本模块只放纯函数与提示词，不做 IO，便于 storyboardEngine / index.js / 测试复用。
 */

export const STAGE_ORDER = [
  { id: 'script', name: '剧本' },
  { id: 'production-plan', name: '制作计划' },
  { id: 'asset-anchors', name: '资产锚点' },
  { id: 'storyboard', name: '分镜' },
  { id: 'visual-gen', name: '视频生成' },
  { id: 'audio', name: '配音配乐' },
  { id: 'post', name: '精剪成片' },
];

/** 后期默认策略（与 MiniMax post.md 对齐：BGM 仅生成一条，比对白低约 10dB，结尾 0.5s 黑场） */
export const POST_DEFAULTS = {
  bgmPolicy: 'generate', // generate | provided | off
  subtitlePolicy: 'burn', // none | burn | file
  bgmGainDb: -10,
  blackTailSec: 0.5,
  fps: 24,
};

/** 单镜时长规范（storyboard.md）：反应 2-3s / 动作 3-5s / 建立 4-6s / 长台词按字数÷语速，上限 15s */
export const SPEECH_SPEED = { slow: 3.0, normal: 3.5, fast: 4.0, extreme: 4.5 };

export const CLIP_GROUP_MAX_SEC = 15;

const clean = (v = '') => String(v ?? '').replace(/\u0000/g, '').trim();

export function extractJsonObject(text) {
  const raw = clean(text);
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

export function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clipText(v, n) {
  return clean(v).slice(0, n);
}

/** 只统计实际发音：汉字 / 数字 / 英文词（标点、说话人标签不计） */
export function spokenUnits(text = '') {
  const s = clean(text)
    .replace(/^[^：:]{1,12}[：:]\s*/, '')
    .replace(/[（(][^）)]*[）)]/g, '');
  const cn = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const digits = (s.match(/\d/g) || []).length;
  const en = (s.match(/[A-Za-z]+/g) || []).length;
  return cn + digits + en * 2;
}

export function estimateSpokenSec(text = '', speed = SPEECH_SPEED.normal) {
  return spokenUnits(text) / speed;
}

/**
 * 把镜头按顺序装成「视频片段组」：每组时长 ≤15 秒（优先落在 12~15 秒），
 * 一组正好对应一次视频生成 + 后期一个 clip。这是渲染层唯一的片段划分依据。
 */
export function computeClipGroups(shots = [], { maxSec = CLIP_GROUP_MAX_SEC } = {}) {
  const list = Array.isArray(shots) ? shots.filter(Boolean) : [];
  const groups = [];
  let cur = null;
  const flush = () => {
    if (!cur || !cur.shots.length) return;
    const idx = groups.length + 1;
    const id = `sg_${String(idx).padStart(3, '0')}`;
    groups.push({
      id,
      index: idx,
      title: cur.title || `镜头组 ${idx}`,
      shotNumbers: cur.shots.slice(),
      duration: Number(cur.duration.toFixed(2)),
      startSec: 0,
    });
    cur = null;
  };
  for (const s of list) {
    const dur = clampNum(s.duration, 1, maxSec, 5);
    if (!cur) cur = { title: s.arc || s.groupTitle || `镜头组 ${groups.length + 1}`, shots: [], duration: 0 };
    if (cur.shots.length && cur.duration + dur > maxSec + 1e-6) {
      flush();
      cur = { title: s.arc || s.groupTitle || `镜头组 ${groups.length + 1}`, shots: [], duration: 0 };
    }
    cur.shots.push(Number(s.shotNumber) || cur.shots.length + 1);
    cur.duration += dur;
  }
  flush();
  let cursor = 0;
  for (const g of groups) {
    g.startSec = Number(cursor.toFixed(2));
    cursor += g.duration;
  }
  return groups;
}

/** 给镜头回填组信息与累计起始时间，保证前端/渲染层拿到同一份组划分 */
export function applyShotGroups(shots = []) {
  const groups = computeClipGroups(shots);
  const index = new Map();
  groups.forEach((g) => {
    g.shotNumbers.forEach((n) => {
      index.set(Number(n), g);
    });
  });
  const next = shots.map((s) => {
    const g = index.get(Number(s.shotNumber));
    return {
      ...s,
      groupId: g?.id || '',
      groupTitle: g?.title || '',
      groupStartSec: g?.startSec ?? 0,
      groupDuration: g?.duration ?? (Number(s.duration) || 5),
    };
  });
  return { shots: next, groups };
}

function inferLocks(story = '', styleHint = '') {
  const text = `${story}\n${styleHint}`;
  const isLiveAction = /真人|实拍|写实|电影感真人|live.?action/i.test(text);
  const mode = isLiveAction ? 'A' : 'B';
  const subStyle = /3d|三维|cg|建模|游戏过场/i.test(text) ? '3D动画' : mode === 'B' ? '2D动漫' : '';
  const aspect = /9\s*[:：]\s*16|竖屏|抖音|快手|短剧/i.test(text) ? '9:16' : /1\s*[:：]\s*1|方形/i.test(text) ? '1:1' : '16:9';
  const era = (text.match(/古装|古代|仙侠|武侠|民国|现代|都市|未来|赛博|末世|架空|唐|宋|明|清/) || [''])[0];
  return {
    mode,
    subStyle,
    aspect,
    era: era || '按剧本设定',
    region: /古|仙侠|武侠|唐|宋|明|清/.test(era) ? '架空古代·中原' : /赛博|未来|末世/.test(era) ? '近未来都会' : '现代·中国城市',
    genre: /悬疑|犯罪|惊悚/.test(text) ? '悬疑' : /搞笑|喜剧|沙雕/.test(text) ? '喜剧' : /热血|战斗|大闹|斗法|复仇/.test(text) ? '热血奇幻' : '剧情',
    language: '中文',
  };
}

function mediumLockFor(mode, subStyle) {
  if (mode === 'A') return '写实质感，真实光影与材质，电影级摄影';
  if (subStyle === '3D动画') return '高精细动漫游戏CG、3D高精建模质感';
  return '二次元2d动漫风格、干净线稿、平涂上色';
}

// ---------------------------------------------------------------- 制作计划

export function buildProductionPlanMessages({ story = '', styleHint = '', answers = {}, assets = {} } = {}) {
  const guess = inferLocks(story, styleHint);
  const system = `你是短剧制作统筹（制片+美术指导）。根据剧本写一份「制作计划」，输出严格 JSON（不要 markdown 代码块、不要解释）。

JSON 结构：
{
  "title": "片名（≤14字）",
  "meta": {
    "genre": "主导题材", "era": "时代/年代", "region": "地域",
    "mode": "A 或 B（A=真人实拍，B=漫剧/动画，无法判断用 B）",
    "subStyle": "mode B 时填 2D动漫 或 3D动画，mode A 留空",
    "aspect": "9:16 或 16:9 或 1:1", "language": "中文",
    "audioPolicy": "native 或 tts", "bgmPolicy": "generate 或 provided 或 off",
    "subtitlePolicy": "burn 或 file 或 none"
  },
  "styleAnchor": {
    "mediumLock": "一句定稿的媒介描述（mode A 必须写 写实质感；mode B 写 二次元2d动漫风格、干净线稿、平涂上色 或 高精细动漫游戏CG、3D高精建模质感）",
    "styleBrief": ["3-5 个调性关键词"],
    "colorPalette": ["2-3 个具体色 + 角色/用途"],
    "lighting": "方向 / 质感 / 色温的一句话总纲"
  },
  "materialCheck": "没有用户物料就写「物料无问题」",
  "assets": {
    "characters": [{"name":"角色本名","role":"主角/配角/反派","importance":"main 或 support","appearance":"年龄、发型、服装材质颜色、专属记忆锚点","stateVariant":"本集状态变体（如受伤/换装），无则空","keepCard":true}],
    "scenes": [{"name":"场景名","reuse":"复用情况","eraForbidden":"时代穿帮禁用元素","lighting":"光线/时辰"}],
    "props": [{"name":"道具名","lifecycle":"佩戴/交接/摘除/损毁","owner":"归属角色"}]
  }
}

建卡规则（必须遵守）：
- 角色：只有跨镜头/跨状态复用、需要露脸保持身份一致的角色才建卡；一次性路人/群体不建卡，只在文字里写清数量与服装。
- 场景：同场景 3 个以上机位、或跨 2 场复用、或承担主要戏份才建卡；只出现一两次的过场不建卡。
- 道具：跨 2 场且有特写、或单场 3 个以上角度、或是角色反复交互的叙事信物才建卡。
- assets 里的名字必须来自剧本，不要编造；不要照搬示例人名。`;

  const user = [
    `剧本：\n${clipText(story, 5000) || '（空）'}`,
    styleHint ? `风格倾向：${styleHint}` : '',
    assets && (assets.characters?.length || assets.scenes?.length || assets.props?.length)
      ? `已有资产草稿（可直接复用名字）：${JSON.stringify({
          characters: (assets.characters || []).map((a) => a.name),
          scenes: (assets.scenes || []).map((a) => a.name),
          props: (assets.props || []).map((a) => a.name),
        })}`
      : '',
    `规则推断（仅作预填参考，可修正）：题材 ${guess.genre}｜时代 ${guess.era}｜地域 ${guess.region}｜模式 ${guess.mode}${guess.subStyle ? ` ${guess.subStyle}` : ''}｜画幅 ${guess.aspect}`,
    Object.keys(answers || {}).length ? `用户已确认锁项：${JSON.stringify(answers)}` : '',
    '请输出 JSON 制作计划。',
  ]
    .filter(Boolean)
    .join('\n');

  return { system, user };
}

export function normalizeProductionPlan(parsed = {}, ctx = {}) {
  const guess = inferLocks(ctx.story || '', ctx.styleHint || '');
  const ans = ctx.answers || {};
  const metaIn = parsed.meta || {};
  const mode = ['A', 'B'].includes(String(ans.mode || metaIn.mode).toUpperCase()) ? String(ans.mode || metaIn.mode).toUpperCase() : guess.mode;
  const subStyle = mode === 'B' ? clipText(ans.subStyle || metaIn.subStyle || guess.subStyle || '2D动漫', 16) : '';
  const aspect = ['9:16', '16:9', '1:1'].includes(ans.aspect || metaIn.aspect) ? ans.aspect || metaIn.aspect : guess.aspect;
  const bgmPolicy = ['generate', 'provided', 'off'].includes(ans.bgmPolicy || metaIn.bgmPolicy) ? ans.bgmPolicy || metaIn.bgmPolicy : POST_DEFAULTS.bgmPolicy;
  const subtitlePolicy = ['burn', 'file', 'none'].includes(ans.subtitlePolicy || metaIn.subtitlePolicy) ? ans.subtitlePolicy || metaIn.subtitlePolicy : POST_DEFAULTS.subtitlePolicy;

  const styleIn = parsed.styleAnchor || {};
  const styleAnchor = {
    mediumLock: clipText(styleIn.mediumLock, 120) || mediumLockFor(mode, subStyle),
    styleBrief: (Array.isArray(styleIn.styleBrief) ? styleIn.styleBrief : []).map((x) => clipText(x, 20)).filter(Boolean).slice(0, 5),
    colorPalette: (Array.isArray(styleIn.colorPalette) ? styleIn.colorPalette : []).map((x) => clipText(x, 30)).filter(Boolean).slice(0, 4),
    lighting: clipText(styleIn.lighting, 120) || '自然电影光，主体受光清晰，背景有层次',
  };

  const pickAnchors = (arr, n) =>
    (Array.isArray(arr) ? arr : [])
      .slice(0, n)
      .map((x) => ({ ...x, name: clipText(x?.name, 20) }))
      .filter((x) => x.name);

  const assetsOut = {
    characters: pickAnchors(parsed.assets?.characters, 6).map((c) => ({
      name: c.name,
      role: clipText(c.role, 12) || '角色',
      importance: c.importance === 'support' ? 'support' : 'main',
      appearance: clipText(c.appearance, 220),
      stateVariant: clipText(c.stateVariant, 60),
      keepCard: c.keepCard !== false,
    })),
    scenes: pickAnchors(parsed.assets?.scenes, 6).map((s) => ({
      name: s.name,
      reuse: clipText(s.reuse, 60),
      eraForbidden: clipText(s.eraForbidden, 120),
      lighting: clipText(s.lighting, 80),
    })),
    props: pickAnchors(parsed.assets?.props, 6).map((p) => ({
      name: p.name,
      lifecycle: clipText(p.lifecycle, 80),
      owner: clipText(p.owner, 30),
    })),
  };

  return {
    title: clipText(parsed.title, 20) || '制作计划',
    meta: {
      genre: clipText(metaIn.genre, 20) || guess.genre,
      era: clipText(metaIn.era, 30) || guess.era,
      region: clipText(metaIn.region, 30) || guess.region,
      mode,
      subStyle,
      aspect,
      language: clipText(metaIn.language, 12) || '中文',
      audioPolicy: (ans.audioPolicy || metaIn.audioPolicy) === 'native' ? 'native' : 'tts',
      bgmPolicy,
      subtitlePolicy,
    },
    styleAnchor,
    materialCheck: clipText(parsed.materialCheck, 160) || '物料无问题',
    assets: assetsOut,
  };
}

/** 不依赖大模型的兜底制作计划（LLM 不可用或解析失败时保证流水线不断） */
export function fallbackProductionPlan({ story = '', styleHint = '', assets = {} } = {}) {
  const guess = inferLocks(story, styleHint);
  const titleMatch = clean(story).match(/《([^》]{1,20})》/);
  return normalizeProductionPlan(
    {
      title: titleMatch?.[1] || '未命名短片',
      meta: { ...guess },
      styleAnchor: {},
      instances: [],
      assets: {
        characters: (assets.characters || []).map((a) => ({ name: a.name, role: '角色', importance: 'main', appearance: '', keepCard: true })),
        scenes: (assets.scenes || []).map((a) => ({ name: a.name })),
        props: (assets.props || []).map((a) => ({ name: a.name })),
      },
    },
    { story, styleHint }
  );
}

// ---------------------------------------------------------------- 资产锚点

export function buildAssetAnchorMessages({ story = '', shots = [], plan = null } = {}) {
  const meta = plan?.meta || {};
  const anchor = plan?.styleAnchor || {};
  const shotLines = (Array.isArray(shots) ? shots : []).slice(0, 24).map((s) => {
    const chars = Array.isArray(s.characters) && s.characters.length ? s.characters.join('、') : s.character || '';
    return `#${s.shotNumber} 镜 ${s.scale || ''}｜${s.scene || ''}｜角色:${chars || '无'}｜道具:${(s.props || []).join('、') || '无'}｜${clipText(s.visual, 70)}`;
  });

  const system = `你是短剧美术指导，为资产锚点写可直接生图的提示词。输出严格 JSON：
{
  "characters": [{"name":"角色名","prompt":"生图提示词","anchor":"专属记忆锚点（发型/体态/配饰中最强识别点）","voiceHint":"音色与语速建议"}],
  "scenes": [{"name":"场景名","prompt":"生图提示词"}],
  "props": [{"name":"道具名","prompt":"生图提示词"}]
}

写法（必须遵守）：
- 角色锚点：16:9 横版角色设定图，左侧 50% 为大幅正脸特写（锁身份），右侧 50% 为正面/侧面/背面全身三列；中性灰 #7c7c7c 背景 + 柔和棚拍光；写清年龄、脸型、发型发色、服装轮廓/面料/颜色、鞋履、配饰与专属记忆锚点；不要写具体真人明星名字。
- 场景锚点：2×2 四视图（同一空间正面/背面/左侧/右侧），空场景，无人物；写清时代建筑材质、陈设、照明色温、时段与穿帮禁用元素。
- 道具锚点：单件物件独立陈列在纯色中性背景，柔和光，写清材质、磨损、尺寸比例；不写人物与手持动作。
- ${meta.mode === 'A' ? '写实题材：角色提示词追加「真实皮肤质感；自然真实的人类面部特征，带有轻微的生理不完美」。' : '漫剧题材：角色提示词写「' + (anchor.mediumLock || '二次元2d动漫风格') + '」。'}
- 每个 prompt 都要带时代约束（${meta.era || '按剧本'}）与具体禁用元素。
- 角色之间必须有可见差异：年龄段/体型/脸型/发型轮廓/服装主色至少两项不同。
- 名字必须来自剧本；只输出 JSON。`;

  const user = [
    `制作计划锁项：模式 ${meta.mode || 'B'}${meta.subStyle ? `/${meta.subStyle}` : ''}｜时代 ${meta.era || ''}｜地域 ${meta.region || ''}｜画幅 ${meta.aspect || '16:9'}`,
    `视觉风格锚点：${JSON.stringify(anchor)}`,
    `剧本：\n${clipText(story, 3500)}`,
    shotLines.length ? `分镜（判断复用）：\n${shotLines.join('\n')}` : '',
    '请输出 JSON 资产锚点。',
  ]
    .filter(Boolean)
    .join('\n');

  return { system, user };
}

/** 兜底：按 MiniMax 模板拼角色 / 场景 / 道具提示词 */
export function composeAnchorPrompt(kind, item = {}, plan = null) {
  const meta = plan?.meta || {};
  const anchor = plan?.styleAnchor || {};
  const era = meta.era || '按剧本时代';
  const palette = (anchor.colorPalette || []).join('、');
  const light = anchor.lighting || '柔和棚拍光';
  const look = clipText(item.appearance || item.look || item.description || '', 180);
  if (kind === 'characters') {
    const styleLine = meta.mode === 'A'
      ? '写实质感，真实皮肤质感；自然真实的人类面部特征，带有轻微的生理不完美'
      : anchor.mediumLock || '二次元2d动漫风格、干净线稿、平涂上色';
    const memory = clipText(item.anchor || item.memory || '', 60);
    return [
      `16:9 角色设定图，${item.name}，${look || '主角'}。`,
      '左侧 50% 大幅正脸特写锁定身份，右侧 50% 正面/侧面/背面三列全身三视图；中性灰 #7c7c7c 背景，柔和棚拍光。',
      `时代 ${era}，${styleLine}${memory ? `，专属记忆锚点：${memory}` : ''}${palette ? `，配色 ${palette}` : ''}；避免时代穿帮元素。`,
    ].join('');
  }
  if (kind === 'scenes') {
    return [
      `2×2 四视图场景设定图，${item.name}，${look || '主要场景'}，空场景无人物。`,
      '同一空间正面/背面/左侧/右侧四个角度；写清建筑材质、陈设布局、时间段光线与色温。',
      `时代 ${era}，${meta.mode === 'A' ? '写实质感' : anchor.mediumLock || '二次元2d动漫风格'}，${light}；禁止出现：${clipText(item.eraForbidden || '与时代不符的现代物品、文字标识、路人', 80)}。`,
    ].join('');
  }
  return [
    `道具设定图，${item.name}，${look || '关键道具'}，单件物件独立陈列在纯色中性背景，柔和光。`,
    `写清材质、磨损与尺寸比例${item.lifecycle ? `，生命周期：${item.lifecycle}` : ''}；不出现人物与手持动作；时代 ${era}。`,
  ].join('');
}

export function normalizeAnchors(parsed = {}, fallback = null) {
  const plan = fallback?.plan || null;
  const pick = (arr, kind, n) => {
    const list = (Array.isArray(arr) ? arr : [])
      .slice(0, n)
      .map((x) => {
        const name = clipText(x?.name, 20);
        if (!name) return null;
        return {
          name,
          // 生图提示词较长（含三视图布局、外观细节与禁用元素），截断过长会把末尾「禁用元素」切掉
          prompt: clipText(x?.prompt, 800) || composeAnchorPrompt(kind, x, plan),
          ...(kind === 'characters'
            ? { anchor: clipText(x?.anchor, 80), voiceHint: clipText(x?.voiceHint, 60) }
            : {}),
        };
      })
      .filter(Boolean);
    return list;
  };
  const out = {
    characters: pick(parsed.characters, 'characters', 6),
    scenes: pick(parsed.scenes, 'scenes', 6),
    props: pick(parsed.props, 'props', 6),
  };
  // 大模型只返回了部分时，用兜底清单补齐名字
  if (fallback?.assets) {
    for (const key of ['characters', 'scenes', 'props']) {
      const have = new Set(out[key].map((a) => a.name));
      for (const item of fallback.assets[key] || []) {
        if (have.has(item.name)) continue;
        have.add(item.name);
        out[key].push({ name: item.name, prompt: item.prompt || composeAnchorPrompt(key, item, plan) });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- 分镜规则（给 storyboardEngine 用）

export function buildBoardSystem({ styleHint = '', plan = null } = {}) {
  const meta = plan?.meta || inferLocks('', styleHint);
  const anchor = plan?.styleAnchor || {};
  const styleLine = [anchor.mediumLock || '', meta.era ? `时代 ${meta.era}` : '', meta.region ? `地域 ${meta.region}` : '', styleHint]
    .filter(Boolean)
    .join('；');

  return `你是短剧分镜师 + 美术指导，严格按短剧分镜规范把剧本编译成「分镜列表」并抽出资产锚点。输出严格 JSON（不要 markdown 代码块、不要解释）。

JSON 结构：
{
  "title": "片名",
  "assets": {
    "characters": [{"name":"角色名","prompt":"16:9 角色设定图提示词：左 50% 大正脸特写锁身份，右 50% 正面/侧面/背面全身三列，中性灰 #7c7c7c 背景，柔和棚拍光，年龄发型服装材质颜色"}],
    "scenes": [{"name":"场景名","prompt":"2×2 四视图空场景提示词：同一空间正面/背面/左侧/右侧，时代材质陈设光线时段"}],
    "props": [{"name":"道具名","prompt":"单件道具独立陈列提示词：材质磨损比例，纯色背景"}]
  },
  "shots": [
    {
      "shotNumber": 1,
      "arc": "本镜叙事功能（4~10 字，如 开场定调/对峙升级/反转爆点）",
      "scale": "景别（远景/全景/中景/近景/特写/大特写/双人构图 之一）",
      "camera": "运镜（固定机位/缓慢推近/横移跟拍/手持跟随/升降/环绕 等）",
      "duration": 6,
      "group": 1,
      "groupTitle": "本组戏剧节拍名（4~10 字）",
      "characters": ["本镜角色名，必须来自 assets.characters"],
      "scene": "本镜场景名，必须来自 assets.scenes",
      "props": ["本镜道具名，来自 assets.props，可空"],
      "visual": "画面内容 + 人物动作与表情：谁、在哪、做什么、**当前情绪对应的面部表情（眼神/眉/嘴）与肢体动作**（中文，1~3 句，必须可被视频模型直接执行，禁止只写站位）",
      "dialogue": "本镜逐字台词，格式「角色：台词」；多句用换行；无台词写「无」。必须逐字照抄剧本，不改写不新增",
      "lighting": "光线方向 + 色温 + 时段 + 叙事功能（如 左侧冷青窗光，清晨，压迫感）",
      "sfx": "环境/动作/空间音效（如 雨声、脚步回响、远处电梯嗡鸣）",
      "space": "角色位置/面向/距离（如 林夏居中靠窗，面向画面右侧，距门三步）"
    }
  ]
}

硬性规则：
- **表演优先**：每个镜头的 visual 必须写清人物的面部表情（眼神/眉/嘴角随情绪）与连续肢体动作（手势、头部微动、重心变化），禁止"站立不动/面无表情"这类静态描述；camera 字段必须是真实运镜（推近/横移/跟拍/手持/环绕），禁止所有镜头都写"固定机位"。
- 一镜一组：同组镜头累计时长必须 ≤15 秒，尽量落在 12~15 秒；group 整数从 1 递增，同组同 group/groupTitle；一组之后对应一次视频生成。单镜 3~15 秒。
- 时长按台词实算：spoken_seconds = 实际发音字数 ÷ 语速（深情/独白 3.0 字/秒，常态 3.5，怒吼/互怼 4.0，极限 4.5），再加 1 秒动作/反应/换气。逐字台词必须完整落到镜头，不得删改或压缩语速。
- 每组内至少 2 个镜头；景别与机位要变化（相邻两镜不同景别；每场至少 3 种景别）；首镜建立空间，末镜落在钩子/悬念上。
- 每组结构：起始快照（空间/站位）→ 目标末态；下一组继承上一组末态，动作与站位连续。
- 每个镜头只能引用 assets 里列出的名字；assets 必须覆盖全片出现的角色/场景/道具，名字用剧本本名，不加「· 职业」后缀。同一角色的服装/外貌/状态全片一致。
- 台词必须逐字来自剧本，不新增不改写；说话人必须来自 assets.characters。
- 视频提示词由系统按以上结构化字段（景别/运镜/画面/台词/光影/音效/站位）与制作计划锁项统一编译，你不需要输出英文提示词，也不要在 JSON 里添加多余字段。
- 风格约束（只用于相关画面）：${styleLine || '按剧本调性'}。
- 所有时间单位秒；只输出 JSON。`;
}

/** 单镜中文提示词（规则拼装，供旧节点 / 规则兜底使用；流水线统一由前端编译器按镜组生成） */
export function composeShotPrompt(shot = {}, plan = null) {
  const meta = plan?.meta || {};
  const anchor = plan?.styleAnchor || {};
  const lines = [];
  const chars = (
    Array.isArray(shot.characters) && shot.characters.length
      ? shot.characters
      : String(shot.character || '').split(/\s*\/\s*/)
  )
    .map((x) => clipText(x, 20))
    .filter(Boolean);
  if (chars.length) lines.push(`素材绑定：${chars.map((c) => `「${c}」`).join('、')} 的外观严格沿用对应角色设定图，不换脸不换装。`);
  if (shot.scene) lines.push(`场景：「${clipText(shot.scene, 20)}」保持同一空间与光线方向。`);
  lines.push(
    `Shot 1（0.0–${Number(shot.duration) || 5}s）｜${clipText(shot.scale, 12) || '中景'} · ${clipText(shot.camera, 40) || '固定机位'}`
  );
  if (shot.visual) lines.push(`画面：${clipText(shot.visual, 400)}`);
  const dialogue = clipText(shot.dialogue && shot.dialogue !== '无' ? shot.dialogue : shot.dialogueAudio, 400);
  lines.push(`台词（逐字）：${dialogue && dialogue !== '无' ? dialogue : '无'}`);
  if (shot.lighting) lines.push(`光影：${clipText(shot.lighting, 120)}`);
  if (shot.sfx) lines.push(`音效：${clipText(shot.sfx, 120)}`);
  if (shot.space) lines.push(`站位：${clipText(shot.space, 120)}`);
  // 表演与动态硬指令：本地视频模型在提示词缺表演描述时会产出"木桩"画面（无表情、原地站立）
  lines.push(
    '【表演与动态】人物必须有明确面部表情（眼神/眉/嘴角随情绪变化，禁止面无表情）与连续肢体动作' +
      '（手势、头部微动、重心转移，禁止原地站立不动）；镜头按标注运镜真实运动；' +
      '整段禁止静止画面/静帧感/幻灯片感，每一秒都要有可见运动。'
  );
  const style = [anchor.mediumLock, (anchor.styleBrief || []).join('、'), meta.era ? `时代：${meta.era}` : '']
    .filter(Boolean)
    .join('；');
  if (style) lines.push(`【画面风格】${style}`);
  lines.push('【声音】原生对白与动作音效；不生成背景音乐（BGM 由后期统一混入）；画面内不出现字幕、水印、Logo。');
  return lines.join('\n');
}

/** 给前端/后端的镜头附加字段规范化 */
export function normalizeShotExtras(rawShot = {}, { index = 0, groupInfo = null } = {}) {
  const dialogue = clipText(rawShot.dialogue ?? rawShot.dialogueAudio ?? '', 400);
  const duration = clampNum(rawShot.duration, 3, CLIP_GROUP_MAX_SEC, 5);
  return {
    dialogue: dialogue || '无',
    lighting: clipText(rawShot.lighting, 120) || '自然电影光，主体受光清晰',
    sfx: clipText(rawShot.sfx, 120) || '环境空间氛围音与自然拟音',
    space: clipText(rawShot.space, 120) || '',
    group: clampNum(rawShot.group, 1, 999, groupInfo?.index || 1),
    groupTitle: clipText(rawShot.groupTitle, 24) || groupInfo?.title || `镜头组 ${(groupInfo?.index || index + 1)}`,
    duration,
  };
}

// ---------------------------------------------------------------- 后期策略

export function resolvePostPolicy(plan = null, overrides = {}) {
  const meta = plan?.meta || {};
  return {
    bgmPolicy: ['generate', 'provided', 'off'].includes(overrides.bgmPolicy) ? overrides.bgmPolicy : meta.bgmPolicy || POST_DEFAULTS.bgmPolicy,
    subtitlePolicy: ['burn', 'file', 'none'].includes(overrides.subtitlePolicy) ? overrides.subtitlePolicy : meta.subtitlePolicy || POST_DEFAULTS.subtitlePolicy,
    bgmGainDb: clampNum(overrides.bgmGainDb, -24, 0, POST_DEFAULTS.bgmGainDb),
    blackTailSec: clampNum(overrides.blackTailSec, 0, 2, POST_DEFAULTS.blackTailSec),
  };
}

/** 从分镜台词提取配音行（按镜头起点排布，供按时配音轨） */
export function extractVoiceLines(shots = []) {
  const { shots: withGroups } = applyShotGroups(shots);
  const lines = [];
  let cursor = 0;
  for (const s of withGroups) {
    const dur = clampNum(s.duration, 1, CLIP_GROUP_MAX_SEC, 5);
    const raw = clean(s.dialogue && s.dialogue !== '无' ? s.dialogue : s.dialogueAudio || '');
    const text = raw
      .split(/\n+/)
      .map((l) => l.replace(/^[^：:]{1,12}[：:]\s*/, '').trim())
      .filter((l) => l && l !== '无' && !/^(环境|音效|配乐|sfx|music)/i.test(l))
      .join(' ');
    if (text) {
      const speaker = (raw.match(/^([^：:]{1,12})[：:]/) || [])[1] || '';
      lines.push({
        shotNumber: s.shotNumber,
        groupId: s.groupId || '',
        startSec: Number((cursor + 0.2).toFixed(2)),
        duration: dur,
        text,
        speaker: speaker.trim(),
        character: Array.isArray(s.characters) && s.characters.length ? s.characters[0] : s.character || '',
      });
    }
    cursor += dur;
  }
  return { lines, totalDurationSec: Number(cursor.toFixed(2)) };
}

/** 颜色转调色板（给前后端展示用） */
export const PIPELINE_STAGE_TITLES = STAGE_ORDER.map((s) => s.name);
