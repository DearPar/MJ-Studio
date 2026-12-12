import React, { useEffect, useState } from 'react';
import {
  X,
  Settings,
  Globe2,
  Boxes,
  Bot,
  Grid3x3,
  HardDrive,
  BellRing,
  Info,
  Power,
  Loader2,
  Cpu,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import type { SettingsSection } from '../store/studioStore';
import { api } from '../services/api';
import { GeneralSection } from './settings/GeneralSection';
import { ModelsSection } from './settings/ModelsSection';
import { AgentSection } from './settings/AgentSection';
import { CanvasSection } from './settings/CanvasSection';
import { CacheSection } from './settings/CacheSection';
import { NotificationSection } from './settings/NotificationSection';
import { AboutSection } from './settings/AboutSection';
import { loadPrefs, savePrefs } from '../utils/settingsPrefs';

const SECTIONS: Array<{ id: SettingsSection; label: string; desc: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'general', label: '通用', desc: '语言、外观与提醒偏好', Icon: Globe2 },
  { id: 'models', label: '模型', desc: '供应商 → 模式 → 模型，生成引擎与工作流', Icon: Boxes },
  { id: 'agent', label: '创作 Agent', desc: 'Agent 能力、挂载技能与工具链', Icon: Bot },
  { id: 'canvas', label: '画布', desc: '吸附、小地图、视图与渲染口径', Icon: Grid3x3 },
  { id: 'cache', label: '缓存', desc: '数据目录、空间占用与未引用文件', Icon: HardDrive },
  { id: 'notification', label: '通知', desc: '系统通知权限与提醒阈值', Icon: BellRing },
  { id: 'about', label: '关于', desc: '版本、运行环境与第三方组件', Icon: Info },
];

export const HardwareWorkflowModal: React.FC = () => {
  const open = useStudioStore((s) => s.hardwareModalOpen);
  const setOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const section = useStudioStore((s) => s.hardwareModalTab);
  const setSection = (id: SettingsSection) => useStudioStore.setState({ hardwareModalTab: id });
  const modelsSubTab = useStudioStore((s) => s.settingsSubTab);
  const setModelsSubTab = useStudioStore((s) => s.setSettingsSubTab);
  const pushToast = useStudioStore((s) => s.pushToast);
  const hardware = useStudioStore((s) => s.hardware);
  const [confirmExit, setConfirmExit] = useState(false);
  const [shuttingDown, setShuttingDown] = useState(false);

  useEffect(() => {
    if (!open) return;
    savePrefs({ lastSection: section });
  }, [open, section]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const handleSafeShutdown = async () => {
    if (!confirmExit) {
      setConfirmExit(true);
      setTimeout(() => setConfirmExit(false), 5000);
      return;
    }
    setShuttingDown(true);
    try {
      await api.shutdownStudio();
      pushToast('已安全关闭 ComfyUI 与工作台后台并释放全部显存，可直接关闭窗口', 'success');
      setTimeout(() => {
        try {
          window.close();
        } catch {
          /* 忽略 */
        }
      }, 900);
    } catch (err) {
      pushToast((err as Error).message, 'error');
      setShuttingDown(false);
      setConfirmExit(false);
    }
  };

  const meta = SECTIONS.find((s) => s.id === section) || SECTIONS[0];

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/72 p-5 backdrop-blur-sm" onMouseDown={() => setOpen(false)}>
      <div
        data-i18n="true"
        className="flex h-[86vh] w-full max-w-[1060px] overflow-hidden rounded-[22px] libtv-glass shadow-[0_32px_90px_rgba(0,0,0,0.7)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* 左侧分区导航 */}
        <div className="flex w-[186px] shrink-0 flex-col border-r border-white/[0.07] bg-black/25">
          <div className="flex items-center gap-2 px-4 pb-2.5 pt-4">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
              <Settings className="h-4 w-4" />
            </span>
            <span className="text-[13px] font-medium text-white">设置</span>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
            {SECTIONS.map((s) => {
              const on = s.id === section;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSection(s.id)}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-[7px] text-left text-[12px] transition-colors ${
                    on ? 'bg-sky-500/15 text-sky-100' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                  }`}
                >
                  <s.Icon className={`h-3.5 w-3.5 shrink-0 ${on ? 'text-sky-300' : 'text-zinc-500'}`} />
                  <span className="truncate">{s.label}</span>
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/[0.06] p-2.5">
            <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-white/[0.03] px-2 py-1.5 text-[10px] text-zinc-500">
              <Cpu className="h-3 w-3 shrink-0 text-emerald-400" />
              <span className="truncate">
                {hardware?.gpu.name
                  ? `${hardware.gpu.name.replace(/NVIDIA\s+/i, '').slice(0, 22)} · ${(hardware.gpu.vramTotalMB / 1024).toFixed(0)}G`
                  : '检测硬件…'}
              </span>
            </div>
            <button
              type="button"
              disabled={shuttingDown}
              onClick={handleSafeShutdown}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-[10.5px] font-medium transition-colors ${
                confirmExit
                  ? 'border-rose-400/60 bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                  : 'border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              }`}
              title="安全停止 ComfyUI 与工作台后端，彻底释放 GPU 显存"
            >
              {shuttingDown ? <Loader2 className="h-3 w-3 animate-spin" /> : <Power className="h-3 w-3" />}
              {shuttingDown ? '释放中…' : confirmExit ? '再次点击确认退出' : '安全退出'}
            </button>
          </div>
        </div>

        {/* 右侧内容 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13.5px] font-medium text-white">
                <meta.Icon className="h-4 w-4 text-sky-400" />
                {meta.label}
              </div>
              <div className="mt-0.5 text-[10.5px] text-zinc-500">{meta.desc}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <a
                href="/system-check.html"
                target="_blank"
                rel="noreferrer"
                className="rounded-lg px-2 py-1 text-[10.5px] text-zinc-500 hover:text-sky-300"
              >
                独立检验页 ↗
              </a>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[12px]">
            {section === 'general' && <GeneralSection />}
            {section === 'models' && <ModelsSection subtab={modelsSubTab} onSubtabChange={setModelsSubTab} />}
            {section === 'agent' && <AgentSection />}
            {section === 'canvas' && <CanvasSection />}
            {section === 'cache' && <CacheSection />}
            {section === 'notification' && <NotificationSection />}
            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </div>
  );
};
