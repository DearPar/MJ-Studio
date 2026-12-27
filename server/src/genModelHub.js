/**
 * 生成模型中心（生图 / 生视频）
 *
 * 与对话模型中心（modelHub）同一套思路：国内镜像（ModelScope）直下 + 断点续传 + 进度轮询，
 * 区别是文件要落到 ComfyUI 的 models 目录，并按 diffusion_models / text_encoders / vae 等分好类。
 *
 * 来源核对（2026-12-17 实测，均为 Comfy-Org 官方单文件 repack，文件名与 workflows/*.json 引用一致）：
 *   - Wan2.2 TI2V-5B       Comfy-Org/Wan_2.2_ComfyUI_Repackaged
 *   - MiniMax H3（视频）    Comfy-Org/MiniMax-H3
 *   - MiniMax H3 Image     Comfy-Org/MiniMax-H3-Image
 *   - MOSS-Image           Comfy-Org/MOSS-Image
 *   - SeedVR2              Comfy-Org/SeedVR2
 * 仍无公开源的：Kandinsky SR、minimax_h3_latent_upscaler_3d（需手动放）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadWithResume } from './modelHub.js';
import { STUDIO_CONFIG, resolveDepsDir, isWritableDir } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const MIRROR = 'https://modelscope.cn/api/v1/models';
const GB = 1024 ** 3;

const REPO_WAN = 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged';
const REPO_H3 = 'Comfy-Org/MiniMax-H3';
const REPO_H3I = 'Comfy-Org/MiniMax-H3-Image';
const REPO_MOSS = 'Comfy-Org/MOSS-Image';
const REPO_SR = 'Comfy-Org/SeedVR2';
const REPO_ZIMAGE = 'Comfy-Org/z_image_turbo';
const REPO_QWEN_IMG = 'Comfy-Org/Qwen-Image_ComfyUI';

export const GEN_CATALOG = [
  {
    id: 'wan22-5b',
    name: 'Wan2.2 TI2V-5B',
    desc: '文生 / 图生视频一体（无音轨），16G 显存可跑，出片最轻的一档',
    minVram: 16,
    files: [
      {
        dir: 'diffusion_models',
        file: 'wan2.2_ti2v_5B_fp16.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors',
        sizeGB: 9.31,
      },
      {
        dir: 'text_encoders',
        file: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors',
        sizeGB: 6.27,
      },
      {
        dir: 'vae',
        file: 'wan2.2_vae.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/vae/wan2.2_vae.safetensors',
        sizeGB: 1.31,
      },
    ],
  },
  {
    id: 'z-image-turbo',
    name: 'Z-Image Turbo（6B 文生图 · 8步极速）',
    desc: '阿里通义 6B S3-DiT 蒸馏模型，Apache 2.0 可商用；8 步出图、中英文字准确，适合短剧批量资产与分镜预演（BF16 主模型 + Qwen3-4B 编码器 + ae VAE）',
    minVram: 16,
    files: [
      {
        dir: 'diffusion_models',
        file: 'z_image_turbo_bf16.safetensors',
        repo: REPO_ZIMAGE,
        repoPath: 'split_files/diffusion_models/z_image_turbo_bf16.safetensors',
        sizeGB: 11.46,
      },
      {
        dir: 'text_encoders',
        file: 'qwen_3_4b.safetensors',
        repo: REPO_ZIMAGE,
        repoPath: 'split_files/text_encoders/qwen_3_4b.safetensors',
        sizeGB: 7.49,
      },
      {
        dir: 'vae',
        file: 'ae.safetensors',
        repo: REPO_ZIMAGE,
        repoPath: 'split_files/vae/ae.safetensors',
        sizeGB: 0.31,
      },
    ],
  },
  {
    id: 'qwen-image',
    name: 'Qwen-Image（20B 文生图 · 中文文字最强）',
    desc: '通义千问 20B MMDiT，Apache 2.0 可商用；海报级中文/多语言文字渲染；fp8 主模型 + Qwen2.5-VL 7B 编码器 + 专用 VAE',
    minVram: 24,
    files: [
      {
        dir: 'diffusion_models',
        file: 'qwen_image_fp8_e4m3fn.safetensors',
        repo: REPO_QWEN_IMG,
        repoPath: 'split_files/diffusion_models/qwen_image_fp8_e4m3fn.safetensors',
        sizeGB: 19.03,
      },
      {
        dir: 'text_encoders',
        file: 'qwen_2.5_vl_7b_fp8_scaled.safetensors',
        repo: REPO_QWEN_IMG,
        repoPath: 'split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors',
        sizeGB: 8.74,
      },
      {
        dir: 'vae',
        file: 'qwen_image_vae.safetensors',
        repo: REPO_QWEN_IMG,
        repoPath: 'split_files/vae/qwen_image_vae.safetensors',
        sizeGB: 0.24,
      },
    ],
  },
  {
    id: 'wan22-14b',
    name: 'Wan2.2 A14B 视频（文生 / 图生 / 首尾帧）',
    desc: '万相 27B MoE（14B 激活）双专家 high+low 两段采样，Apache 2.0 可商用；含 t2v + i2v 四个 fp8 主模型、Wan2.1 VAE 与 lightx2v 4 步加速 LoRA ×4；文本编码器复用已装 umt5',
    minVram: 40,
    files: [
      {
        dir: 'diffusion_models',
        file: 'wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors',
        sizeGB: 13.31,
      },
      {
        dir: 'diffusion_models',
        file: 'wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors',
        sizeGB: 13.31,
      },
      {
        dir: 'diffusion_models',
        file: 'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
        sizeGB: 13.31,
      },
      {
        dir: 'diffusion_models',
        file: 'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
        sizeGB: 13.31,
      },
      {
        dir: 'vae',
        file: 'wan_2.1_vae.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/vae/wan_2.1_vae.safetensors',
        sizeGB: 0.24,
      },
      {
        dir: 'loras/Wan2.2',
        file: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors',
        sizeGB: 1.14,
      },
      {
        dir: 'loras/Wan2.2',
        file: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors',
        sizeGB: 1.14,
      },
      {
        dir: 'loras/Wan2.2',
        file: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
        sizeGB: 1.14,
      },
      {
        dir: 'loras/Wan2.2',
        file: 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
        repo: REPO_WAN,
        repoPath: 'split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
        sizeGB: 1.14,
      },
    ],
  },
  {
    id: 'minimax-h3-core',
    name: 'MiniMax H3 视频核心',
    desc: 'T2V / I2V / 首尾帧主链路：FL2VA 主模型 + Qwen3-VL 编码器 + 视频/音频 VAE（音画同步 24fps / 32kHz）',
    minVram: 48,
    files: [
      {
        dir: 'diffusion_models/MiniMax-H3',
        file: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
        repo: REPO_H3,
        repoPath: 'diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors',
        sizeGB: 19.53,
      },
      {
        dir: 'text_encoders/MiniMax-H3',
        file: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        repo: REPO_H3,
        repoPath: 'text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        sizeGB: 14.61,
      },
      {
        dir: 'vae/MiniMax-H3',
        file: 'minimax_h3_video_vae_int8_convrot.safetensors',
        repo: REPO_H3,
        repoPath: 'vae/minimax_h3_video_vae_int8_convrot.safetensors',
        sizeGB: 2.62,
      },
      {
        dir: 'vae/MiniMax-H3',
        file: 'minimax_h3_audio_vae_fp32.safetensors',
        repo: REPO_H3,
        repoPath: 'vae/minimax_h3_audio_vae_fp32.safetensors',
        sizeGB: 0.56,
      },
    ],
  },
  {
    id: 'minimax-h3-ref2va',
    name: 'MiniMax H3 多图参考（Ref2VA）',
    desc: '多图角色参考路线；编码器与 VAE 复用「H3 视频核心」',
    minVram: 48,
    files: [
      {
        dir: 'diffusion_models/MiniMax-H3',
        file: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
        repo: REPO_H3,
        repoPath: 'diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors',
        sizeGB: 19.53,
      },
    ],
  },
  {
    id: 'minimax-h3-turbo',
    name: 'MiniMax H3 加速 LoRA（turbo ×3）',
    desc: '官方 turbo LoRA：4 步 / 8 步提速（FL2V 4step 768p、FL2V 8step、Ref2V 4step）',
    minVram: null,
    files: [
      {
        dir: 'loras/MiniMax-H3',
        file: 'minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors',
        repo: REPO_H3,
        repoPath: 'loras/minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors',
        sizeGB: 1.82,
      },
      {
        dir: 'loras/MiniMax-H3',
        file: 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',
        repo: REPO_H3,
        repoPath: 'loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',
        sizeGB: 1.82,
      },
      {
        dir: 'loras/MiniMax-H3',
        file: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
        repo: REPO_H3,
        repoPath: 'loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
        sizeGB: 1.82,
      },
    ],
  },
  {
    id: 'minimax-h3-controlnet',
    name: 'MiniMax H3 ControlNet Union',
    desc: '可控条件模型（可选）：Fun ControlNet Union 2.0',
    minVram: null,
    files: [
      {
        dir: 'model_patches/MiniMax-H3',
        file: 'minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors',
        repo: REPO_H3,
        repoPath: 'model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors',
        sizeGB: 4.22,
      },
    ],
  },
  {
    id: 'minimax-h3-image',
    name: 'MiniMax H3 Image（文生图 / 图像编辑）',
    desc: '33B 图像模型（文生图 + 最多 16 图参考编辑）+ 专用 image VAE；文本编码器与视频版共用',
    minVram: 24,
    files: [
      {
        dir: 'diffusion_models/MiniMax-H3',
        file: 'minimax_h3_image_pruned_int8_convrot.safetensors',
        repo: REPO_H3I,
        repoPath: 'diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors',
        sizeGB: 19.54,
      },
      {
        dir: 'vae/MiniMax-H3',
        file: 'minimax_h3_image_vae_fp16.safetensors',
        repo: REPO_H3I,
        repoPath: 'vae/minimax_h3_image_vae_fp16.safetensors',
        sizeGB: 1.09,
      },
      {
        dir: 'text_encoders/MiniMax-H3',
        file: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        repo: REPO_H3I,
        repoPath: 'text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        sizeGB: 14.61,
      },
    ],
  },
  {
    id: 'moss-image',
    name: 'MOSS-Image 文生图',
    desc: 'SFT INT8 主模型 + Qwen3.5 9B 文本编码器 + FLUX2 small VAE',
    minVram: 16,
    files: [
      {
        dir: 'diffusion_models/MOSS-Image',
        file: 'moss_image_sft_int8_convrot.safetensors',
        repo: REPO_MOSS,
        repoPath: 'diffusion_models/moss_image_sft_int8_convrot.safetensors',
        sizeGB: 5.04,
      },
      {
        dir: 'text_encoders/MOSS-Image',
        file: 'qwen3.5_9b_w4a8_gptq.safetensors',
        repo: REPO_MOSS,
        repoPath: 'text_encoders/qwen3.5_9b_w4a8_gptq.safetensors',
        sizeGB: 6.84,
      },
      {
        dir: 'vae',
        file: 'flux2-vae_small.safetensors',
        repo: REPO_MOSS,
        repoPath: 'vae/flux2-vae_small.safetensors',
        sizeGB: 0.23,
      },
    ],
  },
  {
    id: 'seedvr2',
    name: 'SeedVR2 3B 超分（图 / 视频）',
    desc: '低清转高清 / 视频超分',
    minVram: 8,
    files: [
      {
        dir: 'diffusion_models',
        file: 'seedvr2_3b_int8_convrot.safetensors',
        repo: REPO_SR,
        repoPath: 'diffusion_models/seedvr2_3b_int8_convrot.safetensors',
        sizeGB: 3.22,
      },
      {
        dir: 'vae',
        file: 'seedvr2_ema_vae_fp16.safetensors',
        repo: REPO_SR,
        repoPath: 'vae/seedvr2_ema_vae_fp16.safetensors',
        sizeGB: 0.47,
      },
    ],
  },
  {
    id: 'kandinsky-sr',
    name: 'Kandinsky SR 2.0 超分（图 / 视频）',
    desc: 'VSR 2.0（视频 2 步蒸馏）+ ImageSR 2.0 + KVAE + 潜空间放大 ×2/×4；来源 hf-mirror（境外源）',
    minVram: 12,
    files: [
      {
        dir: 'diffusion_models/kandinsky-sr',
        file: 'kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors',
        source: 'hf',
        repo: 'PedroMarinhoDev/Kandinsky-SR-ComfyUI',
        repoPath: 'diffusion_models/kandinsky-sr/kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors',
        sizeGB: 1.96,
      },
      {
        dir: 'diffusion_models/kandinsky-sr',
        file: 'kandinsky_image_sr_2.0_int8_convrot.safetensors',
        source: 'hf',
        repo: 'PedroMarinhoDev/Kandinsky-SR-ComfyUI',
        repoPath: 'diffusion_models/kandinsky-sr/kandinsky_image_sr_2.0_int8_convrot.safetensors',
        sizeGB: 5.14,
      },
      {
        dir: 'vae/kandinsky-sr',
        file: 'kandinsky_kvae_3d_2.0_t4s16_bf16.safetensors',
        source: 'hf',
        repo: 'PedroMarinhoDev/Kandinsky-SR-ComfyUI',
        repoPath: 'vae/kandinsky-sr/kandinsky_kvae_3d_2.0_t4s16_bf16.safetensors',
        sizeGB: 3.48,
      },
      {
        dir: 'latent_upscale_models/kandinsky-sr',
        file: 'kandinsky6_sr_latent_upscaler_x2_bf16.safetensors',
        source: 'hf',
        repo: 'PedroMarinhoDev/Kandinsky-SR-ComfyUI',
        repoPath: 'latent_upscale_models/kandinsky-sr/kandinsky6_sr_latent_upscaler_x2_bf16.safetensors',
        sizeGB: 1.53,
      },
      {
        dir: 'latent_upscale_models/kandinsky-sr',
        file: 'kandinsky6_sr_latent_upscaler_x4_bf16.safetensors',
        source: 'hf',
        repo: 'PedroMarinhoDev/Kandinsky-SR-ComfyUI',
        repoPath: 'latent_upscale_models/kandinsky-sr/kandinsky6_sr_latent_upscaler_x4_bf16.safetensors',
        sizeGB: 2.89,
      },
    ],
  },
  {
    id: 'h3-latent-upscaler',
    name: 'MiniMax H3 3D 潜空间超分（Latent Upscaler）',
    desc: 'H3 潜空间 3D 卷积放大（0.69 GB，工作流 06 用）；来源 hf-mirror（境外源）',
    minVram: null,
    files: [
      {
        dir: 'latent_upscale_models',
        file: 'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors',
        source: 'hf',
        repo: 'SOLRICKS/MiniMax-H3-Upscaler',
        repoPath: 'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors',
        sizeGB: 0.69,
      },
    ],
  },
];

/** 生成文件直链：ModelScope 走 FilePath 参数；hf-mirror 走 resolve/main */
function fileUrl(f) {
  if (f.source === 'hf') {
    const encoded = f.repoPath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `https://hf-mirror.com/${f.repo}/resolve/main/${encoded}`;
  }
  return `${MIRROR}/${f.repo}/repo?Revision=master&FilePath=${encodeURIComponent(f.repoPath)}`;
}

