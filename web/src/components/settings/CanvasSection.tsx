import React from 'react';
import { Grid3x3, Map, Maximize, Layers3, Gauge } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { Card, CardTitle, Row, Toggle, KV } from './ui';

/** 画布：吸附 / 网格 / 小地图 / 视图与渲染口径 */
export const CanvasSection: React.FC = () => {
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const groups = useStudioStore((s) => s.groups);
  const zoom = useStudioStore((s) => s.zoom);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const showGrid = useStudioStore((s) => s.showGrid);
  const minimapOpen = useStudioStore((s) => s.minimapOpen);
  const toggleSnapGrid = useStudioStore((s) => s.toggleSnapGrid);
  const toggleMinimap = useStudioStore((s) => s.toggleMinimap);
  const setViewport = useStudioStore((s) => s.setViewport);
  const pushToast = useStudioStore((s) => s.pushToast);

  return (
    <div className="space-y-3">
      <Card>
        <CardTitle
          icon={<Grid3x3 className="h-3.5 w-3.5 text-sky-400" />}
          title="画布行为"
          hint="影响节点拖拽、连线与视图操作，与底栏的吸附/小地图按钮同步。"
        />
        <Row title="网格吸附" hint="节点拖拽对齐 16px 网格，铺流水线时更整齐">
          <Toggle checked={snapToGrid} onChange={() => toggleSnapGrid()} />
        </Row>
        <Row title="显示网格背景" hint={showGrid ? '当前显示' : '关闭吸附时会同时隐藏网格背景'}>
          <span className={`text-[11px] ${showGrid ? 'text-emerald-300' : 'text-zinc-500'}`}>{showGrid ? '已显示' : '已隐藏'}</span>
        </Row>
        <Row title="画布小地图" hint="右下角缩略图，节点多时便于定位">
          <Toggle checked={minimapOpen} onChange={() => toggleMinimap()} />
        </Row>
      </Card>

      <Card>
        <CardTitle
          icon={<Maximize className="h-3.5 w-3.5 text-emerald-400" />}
          title="视图"
          hint="画布缩放与定位。也可以直接用底栏的缩放控件。"
          right={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setViewport(0, 0, 1);
                  pushToast('已重置为 100% 并回到原点', 'info');
                }}
                className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.12]"
              >
                重置视图
              </button>
            </div>
          }
        />
        <KV k="当前缩放" v={`${Math.round(zoom * 100)}%`} />
        <KV k="节点 / 连线 / 分组" v={`${nodes.length} / ${edges.length} / ${groups.length}`} />
      </Card>

      <Card>
        <CardTitle
          icon={<Gauge className="h-3.5 w-3.5 text-amber-400" />}
          title="渲染口径（只读）"
          hint="当前画布为 React DOM 渲染 + 原生 <video> 解码，不依赖 WebGL 画布引擎。"
        />
        <div className="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 text-[10.5px] leading-relaxed text-zinc-400">
          <Layers3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span>
            节点多时建议：关闭小地图、收起右侧抽屉、把 4K 素材先降到 1080p 预览。
            视频预览永远读取原文件，不会二次转码，所以流畅度主要看磁盘与解码器。
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[10px] text-zinc-500">
          <Map className="h-3 w-3" /> 小地图渲染开销与节点数成正比，超过 ~60 个节点建议关闭。
        </div>
      </Card>
    </div>
  );
};
