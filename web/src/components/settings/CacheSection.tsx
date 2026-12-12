import React, { useEffect, useState } from 'react';
import { FolderOpen, HardDrive, RefreshCw, Trash2, Loader2, AlertTriangle, Server } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { Card, CardTitle, Row, KV } from './ui';

type Info = Awaited<ReturnType<typeof api.getSystemInfo>>;
type Paths = Awaited<ReturnType<typeof api.getSystemPaths>>;

/** 缓存：数据/媒体目录、体积、未引用文件清理 */
export const CacheSection: React.FC = () => {
  const pushToast = useStudioStore((s) => s.pushToast);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const [info, setInfo] = useState<Info | null>(null);
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [paths, setPaths] = useState<Paths | null>(null);
  const [dirDraft, setDirDraft] = useState('');
  const [savingDir, setSavingDir] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [i, p] = await Promise.all([api.getSystemInfo(), api.getSystemPaths()]);
      setInfo(i);
      setPaths(p);
      setDirDraft(p.envDataDir || p.dataDir);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const saveDataDir = async () => {
    const target = dirDraft.trim();
    if (!target) {
      pushToast('请填写目录路径', 'error');
      return;
    }
    setSavingDir(true);
    try {
      const r = await api.setSystemDataDir(target);
      pushToast(
        r.requiresRestart
          ? `已保存到 .env（${r.saved}），重启工作台后生效`
          : '目录与当前一致，无需切换',
        'success'
      );
      await load();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingDir(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleClean = async () => {
    if (!info?.orphan.files?.length) return;
    if (!confirmArmed) {
      setConfirmArmed(true);
      setTimeout(() => setConfirmArmed(false), 6000);
      return;
    }
    setCleaning(true);
    try {
      const r = await api.cleanMediaCache(info.orphan.files.map((f) => f.name));
      pushToast(`已清理 ${r.deleted.length} 个未引用文件，释放 ${r.freedMB} MB`, 'success');
      setConfirmArmed(false);
      await refreshAssets();
      await load();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="space-y-3">
      <Card className="!border-sky-400/25 !bg-sky-500/[0.05]">
        <CardTitle
          icon={<FolderOpen className="h-3.5 w-3.5 text-sky-300" />}
          title="切换数据 / 缓存目录"
          hint="写入 .env 的 STUDIO_DATA_DIR，重启工作台后整个数据目录（媒体、资产、队列、项目）一起搬过去。切换前请先停止服务，并把旧目录里的 media / db.json 一起复制到新目录。"
          right={
            <button
              type="button"
              disabled={savingDir}
              onClick={saveDataDir}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-sky-500 px-2.5 py-1 text-[10.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {savingDir ? <Loader2 className="h-3 w-3 animate-spin" /> : null} 保存并重启生效
            </button>
          }
        />
        <input
          value={dirDraft}
          onChange={(e) => setDirDraft(e.target.value)}
          placeholder="例如 D:/QiyuData 或 /Volumes/SSD/qiyu-data"
          className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-zinc-500">
          <span>当前生效：<span className="font-mono text-zinc-300">{paths?.dataDir || '—'}</span></span>
          {paths?.envDataDir ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">已配置 .env 覆盖，重启后使用</span>
          ) : (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5">使用默认目录（server/data）</span>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle
          icon={<Server className="h-3.5 w-3.5 text-sky-400" />}
          title="当前数据目录"
          hint="所有素材、资产、队列与项目数据都在这一个目录下；换盘请整体搬移后修改 .env 的 STUDIO_DATA_DIR。"
          right={
            <button
              type="button"
              disabled={loading}
              onClick={load}
              className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.12]"
            >
              {loading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} 刷新
            </button>
          }
        />
        {info ? (
          <div className="space-y-0.5">
            <KV k="数据根目录" v={info.dataDir} mono />
            <KV k="媒体目录" v={info.mediaDir} mono />
            <KV k="导出目录" v={info.exportsDir} mono />
            <KV k="日志目录" v={info.logsDir} mono />
            <KV k="缓存目录切换" v="上方输入框保存后写入 .env，重启生效" />
          </div>
        ) : (
          <div className="text-[11px] text-zinc-500">读取中…</div>
        )}
      </Card>

      <Card>
        <CardTitle
          icon={<HardDrive className="h-3.5 w-3.5 text-emerald-400" />}
          title="空间占用"
          hint="媒体 = 资产库与画布引用的素材文件；导出 = 剪辑成片。"
        />
        {info && (
          <>
            <Row title="媒体文件" hint={`${info.media.count} 个文件 · 资产库 ${info.assets} 条`}>
              <span className="text-[11.5px] font-mono text-zinc-100">{info.media.mb} MB</span>
            </Row>
            <Row title="导出成片" hint={`${info.exports.count} 个文件`}>
              <span className="text-[11.5px] font-mono text-zinc-100">{info.exports.mb} MB</span>
            </Row>
            <Row title="未引用文件（可清理）" hint="没有任何资产 / 画布节点引用的残留文件，通常是中断的渲染或删掉的素材">
              <span className={`text-[11.5px] font-mono ${info.orphan.count ? 'text-amber-300' : 'text-zinc-400'}`}>
                {info.orphan.count} 个 · {info.orphan.mb} MB
              </span>
            </Row>
          </>
        )}
      </Card>

      {info && info.orphan.count > 0 && (
        <Card className="!border-amber-400/25 !bg-amber-500/[0.05]">
          <CardTitle
            icon={<AlertTriangle className="h-3.5 w-3.5 text-amber-300" />}
            title="清理未引用文件"
            hint="服务端会二次校验：只删除此刻仍无任何引用的文件，且仅限媒体目录；导出目录与用户目录一律不碰。"
            right={
              <button
                type="button"
                disabled={cleaning}
                onClick={handleClean}
                className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[10.5px] font-medium ${
                  confirmArmed
                    ? 'bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                    : 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
                }`}
              >
                {cleaning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                {cleaning ? '清理中…' : confirmArmed ? `再次点击确认清理 ${info.orphan.count} 个` : `清理 ${info.orphan.count} 个未引用文件`}
              </button>
            }
          />
          <div className="max-h-[160px] space-y-1 overflow-y-auto pr-1 text-[10.5px]">
            {info.orphan.files.map((f) => (
              <div key={f.name} className="flex items-center justify-between rounded-lg bg-white/[0.02] px-2 py-1">
                <span className="truncate font-mono text-zinc-300">{f.name}</span>
                <span className="shrink-0 font-mono text-zinc-500">{f.mb} MB</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardTitle icon={<FolderOpen className="h-3.5 w-3.5 text-zinc-400" />} title="说明" />
        <div className="text-[10.5px] leading-relaxed text-zinc-500">
          本地工作台没有云端缓存策略，也不会自动删你的素材。清理动作只在你手动点击并二次确认后执行；
          删除前会列出确切文件名，删除后无法恢复（原文件若仍在磁盘其它位置可重新导入）。
        </div>
      </Card>
    </div>
  );
};