/** ComfyUI models 目录候选：env 优先 → 内存里已安装的 ComfyUI → 可写依赖目录 → 包内本地 ComfyUI → 常见 WSL 路径 */
function modelsDirCandidates() {
  const list = [];
  if (process.env.COMFYUI_MODELS_DIR) list.push(process.env.COMFYUI_MODELS_DIR);
  if (process.env.COMFYUI_DIR) list.push(path.join(process.env.COMFYUI_DIR, 'models'));
  // 依赖安装器装完只更新内存里的 STUDIO_CONFIG.comfyDir（Program Files 下 .env 写不进），必须一并纳入
  if (STUDIO_CONFIG.comfyDir) list.push(path.join(STUDIO_CONFIG.comfyDir, 'models'));
  const userDeps = path.join(resolveDepsDir(), 'ComfyUI', 'models');
  if (userDeps !== path.join(ROOT, 'deps', 'ComfyUI', 'models')) list.push(userDeps);
  list.push(path.join(ROOT, 'deps', 'ComfyUI', 'models'));

  const homeUser = (() => {
    try {
      return os.userInfo().username || 'root';
    } catch {
      return 'root';
    }
  })();

  for (const distro of ['Ubuntu-24.04', 'Ubuntu-22.04', 'Ubuntu']) {
    list.push(`\\\\wsl.localhost\\${distro}\\root\\comfyui\\ComfyUI\\models`);
    list.push(`\\\\wsl.localhost\\${distro}\\root\\ComfyUI\\models`);
    list.push(`\\\\wsl.localhost\\${distro}\\home\\${homeUser}\\ComfyUI\\models`);
  }
  return list;
}

