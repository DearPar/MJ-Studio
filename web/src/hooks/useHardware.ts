import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '../services/api';
import { useStudioStore } from '../store/studioStore';
import type { HardwareInfo, RecommendResult } from '../types/canvas';

/**
 * 硬件遥测统一入口。
 *
 * 画布节点控制台、设置弹窗、提示词工坊都需要同一份 GPU / 模型清单数据。
 * 一律经由本 hook 读取，避免每个面板各自打一次 /api/hardware。
 */
export function useHardware(options: { autoRefresh?: boolean } = {}) {
  const { autoRefresh = true } = options;
  const hardware = useStudioStore((s) => s.hardware);
  const refreshHardware = useStudioStore((s) => s.refreshHardware);

  useEffect(() => {
    if (!autoRefresh) return;
    if (!hardware) refreshHardware();
  }, [autoRefresh, hardware, refreshHardware]);

  const refresh = useCallback(async () => {
    await refreshHardware();
  }, [refreshHardware]);

  return { hardware: hardware as HardwareInfo | null, refresh };
}

/* ------------------------------------------------------------------ */
/* /api/recommend —— 本机检验与模型推荐                                  */
/* ------------------------------------------------------------------ */

interface RecommendState {
  data: RecommendResult | null;
  loading: boolean;
  error: string | null;
}

let recommendState: RecommendState = { data: null, loading: false, error: null };
let recommendInflight: Promise<void> | null = null;
const recommendListeners = new Set<() => void>();

function emitRecommend(patch: Partial<RecommendState>) {
  recommendState = { ...recommendState, ...patch };
  recommendListeners.forEach((listener) => listener());
}

function subscribeRecommend(listener: () => void) {
  recommendListeners.add(listener);
  return () => {
    recommendListeners.delete(listener);
  };
}

/** 主动拉取推荐数据（force = true 时忽略缓存）。多处并发调用只会发一个请求。 */
export function loadRecommendation(force = false): Promise<void> {
  if (!force && recommendState.data) return Promise.resolve();
  if (recommendInflight) return recommendInflight;

  emitRecommend({ loading: true, error: null });
  recommendInflight = api
    .getRecommend()
    .then((data) => emitRecommend({ data, loading: false, error: null }))
    .catch((err: Error) => emitRecommend({ loading: false, error: err.message || '推荐数据获取失败' }))
    .finally(() => {
      recommendInflight = null;
    });

  return recommendInflight;
}

export function useRecommendation(options: { autoLoad?: boolean } = {}) {
  const { autoLoad = true } = options;
  const state = useSyncExternalStore(subscribeRecommend, () => recommendState);

  useEffect(() => {
    if (autoLoad) loadRecommendation();
  }, [autoLoad]);

  const refresh = useCallback(() => loadRecommendation(true), []);

  return { ...state, refresh };
}
