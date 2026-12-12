# Qiyu Studio — Architecture & Engineering Invariants (`DEV_NOTES.md`)

> 本文件供后续新对话迭代（v1.1 / v2.0+）与开源贡献者快速接手，记录已真机验证的架构约束与核心避坑铁律，避免新对话重复踩坑。

---

## 1. 工程结构与运行约定

- **前端 (`web/`)**：React 18 + Vite + Tailwind + Zustand + Three.js，构建产物输出到 `web/dist/`（由 Express 静态托管）。改动前端后必须运行 `npm --prefix web run build`。
- **后端 (`server/`)**：Node.js ES Module (`"type": "module"`) + Express + WebSocket (`/ws`)，默认监听 `http://127.0.0.1:3090`。
- **统一配置 (`server/src/config.js`)**：无第三方依赖自动读取根目录 `.env`（`.env` 在 `.gitignore` 中，绝不提交；公开模板为 `.env.example`）。**禁止**在源码中写死任何本机盘符路径或用户名路径。
- **ComfyUI 桥接 (`server/src/comfyBridge.js`)**：自动探测 `COMFYUI_URL` 及 `8189 / 8000 / 8188 / 8190`；本地拉起时需通过 `--output-directory` / `--input-directory` 隔离到 `/data/comfy_output` 与 `/data/comfy_input`，并重定向日志至 `/data/logs/comfyui_{out,err}.log`。
- **Git 忽略锚点 (`.gitignore`)**：必须写成 `/data/` 和 `/server/data/`（带前导斜杠），**严禁**写成无斜杠的 `data/`，否则会误伤 `web/src/data/presets.ts` 导致克隆后前端构建失败。

---

## 2. MiniMax H3 工作流核心铁律（16GB 显存实测验证）

核心编译逻辑位于 `server/src/workflowBuilder.js`：

1. **严禁对 `int8_convrot` 挂载 `ModelAttentionBackend("comfy kitchen attention")`**
   - ComfyUI Issue #15529 明确不支持该组合（白挂且无收益）。已彻底移除。
2. **保留 `BlockSparseAttention (sol-attn)` 稀疏加速**
   - 推荐参数：`selection: "sol-attn"`, `selection.tau: 1.3`, `start_percent: 0.15`, `end_percent: 1.0`, `min_tokens: 12288`, `extra_tokens: 256`, `sink_conditioning: "exact_kv_and_rows"`。
   - 实测在原生 `1344×768`（约 4.4 万 tokens）下可将单步耗时从 `~57s/it` 降至 `~12–18s/it`，同时保持参考图 `<Picture i>` 与音频行 100% 稠密精确。
3. **`MiniMaxH3ReferenceToVideo` 多图参考键名必须从 `0` 开始**
   - ComfyUI Autogrow 键名为 `ref_images.ref_image_0`、`ref_images.ref_image_1`…（音频为 `ref_audios.ref_audio_0`）。写错成 1-based 会导致 `<Picture 2>` 静默失效、画面只剩单角色。
   - 多角色画质档位务必设置 `ref_image_size: "max"`（保留 2048px 短边细节），避免多视图角色设定图被压成 0.4MP 糊掉。
4. **黄金画质基线（原生 768P 20 步）**
   - 画布：`1344×768`（`0.98MP`，宽高必须为 32 的倍数）；时长：`5s–8s`（帧数按 `17k + 5` 对齐，即 `124` / `192` 帧；`15s / 362` 帧踩在训练上限，误差累积易先崩人脸）。
   - 权重：`minimax_h3_ref2va_pruned_int8_convrot`（或 `fl2va`）+ `qwen3vl_32b_minimax_h3_nvfp4_awq` + `minimax_h3_video_vae_int8_convrot` + `minimax_h3_audio_vae_fp32`。
   - 采样：`res_multistep` + 20 步无加速 LoRA；**Ref2VA 多图参考优先使用 `beta` 调度器**（Comfy-Org 官方 `video_minimax_h3_r2v.json` 明确推荐优于 `simple`）；编码 `SaveVideo` 使用 `CRF 17`。
5. **二阶段高清重绘优于盲像素超分**
   - 不要把 `480P (0.41MP)` 糊脸视频直接送给盲像素超分（如 `RelayVSR 2×`）当默认满血档——盲超分看不到 `<Picture i>`，只会把糊脸锐化成崩脸。
   - 当用户从 `480P / 544P` 起步开启高清重绘时，走 **`MiniMaxH3LatentUpscaleWithModel`（优先 `minimax_h3_latent_upscaler_3d_fp16.safetensors` → `1344×768`）+ 二阶段 `SamplerCustomAdvanced`（`steps: 6, denoise: 0.35`, 独立种子 `seed + 10007`, 复用同一个带 `<Picture i>` 的 `BasicGuider`）**。
   - 独立 `RelayVSR 2×` 仅作为已清晰 768P 成片的后期 2K 放大选项保留。
6. **Pika H3 Flex 6 步快速预览约束（防灰屏）**
   - 仅加载在官方原版 `minimax_h3_{ref2va,fl2va}` 上（绝不叠在 Singularity v2 上），必须搭配 `KSamplerSelect("lcm")` + `ManualSigmas("1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0")`，且**不能**挂载 `MiniMaxH3SigmaShift`。
7. **LoRA 节点链路**
   - 画布连接的 LoRA 节点通过 `workflowBuilder.js` 的 `applyExtraLorasToGraph()` 真实串联为 ComfyUI `LoraLoaderModelOnly` 节点并注入触发词；注意避免将二次元/动漫风 LoRA（如 anime OP LoRA）混用于写实真人打斗。

---

## 3. 提示词与 Skill 引擎铁律（`CFG = 1.0` 防反噬）

核心逻辑位于 `server/src/skillManager.js`、`server/src/scriptEngine.js`、`skills/*.md`：

1. **MiniMax H3 `BasicGuider` 为 `CFG = 1.0`，无负面提示词分支**
   - 严禁在视频提示词、Skill 前后缀或自动绑定语中出现否定句或伪特效词（例如 `NO standing still`、`forbid hugging`、`extra limbs`、`anatomically impossible`、`micro hit-stop`、`motion blur streaks`、`shockwave dust burst`、`do NOT replace`），否则模型会直接把这些概念画进画面。
2. **统一使用官方三段式纯正向结构**：
   ```text
   integrated_multimodal_description:
   [Shot 1] <场景、光影、正面的 <Picture 1>/<Picture 2> 身份锚定与具体动作、明确运镜>
   [Shot 2] At 00:02.500, the camera cuts to <对比景别/机位与后续动作>
   overall_soundscape: <1–4 句具体环境底噪与材质碰撞拟音>
   non_diegetic_music: <配乐描述或 N/A>
   ```
