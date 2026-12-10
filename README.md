<div align="center">

# MJ Studio

**本地 ComfyUI + MiniMax H3 无限画布 AI 视频工作台**
无限画布 · 音画同步 · 768P 原生出片 · 一键部署到 Windows on ARM64

![version](https://img.shields.io/badge/version-v0.2.0-6ea8fe?style=flat-square)
![platform](https://img.shields.io/badge/platform-Windows%20ARM64-8a63d2?style=flat-square)
![device](https://img.shields.io/badge/developed%20on-RTX%20Spark%20%C2%B7%20EdgeMesa%20N%20AI%2B-76b900?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-3fb950?style=flat-square)
![backend](https://img.shields.io/badge/backend-ComfyUI%20%2B%20MiniMax%20H3-d29922?style=flat-square)

</div>

---

## 这是什么

**MJ Studio** 是一套运行在本机的 AI 视频创作工作台。它以「无限画布 + 节点」的方式组织创作流程，通过 HTTP / WebSocket 直连本地 **ComfyUI**，把 **MiniMax H3**（音画同步、24fps、32kHz 立体声）等大模型的能力包装成可拖拽、可连线的创作画布。

所有推理都在你自己的机器上完成——没有云端排队，没有按次计费，素材不出本地。

> 🖥️ 本项目全部开发、调试与性能标定均在 **RTX Spark（微星 EdgeMesa N AI+）** 上完成，完整实测参数见 [开发与验证环境](#开发与验证环境)。

<div align="center">

![MJ Studio 主界面](docs/screenshots/02-video-node.png)

<sub>在画布上创建视频节点，直接调参生成：H3 电影满血档 / 原生 768P / 20 步</sub>

</div>

---

## 效果演示

下面这段 5 秒样片由本项目在本机生成（1344×768 / 20 步 / 含 32kHz 立体声），GIF 为原片抽帧：

<div align="center">

![演示](docs/media/demo.gif)

<sub>完整样片见 [docs/media/demo-768p.mp4](docs/media/demo-768p.mp4) · 快速档样片见 [docs/media/demo-480p.mp4](docs/media/demo-480p.mp4)</sub>

</div>

---

## 核心能力

### 无限画布创作

9 类节点自由连线：文本、剧本生成器、图片、视频、3D 导演台、剪辑器、音频、Skill 技能、LoRA 权重。支持多画布标签页、撤销重做、框选多选、缩放平移。

<div align="center">

![画布](docs/screenshots/01-canvas.png)

</div>

### MiniMax H3 全模态适配

| 模式 | 说明 |
|---|---|
| 文生视频 / 图生视频 | 单图驱动，首帧可控 |
| 首尾帧接续 (FLF2V) | 给定首帧与尾帧，模型补全中间运动 |
| 多图参考 (Ref2VA) | 自动绑定 `<Picture 1..N>` 多角色参考图，保持人物一致性 |
| ControlNet Union 2.0 | 结构控制（深度 / 边缘 / 姿态） |
| 原生音轨 | 单次前向同步生成 32kHz 立体声拟音与配乐 |

**画质档位**：480P / 544P / 768P 三档。768P 走原生 `res_multistep + beta` 调度 + `BlockSparseAttention (sol-attn)` 稀疏加速；低分辨率档位可自动接 3D Latent Upscaler 二阶段重绘至 768P。

### 万相 Wan2.2 5B（第二模型家族）

除 MiniMax H3，画布内置 **万相 Wan2.2 TI2V-5B**，与 H3 走同一套节点与队列：

| 项 | 说明 |
|---|---|
| 工作流 | 对齐官方 `video_wan2_2_5B_ti2v`：UNet → umt5 → ModelSamplingSD3 → Wan22ImageToVideoLatent → KSampler → VAE → CreateVideo |
| 采样 | `uni_pc` / `simple` / cfg 5 / shift 8 / 20 步 |
| 尺寸 | 384P 640×384 · 480P 832×480 · 544P 960×544 · 768P 1280×704 |
| 帧数 | 严格 `4k+1`（2s→49 帧、5s→121 帧），24fps |
| 能力 | 文生视频、首帧图生；**无音轨**；首尾帧/多图参考会退化为首帧 |
| 14B | 官方图已随仓库提供（`workflows/wan/`），但**画布暂未内置**，需在原生 ComfyUI 手动跑；显存门槛 40G+ |

选中该档位会自动落到 832×480 · 2s 的轻量默认值，避免继承 H3 的 768P/5s 直接吃满显存。

### 万相 Wan2.2 14B 实测

在 RTX Spark（55GB 专用显存）上的实测数据，便于估算成本：

| 档位 | 采样 | 832×480 · 2s（33帧）耗时 |
|---|---|---|
| **4步快速** | 0→2 高噪 + 2→4 低噪，lightx2v LoRA ×2，cfg1 / shift5 | **约 42 秒** |
| **20步原版** | 0→10 高噪 + 10→20 低噪，无 LoRA，cfg4 / shift8 | **约 3 分 45 秒** |

- 三种模式均已真实出片：文生 832×480、首尾帧 640×384、图生 640×384，均为 h264 / 16fps
- 权重合计约 56.8GB：t2v 与 i2v 各一对 high+low fp8（4 × 13.3G）+ lightx2v LoRA（4 × 1.1G）+ `wan_2.1_vae`
- 显存估算：480P·5s 约 32G；768P（1280×704）≥5s 不建议在 55G 以下显存运行
- 首尾帧与图生走 **i2v 双模型**，纯文生走 **t2v 双模型**；VAE 必须是 `wan_2.1_vae`（不是 5B 的 `wan2.2_vae`）

### 模型权重可选

每个视频/生图节点都能在参数面板里指定**具体权重文件**（而不是只选预设档位）：

- 下拉列出本机全部主权重，显示体积与所属系列，同系列排前面
- 选到跨系列权重会黄色警告（跨系列提交一般会报错）
- 留空 = 跟随预设自动匹配；指定的文件若不存在会安全回退，不会静默换成别的权重

### 提示词工坊

- 选模板（`skills/` 里的提示词体系）→ 填题材/风格/出片类型 → 生成 → 一键写入当前节点
- 支持「不使用模板」直接按通用影视公式生成
- 支持**整包导入**网盘下载的提示词文件夹（`.md / .txt / .json / .docx`，单次最多 60 个；docx 自动抽取正文）
- 生成走本机配置的 LLM，兼容 OpenAI 与 Anthropic 两种协议

### 本机检验与模型推荐

设置弹窗新增「本机检验与推荐」标签页：显存/内存/ComfyUI 在线状态、按显存分档的模型推荐（已装/待下载）、工作流就绪度与排障提示。数据来自 `/api/recommend`，与节点参数面板共用同一份硬件采样。

### 真实生效的 LoRA 与 Skill

- **LoRA 节点**：单/多 LoRA 串联、独立强度、触发词自动注入、`.safetensors` 直接拖入
- **Skill 节点**：`.md / .txt / .json` 热加载，内置 MiniMax H3 三段式提示词编排与防否定词反噬护栏

### 算力可切换

本地 ComfyUI 与任意远程 ComfyUI（仙宫云 / AutoDL / RunPod）一键切换。没有高配显卡也能用——本地只跑画布前端，推理走云端。

<div align="center">

![云端算力](docs/screenshots/04-cloud-gpu.png)

<sub>本机实测：RTX Spark N1X，109GB 可用显存，已安装 7 个生成模型</sub>

</div>

### 生成历史与资产库

所有产出自动归档，支持预览、复用、导出。

<div align="center">

![资产库](docs/screenshots/03-asset-history.png)

</div>

---

## 快速开始

### 方式一：一键安装包（推荐，Windows ARM64）

从 [Releases](../../releases) 下载 `MJ-Studio-ARM64-Installer.zip`（约 124 MB），解压后双击 `安装.cmd`。

安装器会依次完成 7 个阶段，**每步写状态文件，中断后重跑自动续传**：

```
check   架构 / 系统 / 虚拟化 / 内存 / 显存 / 磁盘 / 网络 / 端口 预检
wsl     创建独立 WSL2 发行版 + 系统依赖
torch   PyTorch CUDA aarch64（cu134 → cu132 → cu130 自动回退）
comfyui ComfyUI 源码 + 全部依赖（镜像 + 官方双索引兜底）
models  aria2 多线程下载模型（断点续传）
studio  部署预构建前端 + 便携 Node + ffmpeg
verify  启动 ComfyUI，校验 GPU / 节点 / 模型
```

支持降档省时间：

```powershell
.\installer\install\Install.ps1 -Tier core         # 只装出片必需模型（约 57GB）
.\installer\install\Install.ps1 -SkipModels        # 先跳过模型
.\installer\install\Install.ps1 -Phases wsl,torch  # 只跑指定阶段
```

> 安装器不会碰你已有的 WSL 发行版，会新建独立实例，数据全部隔离在自己的目录里。

### 方式二：从源码运行

前置：Node.js ≥ 18、可访问的 ComfyUI（本地或远程）、MiniMax H3 模型权重。

```bash
git clone <本仓库地址>
cd mj-studio

npm run setup        # 安装 server/web 依赖并构建前端
cp .env.example .env # 填写 COMFYUI_URL 等配置
npm start            # 启动，默认 http://127.0.0.1:3090
```

前端单独开发：

```bash
npm run dev:server   # 后端热重载
npm run dev:web      # 前端 dev server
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

满血档的耗时结构值得注意：前 3 步约占 6 分钟（kernel 编译与显存布局的一次性开销），之后稳定在 25–30 秒/步。**批量出片时从第二个任务开始会明显更快**，不要拿首个任务的速度当平均值。

产出规格：`h264 High 1344×768 yuv420p bt709 / 24fps / 124 帧 / 5.167s` + `aac LC 32kHz 立体声`。

---

## ARM64 兼容性说明

这个项目在 Windows on ARM64 上**不需要编译任何东西**：

- 仓库本体是纯 JS/TS + 纯 Python 标准库脚本，无 `.node` / `.dll` 原生插件
- ComfyUI 的二进制依赖（`comfy-angle`、`comfy-kitchen`、`blake3`、`av`、`kornia-rs`）在 Linux aarch64 上**全部有预编译 wheel**
- `BlockSparseAttention`、`MiniMaxH3ReferenceToVideo` 等关键节点是 ComfyUI 0.47 **官方内置**，不需要第三方自定义节点

需要注意的是：**目前无法纯 Windows 原生运行 ComfyUI**。`comfy-angle` / `comfy-kitchen` / `comfy-aimdo` 三个包没有 `win_arm64` 轮子。因此本项目的架构是：

```
Windows 11 ARM64
├─ 原生 ARM64 Node ──── MJ Studio 前端 + API   :3090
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
├── server/              后端服务（Express + WS，ComfyUI 桥接）
│   ├── src/
│   │   ├── index.js            API 路由与静态服务
│   │   ├── workflowBuilder.js  工作流编译（H3 / 万相 / 超分，模型自动匹配与参数注入）
│   │   ├── comfyBridge.js      ComfyUI 连接、节点与模型探测
│   │   ├── llmClient.js        双协议 LLM 客户端（OpenAI / Anthropic）
│   │   └── queueManager.js     生成队列与任务状态
│   └── scripts/         Word/Excel/PDF 解析、本地 VLM（纯标准库）
├── web/                 前端（React + Vite + Three.js + Tailwind）
│   └── src/
│       ├── components/  画布、节点、面板、提示词工坊、本机检验
│       ├── hooks/       useHardware（硬件/推荐数据共享）
│       └── utils/       权重文件分类与兼容性判断
├── workflows/           13 套内置 ComfyUI 工作流（含 4 套万相官方图）
├── skills/              Skill 技能文件（可自行导入提示词体系）
├── installer/           Windows ARM64 一键安装器（PowerShell + Shell）
├── docs/                截图、演示素材、安装文档
│   └── ARM64-部署白皮书.md   架构决策 / 性能标定 / 14 个踩坑记录
└── launch-all.ps1       一键启动器（幂等，自动检测服务状态）
```

---

## 版本

### v0.2.0 — 多模型 + 提示词工坊

在 v0.0.1 的画布与 H3 链路上，补齐「选什么模型、写什么提示词、本机能不能跑」三件事：

- ✅ **万相 Wan2.2 5B 内置**：与 H3 同一套节点/队列，文生视频 + 首帧图生，帧数 4k+1 对齐
- ✅ **模型权重可选**：节点级指定 `safetensors` 文件，带系列标注与跨系列警告，找不到自动回退
- ✅ **提示词工坊**：模板 → 题材 → 生成 → 写入节点；支持整包导入 `.md/.txt/.json` 模板文件夹
- ✅ **本机检验与推荐**：设置页新增标签，显存分档、模型已装/待下载、工作流就绪度
- ✅ **LLM 双协议**：OpenAI `/chat/completions` 与 Anthropic `/v1/messages` 自动识别
- 🐞 修正显存估算不认 `resolution` 字段、所有档位都按 544P 估算的问题
- 🐞 权重扫描不再因单个软链/不可读条目导致 `/api/hardware` 500

### v0.0.1 — 首个公开预览版

这是本项目的第一个对外版本（内部记作 0.01），聚焦「能在 Windows ARM64 上一键跑起来」：

- ✅ 完整的无限画布视频工作台
- ✅ MiniMax H3 全链路：T2V / I2V / FLF2V / Ref2VA / ControlNet
- ✅ Windows ARM64 一键安装器（7 阶段、可续跑、跨机器适配）
- ✅ ARM64 原生运行时（Node / ffmpeg / PyTorch aarch64）
- ✅ 12 套工作流全部验证通过
- ✅ 幂等启动器：服务已在跑则跳过，不再盲等超时

### 已知限制

- 仅支持 **Windows 11 ARM64**；x64 机器需自行改用对应运行时
- ComfyUI 必须跑在 WSL2 内（原因见上文兼容性说明）
- 全量模型约 **118 GB**，安装前请预留 145 GB 磁盘
- 单次生成上限受显存与模型限制，长视频需分段接续
- 万相 5B **不产音轨**，仅支持首帧图生；768P（1280×704）≥5s 在 16GB 显存上偏吃力
- 万相 14B（首尾帧 / 高画质）需 40G+ 显存且**画布暂未内置**，只能导入原生 ComfyUI 手动跑；旧版 `.doc` 需另存为 `.docx`

> 💡 ComfyUI 装在 WSL 内时，可在 `.env` 里把 `COMFY_MODELS_ROOT` 指向
> `\\wsl.localhost\<发行版>\root\comfyui\ComfyUI\models`，设置页即可显示权重体积与重复权重审计。

---

## 致谢

本项目基于 [qiyu2040-glitch/qiyu-studio](https://github.com/qiyu2040-glitch/qiyu-studio)（MIT License）二次开发，感谢原作者的开源工作。

模型与工作流来自 Comfy-Org 及各上游模型作者；MiniMax H3 相关权重请遵循其各自的许可协议。

## 许可

[MIT License](LICENSE)
