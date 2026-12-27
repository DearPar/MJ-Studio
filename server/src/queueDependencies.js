/** Resolve only successful outputs from this particular chain execution. */
export function resolveChainOutput(jobs, chainId, nodeId) {
  const upstream = chainId && jobs.find((job) => job.chainId === chainId && job.nodeId === nodeId);
  if (!upstream || upstream.status !== 'completed' || !upstream.result?.url) {
    throw new Error(`上游任务 ${nodeId} 尚未成功完成，已停止生成以避免使用旧素材。`);
  }
  return { url: upstream.result.url, lastFrameUrl: upstream.result.lastFrameUrl, kind: upstream.kind };
}