3. **小模型改写护栏与透传规则**
   - 若用户已手写 `integrated_multimodal_description:`，Skill 编译器必须**原样无损透传**，禁止二次包壳。
   - 本地 3B 模型（如 `Qwen2.5-VL-3B`）改写后必须经过 `hasMetaEchoOrPoison()` 校验（拦截模板占位符复读、丢失 `<Picture i>`、捏造服装、泄露否定词）；触发拦截时自动降级到 `composeOfficialH3Prompt()` 确定性三段式合成器。
   - `isDeprecatedCachedSkill` 自动屏蔽旧画布 JSON 中残留的旧版脏 Skill 缓存文本。

---

## 4. 16GB 显存与服务稳定性约束

- **VLM 显存隔离 (`server/src/localVlmService.js` & `queueManager.js`)**：在任意 ComfyUI 渲染任务启动前，以及 Skill 改写结束后，必须执行 `localVlm.unload()` 彻底终止 Python 推理子进程释放全部 CUDA 上下文，防止与 MiniMax H3 争抢 16GB 显存导致 OOM。
- **超时自动中断 (`comfyBridge.js`)**：轮询超时必须向 ComfyUI `/interrupt` 发送中断，避免僵尸任务锁死队列。
- **ES Module `__dirname`**：`server/src/index.js` 中多处脚本路径依赖 `__dirname`，重构顶部导入时务必保留 `const __dirname = path.dirname(fileURLToPath(import.meta.url))`。

---

## 5. 后续版本升级 / 发版自检清单

每次准备发布新版本或推送 GitHub 前，按以下 4 步快速验收：
1. **构建检查**：`npm --prefix web run build` 零 TypeScript/Vite 报错。
2. **隐私扫描**：确认 `git status` 不含 `.env`、`/data/`、`/server/data/`、`config/extra_model_paths.yaml` 或任何本地盘符/API Key。
3. **空白环境验证**：确保无 `.env` 且无 `/server/data/` 时 `node server/src/index.js` 能正常初始化数据库、返回 `HTTP 200` 界面并编译出合法的 ComfyUI 工作流 JSON。
4. **Git 推送**：`git add -A && git commit -m "<type>: <summary>"` 后推送至 `origin main`（若使用本地代理，推送时附带 `-c http.proxy=... -c https.proxy=...`）。

---

## 6. Skill 分组体系（v1.1.x）

- **分组定义唯一来源**：后端 `server/src/skillManager.js` 的 `SKILL_CATEGORY_ORDER` 与前端 `web/src/utils/skillGroups.ts` 的 `SKILL_CATEGORIES` 必须保持一致，顺序即面板展示顺序：
  `quality 画质精修 → anatomy 结构校正 → consistency 角色与一致性 → reference 参考图控制 → audio 负面词与音效 → style 风格与美学 → other 未分组`。
- **数据落地方式**：分组写在技能文件自身，`.json` 为顶层 `"category"` 字段，`.md` 为 frontmatter 的 `category:` 行；未标注者自动归入「未分组」并置底。批量打标脚本：`ops/tag_skill_categories.py`（幂等，可重复执行）。
- **前端三处统一分组渲染**：创作Agent「技能 Skill」分页（可搜索、按组折叠、按组全选/清空）、素材广场「Skill」页签、Skill 节点工作区左栏（sticky 分组标题）。
- **分组可在 UI 内改**：Skill 节点工作区顶部「所属分组」下拉，保存时由 `withCategory()`（`web/src/utils/skillGroups.ts`）写回文件：JSON 走反序列化→改字段→序列化；Markdown 走 frontmatter 插入/替换；无 frontmatter 的纯 Markdown 自动补最小 frontmatter。
- **坑位提醒**：`useMemo` 等 hooks 严禁写在组件 `if (!agentOpen) return null` 之后，否则抽屉首次打开时会因 hooks 数量变化整棵 React 树崩溃（表现为点击后页面一片黑）。

### 本地视觉核对脚本
- `ops/shot_skills.mjs`：Edge 无头 + CDP 打开创作Agent→技能分页截图，`SHOT_THEME=light|dark` 切换主题。
- `ops/shot_skillpanels.mjs`：素材广场 Skill 页签 + Skill 节点工作区截图，`VERIFY=1` 时实跑「改分组→保存→回读接口」链路校验。
- 两脚本均用 `Input.dispatchMouseEvent` 发受信任鼠标事件（React 组件对合成 `element.click()` 常无响应），截图落在 `ops/shots/`（已 gitignore）。

---

## 7. LibTV 素材迁移与上传文件名编码

- **中文文件名必须转码**：busboy 默认按 `latin1` 解析 multipart 的 `filename`，中文名会变成 `è§é¢.mp4` 这类 mojibake。`server/src/index.js` 的 `decodeUploadName()` 统一修复；`/api/upload` 已使用，其它上传路由（LoRA / 脚本 / Skill / 批量导入）各自已有 latin1→utf8 兜底。
- **迁移脚本**：`ops/import_libtv_assets.mjs` 从 `%LOCALAPPDATA%/LibTV Data/cache` 读取用户自生成素材，按 sha1 去重 + manifest 幂等（`ops/libtv_import_manifest.json`），通过 `/api/upload` 复制进 `server/data/media`，源文件只读不动。`DRY=1` 可先列清单。
- **重置脚本**：`ops/reset_libtv_assets.mjs` 按 `projectName='LibTV 迁移素材'` 删除该批资产（连带 media 文件）并清空 manifest。
- **实测结论（2026-12-11）**：67 个文件 → 66 条资产（1 个源内完全重复跳过），35 图 / 27 视频 / 4 音频，全部带分辨率与时长、音频带波形峰值。`视频.mp4 ~ 视频_6.mp4` 与有描述名的片段时长分辨率相近，但帧级哈希对比确认**内容不同**，不做合并。
- **媒体目录清理原则**：只删除「无资产引用且内容与现存资产 sha1 完全一致」的副本（首轮导入失败残留），不做通配符批量删除。

---

## 8. 设置页信息架构（照 LibTV 七分区）

