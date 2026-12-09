# MJ Studio · Windows ARM64 部署白皮书

> 本文记录 MJ Studio 在 **Windows on ARM64** 上从零跑通的完整技术路径，包括架构决策依据、实测性能标定，以及 14 个真实踩坑的根因与解法。
>
> 所有数据来自同一台真机（微星 EdgeMesa N AI+），不是估算。

---

## 目录

1. [结论先行](#1-结论先行)
2. [为什么 ARM64 会是个问题](#2-为什么-arm64-会是个问题)
3. [架构决策：ComfyUI 为什么必须在 WSL2](#3-架构决策comfyui-为什么必须在-wsl2)
4. [实测环境](#4-实测环境)
5. [环境搭建的七个阶段](#5-环境搭建的七个阶段)
6. [性能标定](#6-性能标定)
7. [显存口径：55GB 还是 109.7GB](#7-显存口径55gb-还是-1097gb)
8. [十四个真实踩坑](#8-十四个真实踩坑)
9. [模型清单与磁盘规划](#9-模型清单与磁盘规划)
10. [已知边界与后续优化](#10-已知边界与后续优化)

---

## 1. 结论先行

**这个项目在 Windows ARM64 上不需要编译任何东西。**

- 仓库本体是纯 JS/TS + 纯 Python 标准库脚本，没有 `.node` / `.dll` / `.pyd` 原生插件
- ComfyUI 的二进制依赖（`comfy-angle`、`comfy-kitchen`、`blake3`、`av`、`kornia-rs`）在 **Linux aarch64 上全部有预编译 wheel**
- MiniMax H3 相关节点（`MiniMaxH3ReferenceToVideo`、`BlockSparseAttention` 等）是 **ComfyUI 0.47 官方内置**，不需要第三方自定义节点

所以「为 ARM 重新编译这个项目」这个动作在技术上不存在。真正的成本在于**运行时选型**和**下载**，不在于编译。

> **一处自我修正**：我们最初判断 `BlockSparseAttention`（sol-attn）是需要编译的第三方 CUDA 扩展，并把它列为「高风险」。实测证明这是错的——它是 ComfyUI 0.47 原生内置节点。把这个误判写出来，是因为它影响过架构选择，别人可能也会踩。

---

## 2. 为什么 ARM64 会是个问题

三个层次的问题，难度依次递增：

| 层次 | 问题 | 实际影响 |
|---|---|---|
| 应用层 | Node / 前端 / 后端 | 几乎无影响，纯 JS 与架构无关 |
| 运行时层 | Python / PyTorch / CUDA | **关键**：模拟态进程加载不了 ARM64 的 CUDA 库 |
| 依赖层 | 二进制 wheel | 有风险，但本项目实测全部覆盖 |

**最致命的一条**：如果 Python 跑在 x64 模拟态（`sysconfig.get_platform()` 返回 `win-amd64`），`torch.cuda.is_available()` 必然是 `False`。这不是配置问题，是进程架构与驱动库不匹配，无法通过任何参数绕过。

所以第一优先级不是装 ComfyUI，而是**确认 Python 是原生 aarch64**。

---

## 3. 架构决策：ComfyUI 为什么必须在 WSL2

### 3.1 Windows 原生路线的硬障碍

直接查 PyPI 上 ComfyUI 三个二进制依赖的 wheel 平台标签：

| 包 | `win_arm64` | `win_amd64` | Linux aarch64 |
|---|---|---|---|
| `comfy-angle` | **0** | 2 | ✅ |
| `comfy-kitchen` | **0** | 41 | ✅ |
| `comfy-aimdo` | **0** | 0（仅 Linux） | ✅ |

这三个包是 ComfyUI 自身的组成部分，装不上就起不来。因此**纯 Windows 原生运行 ComfyUI 这条路走不通**，与个人配置无关，是上游生态尚未补齐。

### 3.2 最终架构

```
Windows 11 ARM64
├─ 原生 ARM64 Node ──── MJ Studio 前端 + API        :3090
└─ WSL2 Ubuntu aarch64
     └─ ComfyUI + PyTorch CUDA                     :8188
          └─ /dev/dxg GPU 直通 → RTX Spark N1X
```

### 3.3 GPU 直通验证

WSL2 的 GPU 直通只需确认两件事，实测**一次通过**：

```bash
ls -l /dev/dxg        # 存在即表示 GPU 直通已启用
nvidia-smi            # 应列出与 Windows 侧相同的 GPU
```

无需手动安装 Linux 版驱动——Windows 侧驱动（621.47+）会自动向 WSL 暴露 `/dev/dxg` 与 CUDA UMD。

---

## 4. 实测环境

| 项目 | 参数 |
|---|---|
| 机型 | 微星 EdgeMesa N AI+（`EdgeMesa N1x N AI+` / 主板 `MS-B2151` / 料号 `MS-B215`） |
| 计算平台 | NVIDIA RTX Spark N1X（6144-core Blackwell RTX GPU） |
| CPU | 20 核 / 20 线程 @ 3.9 GHz |
| 内存 | 71.4 GB |
| 显存 | 55 GB 专用（56320 MiB）/ WSL2 统一内存口径 109.7 GB |
| compute capability | 12.1 |
| 显卡驱动 | NVIDIA 621.47（KMD 621.47 / CUDA UMD 13.5） |
| 操作系统 | Windows 11 专业版 26H1，build 28000.3501，ARM64 |
| 推理运行时 | WSL2 Ubuntu 24.04 aarch64 + ComfyUI 0.47.0 + PyTorch 2.15.0+cu134 |

复现命令：

```powershell
Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model, TotalPhysicalMemory
Get-CimInstance Win32_Processor      | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed
nvidia-smi
wsl -d Ubuntu-24.04 -- nvidia-smi
```

---

## 5. 环境搭建的七个阶段

安装器把流程拆成 7 个阶段，每阶段写状态文件，中断后可续跑：

```
check   架构/系统/虚拟化/内存/显存/磁盘/网络/端口 预检
wsl     创建独立发行版 + 系统依赖
torch   PyTorch CUDA aarch64
comfyui ComfyUI 源码 + 全部依赖
models  模型下载（多线程 + 断点续传）
studio  部署前端 + 便携 Node + ffmpeg
verify  启动 ComfyUI，校验 GPU / 节点 / 模型
```

### 5.1 预检里最容易被忽略的一项

**架构判定不能用 `[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture`。**

在 x64 模拟态运行的 PowerShell 里，这个 API 返回的是 `X64`，而不是真实系统架构。实测中它导致「ARM64 机器被判成 X64，安装器直接拒绝执行」。

正确做法是交叉验证三个来源：WMI `Win32_OperatingSystem.OSArchitecture`（返回「ARM 64 位」）、`$env:PROCESSOR_ARCHITECTURE`、以及 `PROCESSOR_ARCHITEW6432`（模拟态下才有值）。

### 5.2 PyTorch 版本回退链

`cu134 → cu132 → cu130` 依次尝试。NVIDIA 的 aarch64 wheel 索引与 x64 并不同步，新版本 CUDA 轮子偶尔缺失，回退链能显著降低失败率。

### 5.3 依赖安装的双索引

ComfyUI 的 `requirements.txt` 约 30 个包，包含若干带二进制扩展的：

```
comfy-angle  comfy-kitchen  blake3  av  kornia-rs
```

这些在 Linux aarch64 上**全部命中 `manylinux_2_28_aarch64` wheel**，28/28 一次装齐，零编译。

---

## 6. 性能标定

| 出片档位 | 分辨率 | 步数 | 耗时 | 步均 |
|---|---|---|---|---|
| 快速草稿 | 864×480 | 8 步 + turbo LoRA | **2 分 05 秒** | ~6 s |
| 多图参考 | 864×480 | 4 步 + ref LoRA | **4 分 09 秒** | ~10 s |
| 满血档 | **1344×768** | **20 步，无 LoRA** | **16 分 46 秒** | 稳态 25–30 s |

### 6.1 满血档的耗时结构（重要）

```
0 ──── 50s    模型加载 + 文本编码
50 ─── 429s   采样第 1–3 步（约 380 秒）
429 ── 955s   采样第 4–20 步（稳态 25–30 秒/步）
955 ── 1005s  音轨解码 + 视频解码 + 封装
```

前 3 步吃掉了近 6 分钟：第 1 步 173 秒、第 2 步 100 秒、第 3 步 106 秒，之后骤降到 25–30 秒/步。这是 **kernel 编译与显存布局的一次性开销**。

**排期时不要拿首个任务的速度当平均值。** 批量出片时第二个任务开始明显更快，实测经验是稳态约为首轮的 60%。

### 6.2 产出规格

```
video: h264 High 1344×768 yuv420p bt709  24/1 fps  124 帧  5.167s  3.75 Mbps
audio: aac LC 32000 Hz  2 ch  stereo     5.167s            127 kbps
封装 : mp4  2.42 MB  probe_score 100
```

124 帧 = `k×17+5`（k=7）的帧数对齐算法，与 5 秒档位严格对应；音视频时长差 21 微秒。

**32kHz 立体声是真实音轨**，不是静音占位——音画由同一次前向生成。

---

## 7. 显存口径：55GB 还是 109.7GB

两个数字都真实，但含义不同，容易被误读为矛盾：

| 口径 | 数值 | 含义 |
|---|---|---|
| Windows `nvidia-smi` | 55 GB（56320 MiB） | 分配给 GPU 的专用显存 |
| WSL2 内 `nvidia-smi` | **109.7 GB** | 统一内存架构下可调度的完整内存池 |

**显存规划应以后者为准**，因为实际推理发生在 WSL2 内。34 GB 的模型权重可以全程常驻，不触发 offload——这是相比 16 GB 机型最大的收益，也是 480P 八步只需 2 分钟的直接原因。

### 一个反直觉的现象

跑过大任务后，Windows 侧 `nvidia-smi` 显示空闲显存可能只剩 15.5 GB（ComfyUI 的 `cudaMallocAsync` 保留了缓存块），但**新任务照样能跑，不会 OOM**。

**不要用 `nvidia-smi` 的空闲值判断"还能不能跑"**——那和 ComfyUI 实际可调度量是两套账。判断依据应是 ComfyUI 自身的分配器行为。

---

## 8. 十四个真实踩坑

按发生顺序，每条都是实际撞到的，附根因与解法。

### 8.1 `git clone` 报 `curl 56 Connection reset`

**根因**：GitHub 的 git 传输层 RPC 握手在部分网络下不稳定。
**解法**：改走 `codeload` 的 zip 通道（实测 4.6 MB/s），或 `git clone --depth 1` 后补全。安装器内置此降级路径。

### 8.2 pip 误报「找不到某版本」

**根因**：瞬时网络失败被 pip 包装成「版本不存在」，具有误导性。
**解法**：先用官方索引单独 `pip index versions <pkg>` 核实，确认版本存在后加 `--retries` 重装。

### 8.3 清华镜像缺 `comfyui-workflow-templates-media-assets-02`

**根因**：镜像同步滞后，官方 PyPI 有 `0.1.36` 而镜像没有。
**解法**：**双索引**——`--index-url` 指镜像提速，`--extra-index-url` 指官方兜底，缺的自动回源。

### 8.4 `huggingface_hub` 2.6 移除 `commands` 模块

**根因**：新版重构，`python -m huggingface_hub.commands.huggingface_cli` 入口失效。
**解法**：改用 `hf` 命令（venv 内可直接调用）。

### 8.5 hf-mirror 限速 1 MB/s，且并发不叠加

**实测**：单流 1 MB/s；4 路并发 5.81 MB/s；**16 路并发 16.4 MB/s**。
**根因**：不同镜像站的限速策略不同——hf-mirror 是总量封顶，ModelScope 可按连接叠加。
**解法**：57 GB 模型改用 ModelScope + aria2 16 线程，55 分钟完成（vs 预估 16 小时）。

> **经验**：下载大模型前先实测 4/16 路并发吞吐，不要假设「多线程一定更快」，也不要假设「镜像站一定慢」。

### 8.6 gated 仓库在镜像上返回 403

**根因**：`black-forest-labs/FLUX.1-dev` 这类 gated 仓库，hf-mirror 无法代理授权。
**解法**：直接去 ModelScope 找官方镜像（实测 20 MB/s）。**不要在 hf-mirror 上反复重试**。

### 8.7 `Start-Process` 抛「字典中的关键字已添加」

**现象**：

```
Start-Process : 已添加项。字典中的关键字:"HTTPS_PROXY"所添加的关键字:"https_proxy"
```

**根因**：代理软件会同时设置大小写两个版本的环境变量。PowerShell 5.1 的 `Start-Process` 在组装子进程环境块时，因大小写不敏感的比较而抛异常。
**影响**：**所有** `Start-Process` 调用失败——包括安装器的提权重启。这是「双击安装包完全没反应」的真正原因。
**解法**：启动前按小写归并环境变量，每组只保留一个大写形式的键。

```powershell
$allEnv = [Environment]::GetEnvironmentVariables('Process')
foreach ($grp in ($allEnv.Keys | Group-Object { $_.ToLowerInvariant() })) {
  if (@($grp.Group).Count -le 1) { continue }
  $names = @($grp.Group)
  $keep  = $names | Where-Object { $_ -ceq $_.ToUpperInvariant() } | Select-Object -First 1
  if (-not $keep) { $keep = $names[0] }
  foreach ($nm in $names) {
    if ($nm -cne $keep) { [Environment]::SetEnvironmentVariable($nm, $null, 'Process') }
  }
}
```

### 8.8 `Split-Path -LiteralPath X -Parent` 参数集互斥

**根因**：PowerShell 5.1 中 `-LiteralPath` 与 `-Parent` 属于不同参数集，不能同时用。
**解法**：改用 `[System.IO.Path]::GetDirectoryName($X)`。

### 8.9 `.cmd` 文件编码导致「双击一闪而过」

**根因**：`cmd.exe` 按本地代码页解析批处理文件。UTF-8 无 BOM + 中文内容在中文 Windows 上会在某行崩掉，窗口瞬间关闭。
**解法**：`.cmd` 内容**保持纯 ASCII**，所有中文输出与逻辑放进 `.ps1`（UTF-8 **带 BOM**）。

### 8.10 PowerShell 5.1 读取无 BOM 的 UTF-8 中文脚本

**根因**：5.1 按 ANSI/GBK 解码无 BOM 文件，中文字符串损坏后连带引号失配，报出一堆假语法错误。
**解法**：所有含中文的 `.ps1` 必须写 **UTF-8 with BOM**。

### 8.11 `Get-NetTCPConnection -State Listen` 查不到监听

**现象**：端口实际可访问（HTTP 200），但 `-State Listen` 过滤返回空。
**解法**：改用进程命令行匹配（`Win32_Process.CommandLine like '*server/src/index.js*'`）作为主判定，TCP 连接作为兜底。

### 8.12 无头浏览器截图静默失败

**现象**：`msedge --headless --screenshot=<路径>` 退出码 13，无任何输出。
**根因**：**`--screenshot` 不接受含中文的路径**。
**解法**：输出到纯 ASCII 路径，再移动到目标位置。需要交互（点击切面板）时走 CDP：`--remote-debugging-port` + WebSocket + `Page.captureScreenshot`。

### 8.13 GitHub 空仓库返回 `409 Git Repository is empty`

**现象**：对刚创建的空仓库调用 `POST /git/blobs` 返回 409。
**根因**：GitHub 拒绝对完全空的仓库使用 Git Data API。
**解法**：先用 Contents API（`PUT /contents/{file}`）落一个种子提交，再走 `blobs → tree → commit → ref`。

### 8.14 `git push` 报 `Connection was reset` / `Empty reply from server`

**根因**：本机的 IPv6 解析 + 代理把 `github.com` 的 git 端点掐断（`curl -4 --noproxy` 直连返回 200，但 `git push` 两条路径都失败）。
**解法**：改用 REST API 构造提交（`api.github.com` 稳定在 0.3 秒），或用 `ssh.github.com:443`。这不是凭据问题，重试无用。

---

## 9. 模型清单与磁盘规划

全量 **24 个 safetensors 文件 / 117.9 GB**，分三档：

| 档位 | 内容 | 体积 | 能力 |
|---|---|---|---|
| `core` | fl2va + ref2va 主模型、32B 文本编码器、双 VAE、turbo LoRA | ~57 GB | 文生 / 图生 / 首尾帧 / 多图参考 |
| `standard` | core + 加速 LoRA + ControlNet + H3 生图 | ~85 GB | 上述全部 + 结构控制 + 文生图 |
| `full` | standard + SeedVR2 + MOSS + 3D 潜空间上采样 + Kandinsky SR | ~118 GB | 12 套工作流全部可用 |

**磁盘需预留 145 GB**（运行环境约 15 GB + 模型 118 GB + 临时空间）。

### 两处模型路径的坑

1. **工作流写的是 `MiniMax-H3/<file>` 子目录**，而仓库是扁平结构，下载后必须归位到子目录，否则工作流拖进 ComfyUI 会找不到模型
2. **latent upscaler 上游已改名**：工作流里是 `minimax_h3_latent_upscaler_3d_fp16`，实际文件是 `..._3d_conv_v1_fp16`。Studio 的 `pickModelFilename()` 有模糊匹配兜底（带 `int8/bf16/x2/x4` 防误配护栏），但仍建议建软链接

---

## 10. 已知边界与后续优化

### 明确的边界

- 仅支持 Windows 11 ARM64；x64 机器需更换运行时
- ComfyUI 必须跑在 WSL2 内（上游 wheel 生态决定，非本项目选择）
- 单次生成时长受显存与模型训练长度限制，长视频需分段接续

### 后续可优化方向

| 方向 | 说明 | 预期收益 |
|---|---|---|
| 安装包瘦身 | ffmpeg（191 MB 未压缩）改为安装时按需下载 | 包体 124 MB → 约 35 MB |
| 模型分档默认值 | 根据显存自动推荐 `core` / `full` | 减少新手等待 |
| 首轮 kernel 预热 | 预跑一次空采样，把 kernel 编译开销前置到安装阶段 | 首个任务省约 5 分钟 |
| 断点续跑可视化 | 安装器已有状态文件，可加进度界面 | 长任务体验 |

---

<div align="center">

<sub>本白皮书基于 MJ Studio v0.0.1 的实机部署验证整理 · MIT License</sub>

</div>
