<div align="center">

# AI短片/漫剧工作台

**本地 ComfyUI 无限画布 AI 视频工作台 · 从一句话到成片的全链路**

无限画布 · 音画同步 · 剧本→分镜→资产→视频 · 768P 原生出片 · 一键部署

![version](https://img.shields.io/badge/version-v1.2.0-6ea8fe?style=flat-square)
![platform](https://img.shields.io/badge/platform-Windows%20ARM64%20%2F%20x64-8a63d2?style=flat-square)
![device](https://img.shields.io/badge/developed%20on-RTX%20Spark%20%C2%B7%20EdgeMesa%20N%20AI%2B-76b900?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-3fb950?style=flat-square)
![backend](https://img.shields.io/badge/backend-ComfyUI%20%2B%20MiniMax%20H3%20%2B%20Wan2.2-d29922?style=flat-square)

</div>

---

> **Windows 更新包** · [下载视频连续性修复版](https://github.com/DearPar/MJ-Studio/releases/tag/v1.2.0-motion-windows)
> 提供 x86、x64、ARM64 安装版和便携版，含普通版与依赖版。对应源码提交 [79248b6](https://github.com/DearPar/MJ-Studio/commit/79248b64e5a162c77330bca22134997503d68535)。Windows 真机运行尚未验证。

## 这是什么

**AI短片/漫剧工作台** 是一套运行在本机的 AI 短片与漫剧创作工作台。它以「无限画布 + 节点」的方式组织创作流程，通过 HTTP / WebSocket 直连本地 **ComfyUI**，把 **MiniMax H3**（音画同步、24fps、32kHz 立体声）、**万相 Wan2.2**（5B / 14B）、**MOSS-Image** 与各类超分模型包装成可拖拽、可连线的创作画布。

它的目标不是「生成一段视频」，而是**把一部短片的完整工序搬进一个界面**：写剧本 → 拆分镜 → 抽角色/场景/道具资产 → 批量出图 → 逐镜出视频 → 拼接成片。中间任何一个环节都可以停下来改，改完继续。

所有推理都在你自己的机器上完成——没有云端排队，没有按次计费，素材不出本地。

> 🖥️ 本项目全部开发、调试与性能标定均在 **RTX Spark（微星 EdgeMesa N AI+）** 上完成，完整实测参数见 [开发与验证环境](#开发与验证环境)。

<div align="center">

![主界面](docs/screenshots/01-canvas.png)

<sub>一部 6 镜短片的完整链路：剧本 → 剧本生成器 → 3 张角色定妆 → 6 个镜头 → 剪辑器，全部在画布上连线</sub>

</div>

---

## 效果演示

下面这支 31 秒短片《晚风穿过广播站》由本项目在本机完成：一句话写剧本 → 拆成 6 个分镜 → 出 3 张角色定妆图 → 逐镜渲染 → 拼接导出。全部镜头 960×544 / 24fps / 含 32kHz 立体声，无任何外部素材。

<div align="center">

![演示](docs/media/demo.gif)

<sub>GIF 为成片前 5.5 秒抽帧 · 完整成片见 [docs/media/demo-film.mp4](docs/media/demo-film.mp4)（6 镜 / 31s）</sub>

</div>

---

## 核心能力

### 一句话到成片：全链路漫剧流水线

v1.1.0 的主线能力。四个动作串起一部片子的全部工序：

| 步骤 | 做什么 | 实现要点 |
|---|---|---|
| **① 写剧本** | 一句话梗概 + 风格 → 分场剧本（含台词） | 大模型生成；不可用时回落到「原话 + 四场骨架 + 失败原因」，画布上永远有一份可改的稿 |
| **② 拆分镜** | 剧本 → 镜头表 + 角色/场景/道具资产清单 | 每镜带景别、运镜、资产引用与三段式 H3 提示词；严格 JSON + 括号配平抽取，失败自动重试一次 |
| **③ 铺画布** | 勾选资产 → 一键生成资产节点与每镜视频节点并连线 | 连线顺序固定「角色 → 场景 → 道具」，保证 `<Picture n>` 序号稳定；铺完自动 `fitView` |
| **④ 出片** | 批量出资产图 → 逐镜出视频 → 剪辑器拼接 | `ref` 模式并行（多图参考）、`chain` 模式串行（首尾帧连续） |

细节能力：

- **资产库（跨项目）**：角色 / 场景 / 道具三类统一入库，换项目、换画布直接复用定妆图；同名的库资产铺到画布时**零渲染**直接挂图，批量生成时自动跳过。
- **首尾帧链式（FLF2V）**：`chain` 模式下上一镜末帧自动注入下一镜首帧（实机 SSIM ≈ 0.898，未加依赖时只有 0.295），保证镜头之间「接得上」。
- **AI 写剧本入口**：脚本面板与文本节点底部都能直接触发生成，产物落在画布上的文本节点里。
- **创作 Agent 联动**：在 Agent 里说「帮我写个剧本」，剧本会直接以文本节点出现在视口中央，不用再点按钮。

<div align="center">

![分镜表与资产清单](docs/screenshots/02-script-panel.png)

<sub>剧本生成器面板：上半是角色 / 场景 / 道具资产清单（勾选后铺画布），下半是结构化分镜表，每镜带景别、运镜、时长与三段式提示词</sub>

</div>

### 无限画布创作

9 类节点自由连线：文本、剧本生成器、图片、视频、3D 导演台、剪辑器、音频、Skill 技能、LoRA 权重。支持多画布标签页、撤销重做、框选多选、缩放平移、缩略图导航、流水线预览；左侧「节点列表」可按名称搜索并一键把节点居中。

### MiniMax H3 全模态适配

| 模式 | 说明 |
|---|---|
| 文生视频 / 图生视频 | 单图驱动，首帧可控 |
| 首尾帧接续 (FLF2V) | 给定首帧与尾帧，模型补全中间运动 |
| 多图参考 (Ref2VA) | 自动绑定 `<Picture 1..N>` 多角色参考图，`ref_image_size="max"` 保留 2048px 短边细节 |
| ControlNet Union 2.0 | 结构控制（深度 / 边缘 / 姿态） |
| 原生音轨 | 单次前向同步生成 32kHz 立体声拟音与配乐 |

**画质档位**：480P / 544P / 768P。768P 走原生 `res_multistep + beta` 调度 + `BlockSparseAttention (sol-attn)` 稀疏加速 + `CRF 17`；低分辨率档位可自动接 3D Latent Upscaler 二阶段重绘至 768P（比盲像素超分更保五官）。

<div align="center">

![视频节点](docs/screenshots/03-video-node.png)

<sub>视频节点：选中即出参数控制台，档位 / 模式 / 画幅 / 时长 / 批量数 / 原生音轨都在一行里，右下角实时给显存估算</sub>

</div>

### 万相 Wan2.2：5B 与 14B 都已内置画布

两代模型与 H3 共用同一套节点、队列与显存估算，切换只改一个下拉框。

| 档位 | 模型 | 采样 | 能力 | 门槛 |
|---|---|---|---|---|
| **5B 文生/图生** | `wan2.2_ti2v_5B_fp16` + `umt5` + `wan2.2_vae` | `uni_pc` / cfg 5 / shift 8 / 20 步，24fps，帧数 `4k+1` | 文生视频、首帧图生；无音轨 | 约 9.3G 权重 |
| **14B 4 步快速** | high+low 双 fp8 + lightx2v LoRA ×2 | 0→mid 加噪、mid→total 不加噪，cfg 1 / shift 5，16fps | 文生 / 图生 / 首尾帧 | 约 28.5G 常驻，建议 40G+ |
| **14B 20 步原版** | 同上无蒸馏 | 双段采样，cfg 4 / shift 8 | 同上，动态更足、约 5 倍耗时 | 同上 |

- **尺寸**：384P 640×384 · 480P 832×480 · 544P 960×544 · 768P 1280×704
- **VAE 有坑**：5B 用 `wan2.2_vae`，14B **必须** `wan_2.1_vae`；14B 图生必须走 `WanImageToVideo`（不是 5B 的 `Wan22ImageToVideoLatent`）
- **缺权重不静默失败**：直接报中文错误并给出下载指引

14B 实测（RTX Spark，832×480 · 2s / 33 帧）：4 步档约 **42 秒**，20 步原版约 **3 分 45 秒**；三种模式（t2v / i2v / flf2v）均已真实出片。

### 模型中心与引擎管理

- **ModelScope 国内镜像直下**：搜索、下载、进度与断点续传都在界面里
- **多模型切换**：主权重文件可按节点指定，显示体积与所属系列，跨系列标黄警告
- **严格回退**：指定的权重不存在时回退预设，**绝不静默换成别的权重**
- **引擎自动探测**：`8188 / 8189 / 8000 / 8190` 全部探测，能认领已在运行的外部实例（含 WSL），按端口探活，避免重复 spawn 抢显存

### 提示词工坊与 Skill 体系

- **工坊**：选模板 → 填出片类型 / 风格 / 题材 → 生成 → 一键写入当前节点；可「不使用模板」按通用影视公式直出
- **导入**：`.md / .txt / .json / .docx` 整包导入（单次最多 60 个，`.docx` 自动抽取正文；旧版 `.doc` 明确拒绝并提示另存）
- **分组**：技能按画质 / 角色 / 构图 / 物理 / 音频等类别分组展示
- **护栏**：H3 为 `BasicGuider (CFG = 1.0)` 无负面分支，编译器内置防否定词反噬校验；小模型改写后必须通过 `hasMetaEchoOrPoison()` 校验，否则降级到确定性三段式合成器

### 创作 Agent

多角色分工（编剧 / 导演 / 分镜师等）+ LLM 编排层：模型只输出结构化动作（文本 / 图片 / 视频 / 流水线），由前端执行并落到画布。支持 OpenAI 与 Anthropic 两种协议、本地 Ollama、内置引擎（模型加载中的 503 会自动重试，不直接降级）。

<div align="center">

![创作 Agent](docs/screenshots/07-agent.png)

<sub>右侧 Agent 抽屉：角色条可切换身份，对话里直接说要什么，剧本 / 图片 / 流水线会落到画布</sub>

</div>

### 本机检验与模型推荐

设置弹窗第二标签：显存 / 内存 / ComfyUI 在线 / 已装权重四张卡 + 按显存分档的推荐模型表（已装 · 待下载 + ModelScope 搜索）+ 工作流就绪度与排障依据。万相 5B 标注「画布已内置」，14B 在显存不足时标红「不推荐」。

<div align="center">

![硬件与推荐](docs/screenshots/06-settings-hardware.png)

<sub>硬件与推荐：显存 / 内存 / ComfyUI / 已装权重一次看清，下面是「按显存推荐」与工作流就绪度，缺什么直接标出来</sub>

</div>

### 运行依赖一键安装

应用内安装 **ffmpeg / Python / ComfyUI**：装到项目 `deps/`，不写系统目录、免管理员权限；后台任务 + 阶段进度 + 可展开日志；装完自动写回 `.env` 立即生效。ComfyUI 若已在 WSL 或手动跑着，界面显示「外部实例在线」，不会误导重复安装。

<div align="center">

![生成引擎与工作流](docs/screenshots/05-settings-engine.png)

<sub>设置 → 模型 → 生成引擎与工作流：三条依赖各自就绪状态、实际路径与一键重装，下方是所有内置工作流的在线校验</sub>

</div>

### 算力可切换

本地 ComfyUI 与任意远程 ComfyUI（仙宫云 / AutoDL / RunPod）一键切换。没有高配显卡也能用——本地只跑画布前端，推理走云端。

### 生成历史与资产库

所有产出自动归档，支持预览、复用、导出；整库可备份为 JSON / zip 并导入还原。

<div align="center">

![资产库](docs/screenshots/04-assets.png)

<sub>生成历史：角色定妆、场景空镜、镜头成片按时间铺开，带分辨率与时长，点一下就能拖回画布复用</sub>

</div>

### 桌面分发与稳定性

- **NSIS 安装程序**（ARM64 / x64）+ 桌面 exe 启动器；卸载时 `RMDir /r` 后再加一层系统清理，避免只读/长路径残留
- **便携包**：Windows ARM64 / Windows x64 / macOS Apple Silicon，包内自带 Node 运行时，解压即用
- **快速启动器**：状态面板（Studio / ComfyUI / 内置引擎 + 依赖 + 画布统计）、接口自检、日志目录、一键启停
- **项目乐观锁**：多窗口同时编辑时，后保存的一方收到 409 并自动采用服务端版本，不再互相覆盖
- **界面语言**：简体 / 繁体中文（opencc 字形转换，只作用于界面文案，不改写提示词与正文）
- **数据目录可切换**：媒体 / 资产 / 队列 / 项目随 `STUDIO_DATA_DIR` 走

---

## 快速开始

### 方式一：安装包（推荐）

本次更新请从 [Windows 视频连续性修复版](https://github.com/DearPar/MJ-Studio/releases/tag/v1.2.0-motion-windows) 下载。安装包以 `Qiyu-Studio` 命名，校验文件也在该页面。

历史版本的下载说明见下表，原始安装包保留在 [v1.2.0](https://github.com/DearPar/MJ-Studio/releases/tag/v1.2.0)。

| 你的机器 | 下载 | 说明 |
|---|---|---|
| Windows 11 **ARM64**（骁龙 X / RTX Spark 等） | `AI短片漫剧工作台-Setup-arm64-v1.2.0.exe` | 713 MB · 内置 llama.cpp 引擎；装完桌面直接双击启动，免 Node / npm |
| Windows **x64 / x86**（Intel / AMD） | `AI短片漫剧工作台-Setup-x64-v1.2.0.exe` | 695 MB · 同上；ComfyUI 建议跑在 WSL2 或本机 Python |
| 想连 ComfyUI + 模型一起装好（**ARM64**） | `MJ-Studio-ARM64-Installer-v1.1.0.zip` | 124 MB · 7 阶段全家桶，PyTorch 走 cu134 → cu130 |
| 想连 ComfyUI + 模型一起装好（**x64**） | `MJ-Studio-x64-Installer-v1.1.1.zip` | 94 MB · 同样 7 阶段，PyTorch 走 cu128 → cu118 自动回退 |

> 自 v1.2.0 起，`Setup` 安装程序**内置 llama.cpp 引擎**（含 CUDA 13 运行库），首次启动的环境体检里可直接下载对话模型（4.7–17 GB）后一键启用；**不含模型权重**——生成模型（H3 套件约 78 GB、万相 5B 约 17 GB 等 10 项）在「设置 → 模型 → 生成模型」区一键下载，自动放入 ComfyUI 的 models 目录。已手动跑着 ComfyUI 的，界面会显示「外部实例在线」。
> 两个 7 阶段包结构相同（预检 → WSL → PyTorch → ComfyUI → 模型 → 工作台 → 校验，中断可续跑），靠包内 `install/package-arch.txt` 区分架构；拿错包会在预检阶段被拦下并提示该下哪个。

7 阶段安装器流程（每步写状态文件，中断后重跑自动续传）：

```
check   架构 / 系统 / 虚拟化 / 内存 / 显存 / 磁盘 / 网络 / 端口 预检
wsl     创建独立 WSL2 发行版 + 系统依赖
torch   PyTorch CUDA aarch64（cu134 → cu132 → cu130 自动回退）
comfyui ComfyUI 源码 + 全部依赖（镜像 + 官方双索引兜底）
models  aria2 多线程下载模型（断点续传）
studio  部署预构建前端 + 便携 Node + ffmpeg
verify  启动 ComfyUI，校验 GPU / 节点 / 模型
```

```powershell
.\installer\install\Install.ps1 -Tier core         # 只装出片必需模型（约 57GB）
.\installer\install\Install.ps1 -SkipModels        # 先跳过模型
.\installer\install\Install.ps1 -Phases wsl,torch  # 只跑指定阶段
```

### 方式二：从源码运行

前置：Node.js ≥ 18、可访问的 ComfyUI（本地或远程）、对应模型权重。

```bash
git clone <本仓库地址>
cd mj-studio

npm run setup        # 安装 server/web 依赖并构建前端
cp .env.example .env # 填写 COMFYUI_URL 等配置
npm start            # 启动，默认 http://127.0.0.1:3090
```

Windows 用户也可直接双击 `一键安装.cmd` → `启动-全套.cmd`；停止用 `停止-全套.cmd`。

常用 `.env` 配置：

```env
PORT=3090
COMFYUI_URL=http://127.0.0.1:8188
COMFYUI_DIR=D:\ComfyUI
COMFY_MODELS_ROOT=D:\ComfyUI\models
# 可选
# STUDIO_DATA_DIR=D:\QiyuData
# STUDIO_DEPS_DIR=D:\QiyuDeps
```

---

## 开发与验证环境

> **本项目全部开发、调试与性能标定，均在同一台 RTX Spark 设备上完成。**

测试机型：**微星 EdgeMesa N AI+**

| 项目 | 参数 |
|---|---|
| 机型 | 微星 EdgeMesa N AI+（型号 `EdgeMesa N1x N AI+`，主板 `MS-B2151`，整机料号 `MS-B215`） |
| 计算平台 | **NVIDIA RTX Spark N1X**（6144-core Blackwell RTX GPU） |
| CPU | **20 核 / 20 线程 @ 3.9 GHz**（与 GPU 同一 SoC 封装） |
| 内存 | **71.4 GB** |
| 显存 | **55 GB 专用**（`56320 MiB`，Windows 口径）<br>WSL2 统一内存口径下 **109.7 GB 可用** |
| 计算能力 | compute capability **12.1**（Blackwell） |
| 显卡驱动 | NVIDIA **621.47**（KMD 621.47 / CUDA UMD **13.5**） |
| 操作系统 | Windows 11 专业版 **26H1**，build **28000.3501**，**ARM64** |
| 推理运行时 | WSL2 Ubuntu 24.04 **aarch64** + ComfyUI 0.47.0 + PyTorch 2.15.0+cu134 |

<details>
<summary><b>参数获取方式（可自行复现）</b></summary>

```powershell
# 机型 / CPU / 内存
Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model, TotalPhysicalMemory
Get-CimInstance Win32_Processor      | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed
Get-CimInstance Win32_BaseBoard      | Select-Object Manufacturer, Product

# GPU / 驱动 / CUDA
nvidia-smi                  # 驱动版本、KMD、CUDA UMD、显存总量
nvidia-smi -q -d MEMORY     # 显存明细

# WSL 内的统一内存口径
wsl -d Ubuntu-24.04 -- nvidia-smi
```

</details>

> 说明：Windows 侧 `nvidia-smi` 报 55 GB、WSL 内报 109.7 GB 并不矛盾——前者是分配给 GPU 的专用显存，后者是 WSL2 统一内存架构下可调度的完整内存池。本项目按后者做显存规划。

### 实测性能

| 出片档位 | 分辨率 | 步数 | 耗时 |
|---|---|---|---|
| 快速草稿 | 864×480 | 8 步 + turbo LoRA | **2 分 05 秒** |
| 多图参考 | 864×480 | 4 步 + ref LoRA | 4 分 09 秒（含换入 19.5GB 参考模型） |
| **满血档** | **1344×768** | **20 步，无 LoRA** | **16 分 46 秒** |
| 万相 5B | 832×480 · 2s | 20 步 | 约 **1 分 40 秒** |
| 万相 14B 快速 | 832×480 · 2s | 4 步 + LoRA ×2 | 约 **42 秒** |

满血档的耗时结构值得注意：前 3 步约占 6 分钟（kernel 编译与显存布局的一次性开销），之后稳定在 25–30 秒/步。**批量出片时从第二个任务开始会明显更快**，不要拿首个任务的速度当平均值。

产出规格：`h264 High 1344×768 yuv420p bt709 / 24fps / 124 帧 / 5.167s` + `aac LC 32kHz 立体声`。

全链路实机演示（3 镜短片）：写剧本 20s → 拆镜 + 抽资产 50s → 11 张资产图约 5.5 分钟 → 3 镜串行渲染 10.12s / 10.83s / 8.71s，全部 `completed`，页面 0 报错。

---

## ARM64 兼容性说明

这个项目在 Windows on ARM64 上**不需要编译任何东西**：

- 仓库本体是纯 JS/TS + 纯 Python 标准库脚本，无 `.node` / `.dll` 原生插件
- ComfyUI 的二进制依赖（`comfy-angle`、`comfy-kitchen`、`blake3`、`av`、`kornia-rs`）在 Linux aarch64 上**全部有预编译 wheel**
- `BlockSparseAttention`、`MiniMaxH3ReferenceToVideo` 等关键节点是 ComfyUI 0.47 **官方内置**，不需要第三方自定义节点
- 万相 Wan2.2 同样是 ComfyUI 官方内置节点，x86 / ARM64 表现一致

需要注意的是：**目前无法纯 Windows 原生运行 ComfyUI**。`comfy-angle` / `comfy-kitchen` / `comfy-aimdo` 三个包没有 `win_arm64` 轮子。因此本项目的架构是：

```
Windows 11 ARM64
├─ 原生 ARM64 Node ──── 工作台前端 + API      :3090
└─ WSL2 Ubuntu aarch64
     └─ ComfyUI + PyTorch CUDA                :8188
          └─ /dev/dxg GPU 直通 → RTX Spark
```

对使用者而言无差别：双击安装、双击启动，不需要碰命令行。

> 📘 完整技术路径、实测性能标定、显存口径解释与 **14 个真实踩坑的根因与解法**，见 **[Windows ARM64 部署白皮书](docs/ARM64-部署白皮书.md)**。

---

## 项目结构

```
mj-studio/
├── server/src/          后端服务（Express + WS）
│   ├── index.js               API 路由与静态服务
│   ├── workflowBuilder.js     工作流编译（H3 / 万相 / 超分，模型匹配与参数注入）
│   ├── storyboardEngine.js    剧本生成与分镜拆解（严格 JSON + 兜底）
│   ├── agentOrchestrator.js   创作 Agent 编排层（结构化动作）
│   ├── modelHub.js            模型中心（ModelScope 搜索/下载/状态）
│   ├── depInstaller.js        ffmpeg / Python / ComfyUI 一键安装
│   ├── assetStore.js          项目、资产、备份
│   └── queueManager.js        生成队列、串行链路、依赖注入
├── web/src/             前端（React 18 + Vite + Three.js + Tailwind + Zustand）
│   ├── components/           画布、节点、面板、提示词工坊、本机检验
│   └── components/settings/  设置页七分区（通用/模型/Agent/画布/缓存/通知/关于）
├── workflows/           14 套内置 ComfyUI 工作流（含万相官方原图）
├── skills/              提示词 Skill 模板（.md / .json）与分组体系
├── packaging/           NSIS 安装程序 + 三平台便携包构建
├── installer/           Windows ARM64 一键安装器（PowerShell + Shell）
├── docs/                截图、演示素材、ARM64 部署白皮书
├── ops/                 运维与验证脚本（冒烟测试、链路校验、模型下载）
└── DEV_NOTES.md         架构约束与踩坑铁律（贡献者必读）
```

---

## 版本

完整更新记录见 [CHANGELOG.md](CHANGELOG.md)。

### v1.2.0 — 装完就能用：内置引擎 + 一键下模型 + 首次体检（当前版本）

主题：**新机器从「装包 → 体检 → 点下载」不再需要手动放引擎、找模型目录**。

- ✅ **首次启动 · 环境体检**：GPU / 显存 / 内存 / CPU 检测 → 运行环境（FFmpeg / Python / ComfyUI / 引擎）逐项检查并一键安装 → 按显存推荐对话模型并可直接下载
- ✅ **本地模型中心**：ModelScope 国内镜像直下 Qwen3 8B / 14B / 30B-A3B；自动识别自备 `.gguf`；断点续传 + 停滞检测 + 自动重试；「使用」一键切换并重启引擎
- ✅ **生成模型下载器**：10 项 / 26 文件，覆盖 workflows 01–12 全部模型（H3 视频核心 / Ref2VA / turbo LoRA / ControlNet、H3 Image、MOSS-Image、Wan2.2 5B、SeedVR2、Kandinsky SR、H3 Latent Upscaler），自动定位 ComfyUI models 目录按子目录落位
- ✅ **安装包内置 llama.cpp 引擎**（CUDA 13）：新机装完对话模型即可用
- ✅ **分镜拆解接入大模型**：按故事真实拆镜头 + 抽角色 / 场景 / 道具资产；拆完自动铺画布
- ✅ **ComfyUI 依赖 pip 默认走清华 PyPI 镜像**

### v1.1.1 — 全链路成片 + 双模型家族

主题：**从「能做一段视频」升级为「能做完一部短片」**。

- ✅ **剧本 → 分镜 → 资产 → 视频全链路**：一句话写剧本、大模型拆镜、资产清单勾选、一键铺画布、批量出资产图、逐镜出片、剪辑器拼接
- ✅ **资产库跨项目复用**（角色 / 场景 / 道具），同名库资产零渲染挂图
- ✅ **首尾帧链式衔接（FLF2V）**：`dependsOnNodeIds` 真正传帧，实机 SSIM ≈ 0.898
- ✅ **万相 Wan2.2 14B 画布内置**：4 步快速 / 20 步原版，t2v / i2v / flf2v 三模式，与 5B 同队列
- ✅ **模型中心**：ModelScope 国内镜像直下、多模型切换、下载状态、引擎路径自动探测
- ✅ **运行依赖一键安装**：ffmpeg / Python / ComfyUI 装进 `deps/`，免管理员、立即生效
- ✅ **创作 Agent**：角色化分工 + LLM 编排，剧本直接落到画布文本节点
- ✅ **技能分组 + 设置页七分区 + 流水线预览**
- ✅ **桌面分发**：NSIS 安装程序（ARM64 / x64）、三平台便携包、交互式快速启动器
- ✅ **繁体中文界面 / 数据目录切换 / 备份导出导入 / MCP 预留**
- 🐞 **项目保存乐观锁**：修复多窗口互相覆盖导致项目丢失
- 🐞 **引擎认领外部实例**：不再重复 spawn 抢显存
- 🐞 权重扫描不再因软链/不可读条目导致 `/api/hardware` 500
- 🐞 安装包卸载残留：`RMDir /r` 后再加系统级兜底清理

### v0.2.0 — 多模型 + 提示词工坊

- ✅ 万相 Wan2.2 5B 内置；模型权重可选（节点级指定 `.safetensors`）
- ✅ 提示词工坊；本机检验与推荐
- ✅ LLM 双协议（OpenAI / Anthropic）

### v0.0.1 — 首个公开预览版

- ✅ 完整无限画布 + MiniMax H3 全链路（T2V / I2V / FLF2V / Ref2VA / ControlNet）
- ✅ Windows ARM64 一键安装器（7 阶段、可续跑）+ 12 套验证通过的工作流

### 已知限制

- 深度适配 **Windows 11 ARM64**；x64 / macOS 可跑源码与便携包，但一键安装器目前只覆盖 Windows ARM64
- ARM64 上 ComfyUI 必须跑在 WSL2 内（原因见上文兼容性说明）
- 全量模型约 **118 GB**（H3 套件 42.5GB + 万相 14B 约 56.8GB），安装前请预留充足磁盘
- 万相 5B / 14B **不产音轨**；需要声音时用 H3 出片或在剪辑器里配音
- 万相 14B 建议 **40GB+** 显存；显存不足请用 5B 或 14B 4 步档
- 单次生成时长受显存与模型限制，长片需分段接续（或用首尾帧链式）
- 旧版 `.doc` 需另存为 `.docx` 后导入

> 💡 ComfyUI 装在 WSL 内时，可在 `.env` 里把 `COMFY_MODELS_ROOT` 指向
> `\\wsl.localhost\<发行版>\root\comfyui\ComfyUI\models`，设置页即可显示权重体积与重复权重审计。

---

## 致谢

本项目基于 [qiyu2040-glitch/qiyu-studio](https://github.com/qiyu2040-glitch/qiyu-studio)（MIT License）二次开发，感谢原作者的开源工作。

模型与工作流来自 Comfy-Org、阿里万相、MiniMax 及各上游模型作者；相关权重请遵循其各自的许可协议。

## 许可

[MIT License](LICENSE)