let cachedDir = undefined;

/**
 * 找到真实可用的 ComfyUI models 目录（含 diffusion_models 等子目录才算真目录）。
 * 只缓存「命中的可写目录」：找不到不缓存，装完 ComfyUI 后无需重启即可下载；
 * 多个候选同时存在时优先选可写的（Program Files 下的旧目录只读，写不进去）。
 */
export function resolveComfyModelsDir() {
  if (cachedDir) return cachedDir;
  const existing = [];
  for (const d of modelsDirCandidates()) {
    try {
      if (fs.existsSync(path.join(d, 'diffusion_models'))) existing.push(d);
    } catch {
      /* UNC 不可达（WSL 没起）时忽略 */
    }
  }
  for (const d of existing) {
    if (isWritableDir(d)) {
      cachedDir = d;
      return d;
    }
  }
  if (existing.length) return existing[0];
  for (const d of modelsDirCandidates()) {
    try {
      if (fs.existsSync(d)) return d;
    } catch {
      /* ignore */
    }
  }
  return null;
}

const downloads = new Map();

export function listGenModels() {
  const dir = resolveComfyModelsDir();
  return {
    dir,
    items: GEN_CATALOG.map((m) => {
      const files = m.files.map((f) => ({
        dir: f.dir,
        file: f.file,
        sizeGB: f.sizeGB,
        installed: dir ? fs.existsSync(path.join(dir, f.dir, f.file)) : false,
      }));
      const dl = downloads.get(m.id);
      return {
        id: m.id,
        name: m.name,
        desc: m.desc,
        minVram: m.minVram,
        sizeGB: Number(m.files.reduce((a, b) => a + b.sizeGB, 0).toFixed(2)),
        files,
        installed: files.every((f) => f.installed),
        download: dl
          ? {
              status: dl.status,
              received: dl.received,
              total: dl.total,
              percent: dl.total ? Math.min(99.9, (dl.received / dl.total) * 100) : null,
              speedMBps: dl.speedMBps || null,
              retried: dl.retried || 0,
              error: dl.error || null,
            }
          : null,
      };
    }),
  };
}

