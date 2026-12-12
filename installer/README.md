# AI短片/漫剧工作台 · Windows 一键安装包（ARM64 / x64）

把这套包拷到任意一台 **Windows 11**（ARM64 或 x64）机器，双击 `安装.cmd` 就能装好完整的本地 AI 视频工作台：工作台 + ComfyUI + MiniMax H3。

> 包里带一个 `install/package-arch.txt` 标记（`arm64` 或 `x64`）。预检阶段会核对系统架构，拿错包会直接报错并提示该下哪个，不会装到一半才失败。

## 快速开始

1. **完整解压**本压缩包到任意目录（支持中文和空格路径）
2. 双击 **`安装.cmd`**，UAC 弹窗点"是"
3. 等 40–120 分钟（取决于网速与模型档位）
4. 桌面出现 **工作台** 图标，双击即用

## 需要什么

- Windows 11，build 22000+
- NVIDIA GPU（CUDA）。无独显也能装，但需接云端算力
- 内存 32GB 起（推荐 64GB+）
- 磁盘：全量约 **145GB**（运行环境 15GB + 模型 118GB）
- 管理员权限 + 联网

## 包里有什么

```
安装.cmd                    ← 双击这里
卸载.cmd
install\
  Install.ps1               主安装脚本
  models.json               模型清单（可自行增删）
  lib\                      各阶段实现
  wsl\                      在 WSL 内执行的脚本
runtime\
  node\                     Node 22 免安装运行时（按包内架构：arm64 / x64）
  ffmpeg\                   ffmpeg / ffprobe（按包内架构）
  studio\                   预构建 Studio（含 dist，目标机无需 npm install）
docs\
  安装说明.md               完整文档：参数、阶段、目录、出片建议
  常见问题.md               排查手册
```

## 常用命令

```powershell
.\install\Install.ps1 -Tier core        # 只装必需模型，省一半时间
.\install\Install.ps1 -SkipModels       # 先不下载模型
.\install\Install.ps1 -Phases models    # 单独补下模型（可续传）
.\install\Install.ps1 -Force            # 全部重跑
```

## 三条硬约束（ARM64 与 x64 通用）

1. **必须走 WSL2，不能纯 Windows 原生**。ComfyUI 依赖的 `comfy-angle` / `comfy-kitchen` / `comfy-aimdo` 没有可直接用的 Windows 轮子，因此本方案在 WSL2 里装 ComfyUI。
2. **PyTorch 必须与包内架构一致**。ARM64 包装 `cu134 / cu132 / cu130`（aarch64 轮子）；x64 包装 `cu128 / cu126 / cu124 / cu121 / cu118`（x86_64 轮子，按顺序自动回退，cu128 覆盖 RTX 50 系）。用错架构会出现 `torch.cuda.is_available()` 为 False，且报错很隐晦。
3. **包与系统架构必须匹配**。预检会读 `install/package-arch.txt` 比对系统架构，不匹配直接拦下并提示该下哪个包。

## 已验证

在 MSI EdgeMesa N1x（RTX Spark N1X / 55GB 显存 / 71GB 内存 / Windows 11 build 28000 ARM64）上实测：

- PyTorch 2.15.0+cu134，compute capability 12.1，WSL 内可用显存 109.7GB
- ComfyUI 0.47.0，1112 个节点，MiniMaxH3 六件套 + BlockSparseAttention 全部原生
- 首次出片 480P/5s/8 步：**2 分 05 秒**，产出 h264 864×480 + **32kHz 立体声**
- **多图参考（Ref2VA）实测出片 4 分 09 秒**，执行图确认双图绑定与 ref 模型/LoRA 自动选型全部正确
- Kandinsky 节点包安装后节点数 1112 → **1116**，4 个类名与工作流 12 完全一致
- Studio 载荷在含中文与空格路径下用包内 Node 独立启动，连 ComfyUI、识别 GPU 均正常

## 模型清单（24 项 / 118GB）

| 档位 | 项数 | 累计体积 | 内容 |
|---|---|---|---|
| core | 5 | 57GB | fl2va / ref2va / 32B 编码器 / 双 VAE |
| standard | +6 | 87GB | turbo LoRA ×3 / ControlNet / H3 生图 + 图像 VAE |
| full | +13 | 118GB | SeedVR2 / MOSS / 3D 上采样 / **Kandinsky SR + FLUX VAE** |

> Kandinsky 权重在 HuggingFace，只有 hf-mirror 可用（单流 ~1MB/s，多连接 ~3-4MB/s），是 full 档下载耗时的主要来源。`ae.safetensors` 属 FLUX.1-dev 非商用许可，商用请替换。

## 已知行为（非缺陷）

- latent upscaler 上游已改名，工作流 JSON 仍是旧名 → 安装器会建软链接兼容，Studio 亦有模糊匹配兜底
- Kandinsky 节点包的参数默认值与内置工作流 12 不完全相同，首次使用按其 README 调整