- **左侧导航七分区**（`SettingsSection`）：`general 通用 / models 模型 / agent 创作 Agent / canvas 画布 / cache 缓存 / notification 通知 / about 关于`；「模型」分区内含三个二级页签 `llm 大模型 / engine 生成引擎与工作流 / hardware 硬件与推荐`。旧入口 `'llm' | 'engine' | 'check'` 在 `setHardwareModalOpen()` 里统一映射到「模型 + 对应二级页签」，历史调用点无需改动。
- **三级模型选择**（`web/src/data/llmProviders.ts`）：供应商 → 模式（文本 / 视觉理解 / 生图 / 生视频）→ 模型。只有 `text` 模式写 `llmConfig`；`vision/image/video` 标注「受管」，直接跳「生成引擎与工作流」。内置引擎（llama.cpp）作为特殊供应商，带运行状态与启停；ComfyUI 作为受管供应商；「自定义」允许手填 Base URL。
- **模型目录唯一来源**：`llmProviders.ts` 从 `llmModels.ts` 的 `LLM_MODEL_CATALOG` 聚合供应商，保证输入栏模型胶囊与设置页看到同一份列表；`刷新列表` 调 `POST /api/llm/models` 透传服务商 `/models`（Anthropic 走 `/v1/models` + `x-api-key`）。
- **API Key 按供应商分别记**：localStorage `qiyu-llm-keys`，切换供应商不串 Key；本地引擎/ComfyUI 不写 Key。
- **新增后端接口**：`POST /api/llm/models`（拉模型列表）、`GET /api/system/info`（目录/体积/未引用文件/版本/运行环境）、`POST /api/system/cache/clean`（只删「此刻仍无任何资产或画布引用」的媒体文件，且仅限 `server/data/media`，导出目录不碰；UI 侧二次点击确认）。
- **通知**：`utils/settingsPrefs.ts`（localStorage `qiyu-settings`）+ `hooks/useCompletionNotifier.ts`，仅在开关打开且已授权时每 5s 轮询队列，按「最短耗时阈值」过滤后弹系统通知。
- **层级**：设置弹窗 `z-[90]`，必须高于右侧创作 Agent 抽屉（`z-[52]`）与队列抽屉（`z-[85]`），否则从抽屉里点「配置远程 API」会被抽屉挡住（已实测修复）。

---

## 9. 创作 Agent 角色化（对齐 LibTV 多 Agent）

- **角色目录单一来源**：`server/src/agents.js` 的 `AGENT_ROLES`（director 总导演 / screenwriter 编剧 / storyboard 分镜师 / promptsmith 提示词工程师 / editor 剪辑师 / skillkeeper 技能助手）。每项含 `directive`（英文，注入提示词改写的 system prompt）、`replyLead`（中文开场语气）、`capabilities`（设置页展示）。
- **生效范围（有意收窄）**：角色只影响 `enhancePrompt()` 的 system prompt 与 `runCreationAgent()` 的回复口径，**不改变画布 / ComfyUI 工作流结构**，也不动分镜数量与时长规则（避免"换个角色就换出片参数"的不可预期）。
- **接口**：`GET /api/agent/roles` 下发目录；`POST /api/agent/chat` 接受 `agentId`（缺省 director）。前端 `hooks/useAgentRoles.ts` 做模块级缓存 + localStorage `qiyu-agent-role`，创作 Agent 顶部横排切换、设置页 Agent 分区单选，两处共享同一份状态（`qiyu-agent-role-changed` 事件同步）。
- **模型配置入口收敛**：创作 Agent「大模型」分页不再嵌旧表单，改为状态摘要 + 「在设置中切换供应商 / 模式 / 模型」直达 `models` 分区；删除已无引用的 `web/src/components/LLMConfigPanel.tsx`，避免两套配置界面漂移。
- **实测（2026-12-11，内置 qwen4-35b-a3b）**：同一句「女孩雪夜推门进屋」在 `storyboard` 下输出广角平视 → 中近景仰拍的强对比切点，在 `promptsmith` 下输出更紧凑的高密度视觉词；两者均带各自 `replyLead`，说明角色指令确实进入了 system prompt。

### 角色 × 技能联动（第 9 节续）

- 每个角色在 `agents.js` 增加 `recommendedSkills`（技能 id 数组）：导演=电影光影/影调参考/通用负面词；编剧=角色设定提取/多角色不串/负面词；分镜=漫剧提示词体系/空间透视/真实物理运动/负面词；提示词=降噪去脏/真实皮肤/画面文字准确/负面词；剪辑=动作冲击帧/背景配乐/局部保持；技能助手=空（写规则的角色不该自带规则）。
- **覆盖保护**：`web/src/utils/agentSkillSync.ts` 用 localStorage `qiyu-agent-skills-auto` 记录「上次由角色自动套用的集合」。当前挂载为空或恰好等于该集合 → 切换角色时替换；用户手改过 → 保留并只提示（设置页可一键套用）。
- **以 store 最新配置为准**：`switchRole()` 读取 `useStudioStore.getState().llmConfig.activeAgentSkillIds`，不依赖抽屉本地 state（避免外部改动后判断失真）。
- 实测（CDP 走真实点击）：空挂载→分镜 自动套 4 个；分镜→提示词 替换为提示词角色 4 个；手动全选某组后再切剪辑 → 自定义被保留 ✅。测试后已把 `activeAgentSkillIds` 复位为空。

---

## 10. 创作 Agent 编排器（LLM 决策层）

- **结构**：`server/src/agentOrchestrator.js` —— 把「说什么」和「要不要动手」交给大模型，输出严格 JSON：`{"reply":"...","intents":[{"kind":"node|pipeline",...}]}`。`scriptEngine.runCreationAgent()` 先尝试编排器，返回 `null` 时**原样回落到**原有关键词路由（规则引擎），所以断网 / 关模型 / 输出跑偏都不会让 Agent 变砖。
- **动作白名单**（与前端 `executeAction` 对齐，别乱加）：`node`（nodeType 只能是 image/video/audio + prompt）、`pipeline`（story + shotCount 4-8 + durationSec 15-180，服务端用规则引擎补 breakdown）。最多 3 个动作。
- **兜底与纠偏**：
  - JSON 抽取用「括号配平」而非正则，能处理前后夹带说明文字；
  - 首次不成 JSON 会用更硬的措辞重试一次（temperature 0.2→0.1），实测 5/5 成功；
  - `reconcileClaims()`：模型爱"嘴上动手"——没有 intents 却在 reply 里声称"已创建/已放好"时，自动追加一句澄清，避免用户以为画布真变了。
