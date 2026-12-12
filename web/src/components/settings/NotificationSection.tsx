import React, { useEffect, useState } from 'react';
import { BellRing, ShieldCheck, Send } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { Card, CardTitle, Row, Toggle } from './ui';
import { loadPrefs, savePrefs } from '../../utils/settingsPrefs';

export const NotificationSection: React.FC = () => {
  const pushToast = useStudioStore((s) => s.pushToast);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [permission, setPermission] = useState<string>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );

  useEffect(() => {
    if (typeof Notification === 'undefined') return;
    const sync = () => setPermission(Notification.permission);
    const t = setInterval(sync, 2000);
    return () => clearInterval(t);
  }, []);

  const update = (patch: Parameters<typeof savePrefs>[0]) => setPrefs(savePrefs(patch));

  const requestPermission = async () => {
    if (typeof Notification === 'undefined') {
      pushToast('当前浏览器不支持系统通知', 'error');
      return;
    }
    const p = await Notification.requestPermission();
    setPermission(p);
    if (p === 'granted') {
      update({ notifyOnDone: true });
      pushToast('已授权通知，并自动开启完成提醒', 'success');
    } else {
      pushToast('未授予通知权限，浏览器地址栏可手动重新允许', 'info');
    }
  };

  const sendTest = () => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      pushToast('请先授权系统通知', 'info');
      return;
    }
    try {
      new Notification('测试通知', { body: '如果你看到这条，渲染完成时也会这样提醒你。', tag: 'qiyu-test' });
      pushToast('已发送测试通知', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const granted = permission === 'granted';

  return (
    <div className="space-y-3">
      <Card>
        <CardTitle
          icon={<BellRing className="h-3.5 w-3.5 text-amber-400" />}
          title="系统通知"
          hint="浏览器通知用于长时间渲染结束时提醒，不需要保持窗口在前台。"
        />
        <Row
          title="通知权限"
          hint={
            permission === 'unsupported'
              ? '当前环境不支持 Notification API'
              : granted
                ? '已授权，可在任务结束时弹通知'
                : '未授权，需要点击右侧按钮并在浏览器弹窗中选择「允许」'
          }
        >
          {granted ? (
            <span className="flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-200">
              <ShieldCheck className="h-3 w-3" /> 已授权
            </span>
          ) : (
            <button
              type="button"
              disabled={permission === 'unsupported'}
              onClick={requestPermission}
              className="rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] text-sky-200 hover:bg-sky-500/35 disabled:opacity-50"
            >
              请求授权
            </button>
          )}
        </Row>
        <Row title="发送测试通知" hint="验证系统层面的通知是否会被拦截（专注助手/勿扰模式可能屏蔽）">
          <button
            type="button"
            disabled={!granted}
            onClick={sendTest}
            className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-45"
          >
            <Send className="h-3 w-3" /> 发一条试试
          </button>
        </Row>
      </Card>

      <Card>
        <CardTitle title="提醒策略" hint="只对真正完成或失败的任务提醒；阈值用于过滤掉几秒钟的小图任务。" />
        <Row title="任务完成 / 失败时通知">
          <Toggle checked={prefs.notifyOnDone} onChange={(v) => update({ notifyOnDone: v })} disabled={!granted} />
        </Row>
        <Row title="最短耗时阈值（秒）" hint={`当前 ${prefs.notifyMinSeconds}s；0 表示任何任务都提醒`}>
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
        <CardTitle title="说明" hint="开启提醒后，后台每 5 秒轮询一次队列；关闭时不会产生任何额外请求。" />
        <div className="text-[10.5px] leading-relaxed text-zinc-500">
          队列进度同时也显示在顶栏「队列」与各节点悬浮控制台上，通知只是补一个系统层面的提醒，不影响任何渲染逻辑。
        </div>
      </Card>
    </div>
  );
};
