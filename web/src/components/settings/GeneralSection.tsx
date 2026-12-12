import React, { useEffect, useState } from 'react';
import { Globe2, Palette, BellRing, RotateCcw } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { Card, CardTitle, Row, Segmented, Toggle } from './ui';
import { loadPrefs, savePrefs } from '../../utils/settingsPrefs';

export const GeneralSection: React.FC = () => {
  const theme = useStudioStore((s) => s.theme);
  const setTheme = useStudioStore((s) => s.setTheme);
  const pushToast = useStudioStore((s) => s.pushToast);
  const [prefs, setPrefs] = useState(loadPrefs);

  useEffect(() => {
    const t = setInterval(() => setPrefs(loadPrefs()), 1500);
    return () => clearInterval(t);
  }, []);

  const update = (patch: Parameters<typeof savePrefs>[0]) => setPrefs(savePrefs(patch));

  const resetUi = () => {
    try {
      localStorage.removeItem('qiyu-settings');
    } catch {
      /* 忽略 */
    }
    setPrefs(loadPrefs());
    pushToast('界面偏好已重置（主题保留）', 'success');
  };

  return (
    <div className="space-y-3">
      <Card>
        <CardTitle
          icon={<Globe2 className="h-3.5 w-3.5 text-sky-400" />}
          title="语言"
          hint="界面语言。当前版本仅提供简体中文，多语言资源未接入。"
        />
        <Row title="界面语言" hint="繁體為字形轉換，不改動畫布內容與提示詞；English 尚未接入">
          <Segmented
            value={prefs.language}
            onChange={(v) => {
              if (v === 'en') return;
              update({ language: v });
              pushToast(v === 'zh-Hant' ? '已切換為繁體中文' : '已切換為简体中文', 'success');
            }}
            options={[
              { value: 'zh-Hans' as const, label: '简体中文' },
              { value: 'zh-Hant' as const, label: '繁體中文' },
              { value: 'en' as const, label: 'English', hint: '未接入', disabled: true },
            ]}
          />
        </Row>
      </Card>

      <Card>
        <CardTitle
          icon={<Palette className="h-3.5 w-3.5 text-violet-400" />}
          title="外观"
          hint="深色为剪辑默认配色；浅色适合白天高亮环境，画布网格与节点配色会同步切换。"
        />
        <Row title="主题" hint="立即生效，保存在本机浏览器">
          <Segmented
            value={theme}
            onChange={(v) => setTheme(v)}
            options={[
              { value: 'dark' as const, label: '深色' },
              { value: 'light' as const, label: '浅色' },
            ]}
          />
        </Row>
        <Row title="画布网格吸附" hint="节点拖拽时自动对齐 16px 网格（与底栏吸附按钮同步）">
          <Toggle
            checked={useStudioStore((s) => s.snapToGrid)}
            onChange={() => useStudioStore.getState().toggleSnapGrid()}
          />
        </Row>
      </Card>

      <Card>
        <CardTitle
          icon={<BellRing className="h-3.5 w-3.5 text-amber-400" />}
          title="提醒"
          hint="渲染任务结束时的系统通知，避免长时间等待时反复切回窗口。"
        />
        <Row title="任务完成 / 失败时通知" hint="需要浏览器通知权限，可在「通知」分区授权">
          <Toggle checked={prefs.notifyOnDone} onChange={(v) => update({ notifyOnDone: v })} />
        </Row>
        <Row title="仅在任务超过阈值时提醒" hint={`当前阈值 ${prefs.notifyMinSeconds}s，短任务不打扰`}>
          <input
            type="number"
            min={0}
            max={600}
            value={prefs.notifyMinSeconds}
            onChange={(e) => update({ notifyMinSeconds: Math.max(0, Number(e.target.value) || 0) })}
            className="w-16 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-right text-[11.5px] text-zinc-100 outline-none focus:border-sky-400/60"
          />
        </Row>
      </Card>

      <Card>
        <CardTitle title="界面偏好" hint="只清理本机界面偏好（语言/提醒/上次分区），不影响模型配置、技能和素材。" />
        <button
          type="button"
          onClick={resetUi}
          className="flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
        >
          <RotateCcw className="h-3.5 w-3.5 text-amber-300" /> 重置界面偏好
        </button>
      </Card>
    </div>
  );
};