- **多轮上下文**：前端把最近 6 条消息作为 `history` 传入（服务端拼成文本 transcript），所以"就定方向 A"这类指代能接上。
- **可观测性**：`STUDIO_AGENT_DEBUG=1` 打印每次尝试的失败原因（无 JSON / 解析失败 / 校验未通过 / 异常）；`STUDIO_AGENT_MODE=rules` 可一键关掉编排器退回纯规则。
- **前端**：每条回复下方显示来源（`LLM 编排 · <provider>` / `规则引擎 · 本地离线`），一眼能看出是模型答的还是兜底的。
- **实测（2026-12-11，内置 qwen4-35b-a3b）**：纯对话 3.2s 零动作；"就定方向 A 建视频节点"12.2s 给出 spawn_node 且 prompt 是完整 H3 三段式（冷蓝影调/6s 硬切/音景设计）；点动作按钮后画布节点 1→2 并落盘；关闭大模型后 0.3s 走规则引擎。测试节点已从项目里删除。

### 编排器动作扩展：update_node（第 10 节续）

- **新增动作** `update_node`：`{"kind":"update_node","nodeId":"...","prompt":"改写后的完整提示词"}`，用于「把刚才那个镜头改冷一点」这类迭代，而不是每次都新建节点。
- **防乱改**：`validatePlan(raw, allowedIds)` 要求 `nodeId` 必须出现在本次请求的 `canvasSummary.nodes` 里；前端执行前再校验节点是否还在画布（不在就报错不强改）。
- **上下文**：前端 `canvasSummary.nodes` 现在带 `id / kind / title / promptSnippet`（最多 16 个），system prompt 明确要求"改写必须用清单里的真实 id"。只给上下文不够——实测模型在没节点时会诚实说明"画布上没有视频节点"而不是瞎编 id，说明 grounding 生效。
- **实测（CDP 端到端）**：① Agent 建节点 → 节点出现；② "把刚才那个镜头改成白天正午暖光，构图和人物位置不要动" → 动作按钮「改为正午暖光版本」，点击后同一节点提示词由"雪夜推门…"改写为"正午雪天…"，节点数不变；画布 toast 显示「已改写「视频节点 1」的提示词」。测试节点已删除。

### 流水线动作加「分镜预览再确认」（第 10 节续）

- **动机**：`spawn_pipeline` 一次铺 9~11 个节点且不可回退，点错就得手动删一堆。现在点动作按钮只弹预览，确认后才真正落画布。
- **组件**：`web/src/components/PipelinePreviewModal.tsx` —— 逐行展示镜号 / 镜头名 / 景别 / 运镜 / 时长 / 画面摘要，可展开每条 H3 提示词；底部给「将创建 N 个节点（1 脚本 + 1 角色锚点 + N 视频 + 1 剪辑器）」并二次确认。取消不改画布。
- **两个踩坑**：
  1. 预览弹窗必须用 `createPortal(..., document.body)` —— 直接挂在抽屉内时，`libtv-glass` 的 `backdrop-filter` 会形成 containing block，`fixed inset-0` 被压成抽屉宽度（420px）。
  2. 遮罩的取消要判 `e.target === e.currentTarget`；只写 `onMouseDown={onCancel}` 会被子元素冒泡误触发，表现是"点确认却整窗关闭、节点没建"。同时给弹窗加 `data-keep-agent`，避免抽屉的外部点击监听把它一起关掉。
- **实测**：点动作按钮 → 弹窗出现且节点数仍为 1（未提前创建）；确认后 1 → 10（9 个新节点 + 原文本节点），抽屉保持打开；测试节点已清理。

### 批量改写 + 预览重排（第 10 节续）

- **`update_nodes`（批量）**：`{"kind":"update_nodes","items":[{nodeId,prompt}...]}`，最多 8 项；每项仍走 id 白名单 + prompt 长度校验。前端 `executeAction` 逐个 `updateNode`，缺失节点跳过并提示。`canvasSummary.selectedNodeIds` 会把用户当前选中的节点告诉模型，"这几个/选中的镜头"能对上。
- **预览重排**：`PipelinePreviewModal` 右上角加「镜头 / 时长 / 重排」，调用既有 `POST /api/script/breakdown` 重算分镜并回填，确认前可反复调；只影响预览，不落画布。
- **画布注入测试数据的坑**：`/api/project` 里 `nodes` 是顶层副本，页面真正加载的是 `canvases[activeCanvasId].nodes`。用脚本直接改 `nodes` 注入测试节点会导致"页面看不到、随后自动保存把节点冲掉"。测试要走 UI 创建，或同时改对活动画布的 nodes。
- **实测**：Agent 建 2 个镜头 → "统一改成夜景冷蓝调" → 两个节点提示词都被改写（✅✅）；6 镜头/30s 预览输入 4 镜头/20s 后点重排 → 预览变 4 行 20s，取消后节点数不变。测试节点已清理。

---

## 11. 繁体中文 / MCP 预留 / 数据目录切换 / 便携包

### 繁体中文（界面层）
- `web/src/utils/i18n.ts` 用 **opencc-js**（`cn → tw`）做字形转换，只处理带 `data-i18n` 的容器，跳过 `input/textarea/pre/code/option` 与 `.select-text`，所以画布节点、提示词、聊天内容不被改写。
- 已标记的界面范围：左侧栏（顶栏/图标栏/展开面板）、底栏、设置弹窗、创作 Agent 头部+角色条+分页+输入栏、流水线预览头尾、空画布引导、右键菜单/添加节点菜单。
- 切换用 `settingsPrefs.language`（zh-Hans / zh-Hant），`useLanguageSync()` 在 App 挂载；转换后的原文存 WeakMap，切回简体可精确还原；`MutationObserver` 负责新渲染节点。
- 坑：早期用手写简繁字表漏字（创/广/并），改为 opencc-js 后完整；`opencc-js` 已加入 web 依赖。

### MCP 预留（只存参数，不连接）
- `assetStore.getMcpConfig/saveMcpConfig` 存 `db.mcp`：`{enabled, transport(http|sse), host, port, note}`，默认 `127.0.0.1:7300`。
- 路由 `GET/POST /api/mcp/config`；设置页「创作 Agent」分区可改传输方式、地址、端口，文案明确「预留，不建立连接」。

### 数据 / 缓存目录切换
- `DATA_DIR = process.env.STUDIO_DATA_DIR || <root>/server/data`；媒体、资产、队列、项目都随该目录走。
- `GET /api/system/paths` 返回当前目录 / .env 覆盖值 / 默认目录；`POST /api/system/paths` 校验目录可写后把 `STUDIO_DATA_DIR` 写入 `.env`（保留其它键），返回 `requiresRestart`。
- 设置页「缓存」分区顶部卡片可直接输入并保存，提示「重启生效」；不支持热切换（运行中切换会让进程与目录不一致）。

