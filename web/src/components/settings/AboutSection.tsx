import React, { useEffect, useState } from 'react';
import { Info, ExternalLink, Github, Cpu, Boxes, Sparkles } from 'lucide-react';
import { api } from '../../services/api';
import { Card, CardTitle, KV } from './ui';

const THIRD_PARTY = [
  'ComfyUI（工作流执行引擎）',
  'llama.cpp（内置大模型推理）',
  'MiniMax H3 / MOSS-Image（图像与视频生成权重）',
  'Wan2.2-5B / 14B（图生视频权重）',
  'Qwen2.5-VL-3B（本地视觉理解）',
  'React 18 · Vite · Tailwind · Zustand（前端）',
  'Express · SQLite-less JSON 存储（后端）',
  'lucide-react（图标）',
];

export const AboutSection: React.FC = () => {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.getSystemInfo>> | null>(null);

  useEffect(() => {
    api.getSystemInfo().then(setInfo).catch(() => {});
  }, []);

  return (
    <div className="space-y-3">
      <Card>
        <div className="flex items-start gap-3">
          <img src="/logo-c.svg" alt="Qiyu Studio" className="h-11 w-11 shrink-0 rounded-xl" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-100">
              AI短片/漫剧工作台
              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-normal text-sky-300">
                v{info?.appVersion || '1.1.0'}
              </span>
            </div>
            <div className="mt-0.5 text-[10.5px] leading-relaxed text-zinc-500">
              本地 ComfyUI + 无限画布 AI 短片/漫剧工作台：文生图、图生视频、首尾帧、多图参考、32kHz 音频与无限画布流水线。
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <a
                href="https://github.com/DearPar/MJ-Studio"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/[0.12]"
              >
                <Github className="h-3 w-3" /> 项目仓库 <ExternalLink className="h-2.5 w-2.5" />
              </a>
              <span className="rounded-lg bg-white/[0.05] px-2 py-0.5 text-[10.5px] text-zinc-400">MIT License</span>
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardTitle icon={<Cpu className="h-3.5 w-3.5 text-sky-400" />} title="运行环境" hint="后端服务与当前进程信息（只读）" />
        <KV k="工作台版本" v={`v${info?.appVersion || '—'}`} />
        <KV k="Node.js" v={info?.node || '—'} mono />
        <KV k="平台" v={info?.platform || '—'} mono />
        <KV k="后端运行时长" v={info ? `${Math.floor(info.uptimeSec / 60)} 分钟` : '—'} />
        <KV k="数据目录" v={info?.dataDir || '—'} mono />
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
          <div className="text-[10.5px] leading-relaxed text-zinc-500">
            重新检测硬件配置、匹配模型档位、补装缺失的运行环境
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('open-onboarding'))}
            className="shrink-0 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/25"
          >
            重新体检
          </button>
        </div>
      </Card>

      <Card>
        <CardTitle icon={<Boxes className="h-3.5 w-3.5 text-emerald-400" />} title="第三方组件" hint="按 MIT / Apache-2.0 等许可分发；模型权重版权归各自发布方。" />
        <div className="flex flex-wrap gap-1.5">
          {THIRD_PARTY.map((t) => (
            <span key={t} className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 text-[10.5px] text-zinc-300">
              {t}
            </span>
          ))}
        </div>
      </Card>

      <Card>
        <CardTitle icon={<Sparkles className="h-3.5 w-3.5 text-amber-400" />} title="检查更新" hint="本地部署版本不自动联网检查，升级方式见仓库 README。" />
        <div className="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 text-[10.5px] leading-relaxed text-zinc-400">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span>
            当前为 v{info?.appVersion || '1.1.0'}。升级：<span className="font-mono text-zinc-300">git pull</span> 后重新
            <span className="font-mono text-zinc-300"> npm run setup</span> 并重启服务；模型权重与 data/ 目录不会被动到。
          </span>
        </div>
      </Card>
    </div>
  );
};