/** 启动下载（幂等）；按文件顺序逐个断点续传，进度按总大小累计 */
export function downloadGenModel(id) {
  const item = GEN_CATALOG.find((c) => c.id === id);
  if (!item) throw new Error(`未知生成模型：${id}`);

  const dir = resolveComfyModelsDir();
  if (!dir) {
    throw new Error('未找到 ComfyUI 的 models 目录：请先安装并启动 ComfyUI，或设置环境变量 COMFYUI_DIR / COMFYUI_MODELS_DIR');
  }

  const running = downloads.get(id);
  if (running && running.status === 'downloading') return { ok: true, already: true, running: true };

  const state = {
    status: 'downloading',
    received: 0,
    total: Math.round(item.files.reduce((a, f) => a + f.sizeGB, 0) * GB),
    speedMBps: 0,
    retried: 0,
    error: null,
    base: 0,
    startedAt: Date.now(),
  };
  downloads.set(id, state);

  (async () => {
    try {
      let base = 0;
      for (const f of item.files) {
        const dest = path.join(dir, f.dir, f.file);
        if (fs.existsSync(dest)) {
          base += fs.statSync(dest).size;
          state.base = base;
          state.received = base;
          continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const url = fileUrl(f);
        const part = `${dest}.part`;
        state.base = base;
        await downloadWithResume(url, part, state, 0);
        fs.renameSync(part, dest);
        base += fs.statSync(dest).size;
        state.base = base;
      }
      state.status = 'done';
      state.speedMBps = null;
    } catch (err) {
      state.status = 'error';
      state.speedMBps = null;
      state.error = String(err?.message || err);
    }
  })();

  return { ok: true, started: true };
}