### 便携安装包（packaging/）
- `packaging/build.ps1`：构建三平台解压即用包 —— `Windows-ARM64` / `Windows-x64` / `macOS-AppleSilicon`，包内自带对应架构 Node 运行时（v22.23.4）。
- 运行时缓存 `packaging/.cache/`，staging `packaging/.stage/`，产物 `packaging/dist/`，三者已在 `packaging/.gitignore` 忽略。
- 用 `tar --strip-components` 从官方 zip/tar.gz 里只取 `node(.exe)` 与 LICENSE，避免展开 2000+ 文件（沙箱会拦批量删除）。
- 启动器：Windows `启动工作台.cmd`（无 BOM + CRLF，`chcp 65001`，自动开浏览器，端口占用时直接开页面）；macOS `启动工作台.command`（LF + shebang，首次需 `chmod +x`）。
- 实测：win-x64 包解压后用包内 node 起服务，`/api/health`、`/api/system/paths`、`/api/mcp/config` 全 200；win-arm64 包 node.exe 为 ARM64、darwin 包为 arm64 Mach-O。

---

## 12. 运行依赖一键安装（ffmpeg / Python / ComfyUI）

### 为什么做成应用内安装而不是打进包
ComfyUI + PyTorch 动辄数 GB 且与平台/显卡强绑定（Windows CUDA 与 macOS MPS 的 wheel 完全不同），打进安装包既不现实也没意义。所以包保持 ~30MB，缺什么在设置页点一下装。

### 后端 `server/src/depInstaller.js`
- **安装位置**：`<项目根>/deps`（可用 `STUDIO_DEPS_DIR` 覆盖），不写系统目录、不需要管理员权限。三个依赖各占 `deps/ffmpeg`、`deps/python`、`deps/ComfyUI`。
- **后台任务**：`POST /api/deps/install` 立即返回 `jobId`，真正下载与解压在 Promise 里跑；`GET /api/deps/job/:id` 返回 `status/stage/percent/message/log[]`，前端 1.2s 轮询。任务保留 30 分钟。
- **下载源（按平台）**：
  - ffmpeg：win-x64 用 `ffmpeg-static` release 的 `.gz`（ffmpeg 与 ffprobe 各一份，共约 55MB）；**win-arm64 用 BtbN 的 `winarm64-gpl` zip**（ffmpeg-static 没有 arm64 Windows 资产）；darwin-arm64 用 `ffmpeg-static` 的 gz。
  - Python：`astral-sh/python-build-standalone` 的 `install_only` 包，按 `process.arch` 选 triple（x86_64 / aarch64-pc-windows-msvc、aarch64-apple-darwin），**优先 3.12**（wheel 最全），否则取最高版本。自带 pip。
  - ComfyUI：`codeload.github.com/comfyanonymous/ComfyUI/zip/refs/heads/master` 源码，解压后 `pip install -r requirements.txt`；Windows + NVIDIA 可勾选附加 `--extra-index-url https://download.pytorch.org/whl/cu124`。
- **装完写入 .env**：`FFMPEG_PATH` / `FFPROBE_PATH` / `COMFYUI_DIR` / `COMFYUI_PYTHON`，同时改写内存中的 `STUDIO_CONFIG`。ffmpeg 立即生效，ComfyUI 直接复用既有 `/api/comfy/start`。
- **探测**：`GET /api/deps/status` 会实跑 `ffmpeg -version`、`python --version`；ComfyUI 除了找目录，还探 `COMFYUI_URL/system_stats`（1.5s 超时），WSL 或手动安装的实例标记为「外部实例在线」，避免误导用户重复安装。
- **测试开关**：`STUDIO_DEP_NO_ENV=1` 禁止写 `.env`，用于隔离验证。

### 四个真踩到的坑
1. **GNU tar 把 `C:/...` 当远程主机**：从 Git Bash 派生的进程里 `tar -xzf C:/x.tar.gz` 报 `tar (child): Cannot connect to C: resolve failed`（退出码 2）。修复：以 tar 文件所在目录为 `cwd`，只传**相对路径**；跨盘时退回 `--force-local`。打包产物走 System32 的 bsdtar 不会中招，但从 Git Bash 或类似 shell 启动就会。
2. **zip 不能交给 tar 解**：Git Bash 的 GNU tar 不认 zip（`This does not look like a tar archive`）。改为**纯 Node 解压**（`unzipTo()`：读 EOCD 与中央目录，支持 store / deflate），不再依赖外部工具，也不需要 `--strip-components`。
3. **ffmpeg 路径被模块常量锁死**：`ffmpegService.js` 原本在加载时 `const FFMPEG = STUDIO_CONFIG.ffmpegPath`，装完必须重启。改为 `ffmpegBin()` 动态读取，装完立即生效。
4. **stderr 被日志过滤吞掉**：`run()` 之前只记录 `WARNING/ERROR` 开头的 stderr，tar 失败时看不到原因。现在 stderr 全量记录（加 `!` 前缀），失败必有可读原因。

### 前端
`web/src/components/settings/DepsSection.tsx` 挂在「模型 → 生成引擎与工作流」最上方：三条依赖各显示状态徽标（已就绪 / 未安装 / 外部实例在线）、版本、实际路径、体积预估，右侧「一键安装 / 重装 / 装本地副本」；安装中显示阶段、进度条与可展开日志（自动滚底）。

### 实测（2026-12-11）
- 隔离实例（`STUDIO_DEPS_DIR` + `STUDIO_DEP_NO_ENV=1`，端口 3195）：ffmpeg 装成功（155MB，ffmpeg 与 ffprobe 均可执行，版本 6.0-essentials）；Python 装成功（3.12.16 + pip 26.3.1）。
- 主实例（:3090，win32-arm64）：UI 真实点击「Python 一键安装」→ 进度跑到 100% → 状态变「已就绪 · 内置 deps/ · 3.12.16」，路径 `deps/python/python.exe`，`.env` 写入 `COMFYUI_PYTHON`。截图见 `ops/shots/deps-python-running-dark.png` 与 `settings-engine-*.png`。
- ComfyUI 链路验到「下载 13.2MB → 解压 1388 个文件 → pip 就绪 → 开始 collect」；本机已用 WSL 跑 8188，界面显示「外部实例在线」，未做完整 PyTorch 安装（Windows ARM 上 torch 轮子不全，装了也没用）。
- 三个包重新打出并核对：包内**不含 deps/**（0 个文件），`dist` 含「一键安装」文案，README 增加依赖说明；包内 `app/server/src/depInstaller.js` 存在，独立解压后 `/api/deps/status` 三项均「未安装」且 `depsDir` 指向 `app/deps`（全新机器应有的状态）。

---

## 13. 剧本 → 分镜 → 资产 → 视频 链路（对齐 LibTV）

### LibTV 侧挖到的关键结构（`resources/app.asar`）
- 画布节点类型（i18n 键 → 中文）：`text` 剧本/广告词、`image` 海报/分镜/角色设计、`video`、`videoClip`（多片段合一）、`videoSwitch`（动作迁移/替换主体）、`audio`、`script` / `script-v2`（**创意脚本、生成故事板**）、`shotBreakdown`（逐帧拉片：拆解视频的风格/运镜/音频）、`directorStudio`、`directorConsole`（`director-console-3d`，**搭建 3D 场景截图作构图参考**）、`materialLens` / `materialStyle`、`reference`、`spaceScene720`。
- 另有 **导演台 AI 识图**「图片 → 场景角色+道具」（OpenAI 兼容 chat completions）、**Character Library**（虚拟角色库 / 通用角色库）与 **User Character**（角色造型室），以及资产看板 `useCanvasAssetBoardModeSync`。
- 结论：LibTV 的成片链路是「脚本节点（剧本/故事板）→ 分镜 → 角色/场景/道具资产（含角色库复用）→ 图生图/参考生成 → 每镜视频（VideoSwitch 做主体替换）→ VideoClip 拼接」，与用户描述的流程一致。

### qiyu-studio 原有差距
- `breakdownScript()` 是**规则模板**（场景库 + 景别轮转），不看剧本内容，也不产出资产。
- 只有 1 个「角色锚点」节点，来自全局 `characters[0]`，没有场景/道具，也不按分镜绑定。
- 文本节点只能手写，没有「一句话生成剧本」。

### 本次实现
1. **`server/src/storyboardEngine.js`**
   - `writeScriptLlm()`：一句话梗概 → `{title, logline, style, characters[], scenes[], props[], beats[], scriptText}`；system prompt 约束「look 必须可视化」，因为要直接拿去生图。
   - `storyboardLlm()`：剧本 → `{shots[], assets{characters,scenes,props}}`；每镜带 `characters/scene/props` 引用名，`h3Prompt` 三段式。
   - 严格 JSON + **括号配平抽取**；首次不成 JSON 用更强措辞（temperature 0.5→0.15）**重试一次**；仍失败回落 `breakdownScript()` 并在 `warning` 里透传原因（`mode: 'llm' | 'rules'`）。
   - 踩坑：分镜输出在 `maxTokens 2600` 时被截断（6 镜 × 长 h3Prompt），表现为「模型没有返回 JSON」。放宽到 4000 并把 h3Prompt 限制在 110 词后稳定通过（实测 6 镜 50s）。
2. **接口**：`POST /api/script/write`（未启用大模型直接 400 提示去设置页）、`POST /api/script/storyboard`。
3. **store `spawnAssetPipeline()`**：剧本节点（原地复用）+ 角色(1:1)/场景(16:9)/道具(1:1) 三行图片节点 + 每镜视频节点（ref2va）+ 剪辑器；连线顺序固定「角色 → 场景 → 道具」，保证 `<Picture n>` 序号稳定；铺完自动 `fitView`（否则新节点在视口外，看起来像没反应）。
4. **ScriptPanel**：新增「AI 写剧本」按钮 + 风格输入；分镜改走大模型并显示「大模型分镜 / 规则引擎兜底」徽标；新增**资产清单**（人物 / 场景 / 物品三列 chips，可勾选、全选/全不选），未勾选的资产不铺到画布；「按资产铺画布」。
5. **NodeCard 文本节点**：底栏新增「AI 写剧本」，直接用当前文本当梗概生成完整剧本（满足「文本框也能直接生成」）。

### 实测（2026-12-11，qwen4-35b-a3b）
- `/api/script/write`：18s，产出《雨夜胶片》，3 角色 / 4 场景 / 3 道具 / 6 场，含台词。
- `/api/script/storyboard`：50s，`mode: llm`，6 镜，资产 4 角色 / 5 场景 / 4 道具；镜头 `#1 全景/固定机位 scene=雨夜窄巷 chars=[阿澈] props=[胶片铁盒,有线耳机]`。
- CDP 全链路：新建脚本节点 → AI 写剧本（358 字）→ 拆镜（资产 12 / 镜头 6）→ 按资产铺画布：**节点 2 → 21**（1 剧本 + 12 资产图 + 6 视频 + 1 剪辑器），连线 34 条，`镜头 1` 入边 = 剧本 + 阿零 + 线人 + 场景 + 道具，顺序正确；console error 0。
- 测试产物已清理（画布回到原有 1 个图片节点）。

### 尚未做（下一步）
- **资产图一键批量生成**：现在资产节点已就绪（prompt/比例/模型设定齐全），但仍需逐个点生成；批量需要把 `NodeFloatingConsole` 的 spec 编译逻辑抽出来。
- 「用资产图做每镜首帧」目前靠 ref_image 参考（ref2va）；若要严格的 FLF2V 首尾帧连续性，需要资产图先出图再做帧间传递。

### 资产图一键批量生成（第 13 节续）

- **store `generateAssetImages(scriptNodeId)`**：从 `scriptData.assets` 拼出「角色/场景/道具 · 名字」标题，匹配画布上的 image 节点，逐个组装生成 spec（kind/prompt/aspect/resolution/modelPreset/steps/cfg/seed…）后走 `POST /api/generate/batch` 一次性入队；返回前把节点标记 `queued`、JobId 回填，避免重复点击；失败标 `failed` 并把错误写进 statusMessage。
- **面板入口**：资产清单右上角「生成全部资产图」。若画布上还没有资产节点，会**先自动铺一遍**（`spawnAssetPipeline`）再提交，等于「勾选 → 一键出全套定妆/空镜/道具」。
- **只生成勾选的**：沿用资产清单的 chips 勾选状态，配合「全选 / 全不选」可只做某几个角色。
- **实测（隔离实例 :3197，独立数据目录）**：剧本 1 镜 + 2 资产 → 点「生成全部资产图」→ 队列 2 任务同时跑 → **60s 内两张都 completed**，节点 `mediaUrl` 已回填，画布上直接看到角色定妆（深蓝风衣短发女）与雨夜霓虹窄巷两张图，连线齐备；console error 0。测试实例与数据已删除，未污染主库。
- **遗留**：批量生成用的是节点既有默认参数（`h3-image-int8` / 1K），暂不支持"每类资产用不同模型"；若某类资产需要特定 LoRA，先在节点上挂好再点批量。

### 镜头首尾帧衔接（FLF2V，第 13 节续）

- **两种衔接方式**（分镜表头部切换，写入 `scriptData.linkMode`）：
  - `ref` 参考图一致：每镜 ref2va + 资产图作为 `<Picture n>` 参考（原有行为）；
  - `chain` 首尾帧连续：第 1 镜仍 ref2va，其后每镜 `flf2v`（预设 `h3-fl2va-turbo8`），并建立 `镜头 N-1 → 镜头 N` 的 `first_frame` 连线。
- **真正生效的关键是 `dependsOnNodeIds`**：只画连线不够，`generateShotVideos(..., 'chain')` 会给第 N 镜的 spec 带上 `dependsOnNodeIds: [上一镜节点]`，服务端 `queueManager` 才会把上一镜产物的 `lastFrameUrl` 注入为本镜 `firstFrameUrl`（`chainOutputs` 机制）。漏了这一步时任务照样能跑，但两镜各画各的——这一点必须实测才能发现。
- **`generateShotVideos`**：按 `镜头 N ·` 标题匹配视频节点，chain 模式走 `POST /api/generate/chain`（一次提交、串行执行），ref 模式走 `/api/generate/batch`（并行）。
- **面板入口**：分镜表头部「生成全部镜头」；若还没铺画布会先自动铺。

#### 实测（隔离实例 :3198，独立数据目录）
| 项 | 结果 |
|---|---|
| 链路任务 | `chain-bf763927` #1/2 completed → #2/2 才转 running（严格串行） |
| 第 2 镜 spec | `sourceMediaUrl = /media/lastframe_19b92e63.png`，正是第 1 镜的末帧 |
| 帧级相似度（SSIM） | 第 1 镜末帧 vs 第 2 镜首帧 = **0.898**（同一帧对照 0.946）≈ 无缝；未加依赖时只有 **0.295** |
| 产出 | 两镜各 960×544 / 5.17s，末帧均自动抽取，画布上两个视频节点都出片 |
| console error | 0 |

#### 过程中修掉的三个问题
1. **`linkMode` 没写进 scriptData**：铺画布时 scriptPayload 漏了该字段，重开面板就退回 ref（表现为「明明选了首尾帧，提交的却是并行参考」）。
2. **推理步数取错**：`steps` 用了 `node.advanced.steps`（默认 20），把 turbo4/turbo8 预设拖成 20 步，5 秒镜头渲染 6 分钟以上。改为「预设步数优先，其次节点值」，`presetSteps()` 统一解析。
3. **链路上限没标依赖**（见上）：补 `dependsOnNodeIds` 才真正传帧。

> 备注：`generateShotVideos` 里 `autoFreeVram` 统一为 false，链路中释放显存会把下一镜逼到冷启动；最后是否释放交给用户手动或末镜之后的清理逻辑。

### 资产库跨项目复用（角色 / 场景 / 道具，第 13 节续）

- **一套库、三种类别**：沿用既有 `db.characters`，给 `CharacterItem` 加 `kind: 'character' | 'scene' | 'prop'`（旧数据无 kind 一律按人物），并加 `source` 说明来源。资产库弹窗里场景/道具带对应徽标。
- **入库**：图片节点右上角工具条新增「存入资产库」，按标题前缀自动归类（`角色 ·` / `场景 ·` / `道具 ·`），带 name / prompt / imageUrl / kind，写进全局库并刷新前端。
- **复用**：ScriptPanel 打开时拉库并建索引 `kind:name → imageUrl`；资产清单对齐后，同类别同名的资产会标 **📚**（组标题显示「· 库 N」）。
  - 铺画布时，带 `imageUrl` 的资产节点**直接挂上库图**（状态 completed），不再渲染；
  - 「生成全部资产图」会**跳过已有图的节点**，toast 里写明「跳过 N 张已有图」。
- **库数据晚到时也对齐**：`useEffect([libraryIndex])` 监听库变化，若现有清单里存在未绑定的同名资产，自动补上 `imageUrl` 并写回 `scriptData`——否则从旧数据打开的面板不会复用库图（这是第一版实测没生效的原因）。
- **实测（隔离实例 :3201，独立数据目录）**：
  - 库里有「阿零（带图）」，剧本资产同名 → 面板显示「人物资产（1 · 库 1）」「📚 阿零」；
  - 铺画布后 `角色 · 阿零` 节点 `status=completed, mediaUrl=/media/libseed.png`（**零渲染**）；
  - 点「生成全部资产图」→ 活跃任务只有 **1** 个（场景），角色被跳过；
  - 对角色节点点「存入资产库」→ 库条目 3 → 4，新增条目 `阿零 / character / img`；
  - console error 0。测试实例与数据已删除。

> 备注：库是**全局**的（`db.characters`），与项目无关，所以换项目、换画布都能直接复用；同一个角色在不同片子里沿用同一张定妆图，就是 LibTV「角色造型室」那套一致性做法。

---

## 14. 实机全流程演示 + 多窗口覆盖保护

### 实机跑通（主实例 :3090，新建「实机演示 12-11」画布）
一句梗概 → AI 写剧本（384 字）→ 拆镜 3 个 + 抽资产 11 项（3 角色 / 4 场景 / 4 道具）→ 生成全部资产图 → 首尾帧连续生成 3 镜。

| 阶段 | 实测 |
|---|---|
| 写剧本 | qwen4-35b-a3b，约 20s，384 字（3 场，含台词） |
| 拆镜+抽资产 | 约 50s，3 镜 / 11 资产 |
| 资产图 11 张 | 1024×1024（角色/道具）、1280×736（场景），总耗时约 5.5 分钟 |
| 3 镜串行渲染 | 10.12s / 10.83s / 8.71s，严格 #1→#2→#3，全部 completed |
| 产物 | 11 图 + 3 视频均进入资产库（`/api/assets` 可查），console error 0 |

### 事故与根因：项目被旧页面覆盖
演示结束前后，另一个开着的页面把**它内存里的旧项目**整包 POST 回来，导致演示画布从库里消失（作品文件还在 `media/`，资产库 20 条仍在；`data/db.backup-170708.json` 为演示前备份）。

根因有两处：
1. `saveProject` 无条件覆盖，没有版本号；
2. 前端有**两条保存路径**——`saveToServer()` 与一个 1.8s 防抖的自动保存订阅。只给前者加版本号时，自动保存仍会裸奔覆盖（第一版修复后实测又覆盖了一次才定位到）。

### 修复：项目乐观锁
- `db.projectRevision` 自增；`GET /api/project` 返回 `revision`；`POST` 接受 `baseRevision`，不一致返回 **409 + 服务端最新项目**。
- 前端 `projectRevision` 由 bootstrap 记录，**两条保存路径都带 `baseRevision`**；收到 409 时统一走 `adoptRemoteProject()`：采用服务端最新状态 + toast 提示，并停止覆盖。
- 实测：页面加载（rev 0）→ 外部写入（rev 1）→ 页面改动触发自动保存 → 页面自动切到「外部窗口改名 / 外部画布」并提示；**服务端仍是 rev 1 的外部版本**，未被旧页面冲掉。

> 提醒：`data/` 不在版本库里，也没有自动备份机制。这次之前我手动存了 `db.backup-170708.json`；后续建议把「每日备份 db.json」做进服务（未做）。

---

## 15. 本地快速启动器（桌面窗口）

### 入口
- 桌面：`Qiyu Studio 启动器.cmd`（保留原 `Qiyu Studio.cmd` 作为"一键启动+开浏览器"的快捷方式）
- 链路：桌面 cmd → `C:\Users\001\qiyu\qiyu-launcher.ps1`（ASCII 转发器，只存一行项目路径） → `qiyu-studio\ops\quick-launch.ps1`（真正的启动器）
- 转发器的意义：桌面/快捷方式只引用 ASCII 路径，项目目录改名时只改一行

### 功能（菜单）
```
1 启动并打开工作台（默认）      4 接口自检（跑流程前先点）
2 仅启动服务（不开浏览器）      5 打开日志目录
3 刷新状态                      6 停止全部服务
```
- **状态面板**：Studio 3090 / ComfyUI 8188 / 内置引擎 11435 三项探活 + 运行依赖（FFmpeg / Python / ComfyUI，含版本与"外部实例在线"）+ 当前画布节点数 / 资产条数 / 项目 revision。
- **接口自检**：逐个 GET `/api/project`、`/assets`、`/prompt-skills`、`/agent/roles`、`/llm/config`、`/local-engine/status`、`/deps/status`、`/queue`，失败标红并计数——出问题时先点这个，能一眼看出是服务没起还是某个接口挂了。
- 非交互动作：`-Action status|api|start|stop|logs`，`-Action start -NoBrowser` 供脚本/自动化调用。

### 编码踩坑（重要）
Windows 控制台默认 CP936，而脚本文件编码与 PowerShell 解析方式一旦错配，中文会变成 `?` 或 `锟斤拷`。中途出现过三种错法：
1. UTF-8 无 BOM → PS 5.1 按 ANSI 解析 → 引号被吃掉、语法报错；
2. 把 UTF-8 BOM 文件按 GBK 读再写 → 中文变 655 个 `?`（不可逆）；
3. 强制 `chcp 65001` 但文件仍按 GBK 读 → 部分行乱码。

**最终方案**：脚本界面文案全 ASCII（英文），文件用 UTF-8 **带 BOM** 保存（只做字节级 BOM 前置，绝不二次转码），项目路径里的中文靠 BOM 正确解析；API 返回的中文不打印。这样在任何代码页下都不会乱码。

> 验证记录：`-Action status` / `-Action api` / 桌面 cmd 传参 / 菜单 `0` 退出，均无乱码；`-Action start -NoBrowser` 在服务已运行时正确跳过并打印 "Studio is ready"。

## 16. Agent ↔ 画布联动：剧本落成文本节点

### 问题
用户在创作 Agent 里说「帮我生成剧本」，回复很漂亮，但画布上什么都没出现。

根因三层：
1. 编排器动作白名单只有 `image / video / audio`，**根本没有文本节点这一类**，模型想动手也无处可落；
2. 编排器 `maxTokens: 900`，写剧本必被截断 → JSON 解析失败 → 静默回落到规则引擎；
3. 规则引擎的正则把「剧本 / 故事」划进 `wantsPipeline`，只会推一条「一键搭建流水线」，且要再点按钮 + 确认预览才有东西。

### 改动
- `agentOrchestrator.js`
  - 新增动作 `kind:"text"`：`{title, content}`，正文上限 4000 字（够 1200~1500 字剧本）。
  - system prompt 增加第 3 类动作与判断规则：**要剧本/文案/旁白 → 必须给 text 动作并把正文写全，reply 只写 3-6 行摘要**，不许把全文重复贴进回复。
  - `maxTokens` 按消息类型分级：长文本 4200 / 普通对话 1200；超时也分级 240s / 60s。
  - `withModelLoadRetry()`：内置引擎刚拉起时 `/v1/chat` 返回 503 `Loading model`（35B 要加载 1~3 分钟），等 20s 重试一次，而不是直接降级——用户往往就在刚开机时提问。
- `scriptEngine.js`
  - 编排结果转发 `spawn_text`；规则引擎新增 `wantsDoc` 分支（与 `wantsPipeline` 互斥）：只要文字就调 `writeScriptLlm` 写剧本并落到文本节点。
  - `wantsPipeline` 正则去掉「剧本/故事」，改为按「长视频/短片/分镜/成片/搭/铺/流水线…」判断，避免「写个剧本」被误判成搭流水线。
  - `writeScriptLlm` 失败（引擎加载中 / 无 Key）时，兜底内容不是一句原话，而是「原话 + 四场分场骨架 + 失败原因」，画布上仍是一份可改的稿子。
  - 动态 `import('./storyboardEngine.js')`：该模块静态依赖本模块，静态互引会成环。
- `AgentDrawer.tsx`
  - `executeAction` 新增 `spawn_text`：建 560×560 文本节点（`width/height` 经 `{...base, ...overrides}` 覆盖生效），**按当前 pan/zoom 反算世界坐标，把节点摆在视口中心**（抽屉占右侧 420px，中心左移），再 `setViewport` + `selectNodes` 瞄准它。
  - **剧本类动作自动执行**，不用再点按钮；动作按钮执行后转绿显示「· 已放到画布」。
- `storyboardEngine.js`：`writeScriptLlm` 的 `maxTokens` 1600 → 2600（8 场剧本不再被截）。

### 验证（真实浏览器，Edge + puppeteer-core）
输入「帮我写个剧本：外卖员暴雨夜送最后一单，电梯里遇到等不到人的老太太」：
- 约 40s 后画布节点 1 → 2，文本区 **1861 字**，toast「已生成《最后一单》文本节点（1861 字）」；
- 截图确认节点在画布中央完整可见，右侧 Agent 抽屉不遮挡，底部保留「AI 写剧本 / 文生视频 / 文生图」工具栏。

> 规则模式（`STUDIO_AGENT_MODE=rules`）三分流复测：写剧本 → `spawn_text`(518 字)、写旁白 → `spawn_text`(633 字)、说「铺成 6 个镜头流水线」→ `spawn_pipeline`，互不串台。
