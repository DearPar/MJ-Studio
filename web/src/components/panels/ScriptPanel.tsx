import React, { useRef, useState } from 'react';
import { X, Sparkles, Wand2, Plus, Trash2, Loader2, Film, Users, FileUp, FileSpreadsheet, FileText, Download, Table2 } from 'lucide-react';
import type { CanvasNode, ScriptAssets, ScriptShot, VideoGenMode } from '../../types/canvas';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { LOCAL_IMAGE_MODELS, LOCAL_VIDEO_MODELS } from '../../utils/dramaCompiler';
import { NewBadge } from '../NewBadge';
import { PenLine, Clapperboard, Boxes, Scissors } from 'lucide-react';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

/**
 * UI-Decoupled Script Panel (`脚本 NEW` & `脚本（旧版） Beta`)
 * Reads/writes strictly via `node.scriptData` / `node.text` so skin upgrades require zero data migration.
 */
export const ScriptPanel: React.FC<Props> = ({ node, onClose }) => {
  const updateNode = useStudioStore((s) => s.updateNode);
  const characters = useStudioStore((s) => s.characters);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const spawnStoryboardNode = useStudioStore((s) => s.spawnStoryboardNode);
  const boardNodes = useStudioStore((s) => s.nodes);
  const hasStoryboardNode = boardNodes.some(
    (n) => n.kind === 'storyboard' && n.storyboardData?.sourceNodeId === node.id
  );
  const spawnAssetPipeline = useStudioStore((s) => s.spawnAssetPipeline);
  const generateAssetImages = useStudioStore((s) => s.generateAssetImages);
  const generateShotVideos = useStudioStore((s) => s.generateShotVideos);
  const runAutoFilm = useStudioStore((s) => s.runAutoFilm);
  const library = useStudioStore((s) => s.characters);
  const refreshCharacters = useStudioStore((s) => s.refreshCharacters);
  const pushToast = useStudioStore((s) => s.pushToast);

  const isLegacy = node.kind === 'script_legacy';
  const scriptData = node.scriptData || { story: '', targetDurationSec: 60, shotCount: 6, shots: [] };

  const [story, setStory] = useState(scriptData.story || '');
  const [targetSec, setTargetSec] = useState(scriptData.targetDurationSec || 60);
  const [shotCount, setShotCount] = useState(scriptData.shotCount || 6);
  const [shots, setShots] = useState<ScriptShot[]>(scriptData.shots || []);
  const [breaking, setBreaking] = useState(false);
  const [writing, setWriting] = useState(false);
  const [styleHint, setStyleHint] = useState('');
  const [assets, setAssets] = useState<ScriptAssets>(
    scriptData.assets || { characters: [], scenes: [], props: [] }
  );
  const [assetChecked, setAssetChecked] = useState<Record<string, boolean>>({});
  const [boardMode, setBoardMode] = useState<'llm' | 'rules' | ''>(scriptData.assets ? 'llm' : '');
  const [generatingAssets, setGeneratingAssets] = useState(false);
  const [generatingShots, setGeneratingShots] = useState(false);
  const [linkMode, setLinkMode] = useState<'ref' | 'chain'>(scriptData.linkMode || 'ref');
  const [assetModel, setAssetModel] = useState('h3-image-int8');
  const [videoModel, setVideoModel] = useState(scriptData.segments?.[0]?.modelPreset || 'h3-cinema-pro');
  const [importingDoc, setImportingDoc] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<null | 'xlsx' | 'docx' | 'pdf'>(null);
  const [importedBadge, setImportedBadge] = useState<string>('');
  const [dragOverDoc, setDragOverDoc] = useState(false);
  const docFileInputRef = useRef<HTMLInputElement>(null);

  const handleImportDocFile = async (file: File) => {
    setImportingDoc(true);
    try {
      const res = await api.importScriptDoc(file);
      if (res.mode === 'storyboard_table' && res.shots.length > 0) {
        const parsedShots = res.shots as unknown as ScriptShot[];
        const totalDur = res.totalDurationSec || parsedShots.reduce((a, b) => a + Number(b.duration || 5), 0);
        setStory(res.story);
        setTargetSec(totalDur);
        setShotCount(parsedShots.length);
        syncData(parsedShots, res.story, totalDur, parsedShots.length);
        setImportedBadge(`${res.filename} · 直接导入 ${parsedShots.length} 镜头`);
      } else {
        const nextCount = res.recommendedShotCount || shotCount;
        const nextDur = res.recommendedDurationSec || targetSec;
        setStory(res.story);
        setShotCount(nextCount);
        setTargetSec(nextDur);
        syncData(shots, res.story, nextDur, nextCount);
        setImportedBadge(`${res.filename} · 已提取全文 (${res.pageCount}页)`);
      }
      pushToast(res.summary, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setImportingDoc(false);
    }
  };

  /** 把当前分镜表铺到画布上（生成或更新一个分镜表节点，绑定本脚本节点实时同步） */
  const handleSpawnStoryboard = () => {
    updateNode(node.id, {
      scriptData: { story, targetDurationSec: targetSec, shotCount, shots, assets, linkMode },
    });
    spawnStoryboardNode({
      sourceNodeId: node.id,
      shots,
      story,
      title: node.title,
    });
    onClose();
  };

  const handleExportDoc = async (fmt: 'xlsx' | 'docx' | 'pdf') => {
    if (!shots.length && !story.trim()) {
      pushToast('请先输入剧本或生成分镜后再导出', 'info');
      return;
    }
    setExportingFmt(fmt);
    try {
      await api.exportScriptDoc(fmt, {
        title: node.title || 'Qiyu_Studio_分镜表',
        story,
        shots: shots as unknown as Array<Record<string, unknown>>,
      });
      pushToast(`已导出 ${fmt.toUpperCase()} 分镜文档`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExportingFmt(null);
    }
  };

  // 资产库索引：kind:name → 条目（旧数据无 kind 视为人物）
  const libraryIndex = React.useMemo(() => {
    const map = new Map<string, { imageUrl?: string }>();
    for (const item of library || []) {
      const kind = item.kind || 'character';
      if (item.imageUrl) map.set(`${kind}:${item.name}`, { imageUrl: item.imageUrl });
    }
    return map;
  }, [library]);

  React.useEffect(() => {
    refreshCharacters().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 把清单里的资产与库对齐：同类别同名且库里有图 → 直接复用（省一次生成） */
  const bindLibrary = (next: ScriptAssets): ScriptAssets => {
    const bind = (kind: 'character' | 'scene' | 'prop') => (a: { name: string; prompt: string; imageUrl?: string }) => {
      const hit = libraryIndex.get(`${kind}:${a.name}`);
      return hit?.imageUrl ? { ...a, imageUrl: hit.imageUrl, fromLibrary: true } : a;
    };
    return {
      characters: (next.characters || []).map(bind('character')),
      scenes: (next.scenes || []).map(bind('scene')),
      props: (next.props || []).map(bind('prop')),
    };
  };

  // 库数据到达（或首次打开）时，把现有资产清单与库对齐一次——否则从旧数据打开的面板不会复用库图
  React.useEffect(() => {
    if (!assets) return;
    const bound = bindLibrary(assets);
    if (JSON.stringify(bound) !== JSON.stringify(assets)) {
      setAssets(bound);
      updateNode(node.id, {
        scriptData: { ...scriptData, story, targetDurationSec: targetSec, shotCount, shots, assets: bound, linkMode },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryIndex]);

  const syncData = (
    nextShots: ScriptShot[],
    nextStory = story,
    nextTarget = targetSec,
    nextCount = shotCount,
    nextAssets?: ScriptAssets
  ) => {
    setShots(nextShots);
    const nextAssetData = nextAssets ? bindLibrary(nextAssets) : assets;
    if (nextAssets) {
      const bound = bindLibrary(nextAssets);
      setAssets(bound);
      const fresh: Record<string, boolean> = {};
      for (const key of ['characters', 'scenes', 'props'] as const) {
        bound[key].forEach((a) => {
          fresh[`${key}:${a.name}`] = true;
        });
      }
      setAssetChecked(fresh);
    }
    const cur = useStudioStore.getState().nodes.find((n) => n.id === node.id)?.scriptData;
    updateNode(node.id, {
      scriptData: {
        ...(cur || {}),
        story: nextStory,
        targetDurationSec: nextTarget,
        shotCount: nextCount,
        shots: nextShots,
        assets: nextAssetData,
        linkMode,
      },
    });
  };

  /** AI 写剧本：一句话梗概 → 结构化剧本 + 角色/场景/道具 */
  const handleWriteScript = async () => {
    setWriting(true);
    try {
      const res = await api.writeScript({
        idea: story.trim(),
        durationSec: targetSec,
        styleHint: styleHint.trim(),
      });
      setStory(res.scriptText);
      const nextAssets: ScriptAssets = {
        characters: res.characters.map((c) => ({
          name: c.name,
          prompt: `电影定妆照，${c.role}，${c.look}，中性背景，柔和轮廓光，35mm，清晰五官与服装材质`,
        })),
        scenes: res.scenes.map((sc) => ({ name: sc.name, prompt: `场景空镜，${sc.look}，电影质感，写实光线` })),
        props: res.props.map((p) => ({ name: p.name, prompt: `道具特写，${p.look}，中性背景，柔和光` })),
      };
      syncData(shots, res.scriptText, res.durationSec, shotCount, nextAssets);
      setStyleHint(res.style || styleHint);
      pushToast(`剧本《${res.title}》已生成：${res.beats.length} 场 · ${res.characters.length} 角色（${res.provider}）`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setWriting(false);
    }
  };

  /** 勾选过滤后的资产（未勾选的不铺到画布） */
  const selectedAssets = (): ScriptAssets => {
    const keep = (key: 'characters' | 'scenes' | 'props') =>
      (assets[key] || []).filter((a) => assetChecked[`${key}:${a.name}`] !== false);
    return { characters: keep('characters'), scenes: keep('scenes'), props: keep('props') };
  };

  /**
   * 一键智能切分：单一本地模型一次只能生成有限时长（Wan2.2 ≤5s / H3 ≤15s），
   * 长镜头必须切。这里把超过所选模型上限的镜头按比例拆成多段（台词/画面继承、时长按比例重算），
   * 并保证拆完后每镜都 ≤ 模型上限，后续「生成全部镜头 / 一键成片」才能一段段排队渲染。
   */
  const handleSmartSplit = () => {
    const cap = LOCAL_VIDEO_MODELS.find((m) => m.id === videoModel);
    const limit = cap?.maxSec || 5;
    if (!shots.length) {
      pushToast('请先「AI 拆解分镜」生成镜头表，再一键切分', 'info');
      return;
    }
    const SPEECH = 3.5; // 字/秒，与后端语速账本同口径
    const dialogueChars = (s: ScriptShot) =>
      String(s.dialogue && s.dialogue !== '无' ? s.dialogue : s.dialogueAudio || '')
        .split('\n')
        .map((l) => l.replace(/^[^：:]{1,12}[：:]\s*/, '').trim())
        .filter((l) => l && l !== '无')
        .join(' ').length;
    const next: ScriptShot[] = [];
    let splitCount = 0;
    for (const s of shots) {
      const dur = Math.max(1, Number(s.duration) || 5);
      if (dur <= limit + 1e-6) {
        next.push({ ...s, shotNumber: next.length + 1 });
        continue;
      }
      // 超上限：按「台词实需时长」与「时长比例」取最大者定每段长度，保证台词不被截断
      const needSec = Math.max(dur, Math.ceil(dialogueChars(s) / SPEECH) + 1.5);
      const parts = Math.ceil(needSec / limit);
      const per = Math.max(1, Math.floor((needSec / parts) * 2) / 2); // 0.5s 粒度
      const chars = dialogueChars(s);
      // 台词按字数比例分摊到各段（末段兜底剩余），画面/光影/音效/站位继承
      const lineRange = (p: number): [number, number] => {
        if (p === parts - 1) return [Math.floor((chars * (p * per)) / needSec), chars];
        return [Math.floor((chars * (p * per)) / needSec), Math.floor((chars * ((p + 1) * per)) / needSec)];
      };
      for (let p = 0; p < parts; p += 1) {
        const [takeFrom, takeTo] = lineRange(p);
        const lines = String(s.dialogue && s.dialogue !== '无' ? s.dialogue : s.dialogueAudio || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const joined = lines.join(' ');
        const slice = joined.slice(takeFrom, takeTo).trim();
        const dSec = p === parts - 1 ? Math.max(1, Number((needSec - p * per).toFixed(1))) : per;
        next.push({
          ...s,
          id: `${s.id}-part${p + 1}`,
          shotNumber: next.length + 1,
          duration: dSec,
          arc: `${s.arc || '推进'}·${p + 1}`,
          visual: `${s.visual || ''}${p > 0 ? '（承接上一段结尾动作与站位，继续推进）' : ''}`,
          dialogue: slice || '无',
          dialogueAudio: slice || s.dialogueAudio || '',
          h3Prompt: `${s.h3Prompt || ''}${p > 0 ? ' [续接上一段，保持动作与站位连续]' : ''}`,
          groupId: undefined,
          groupTitle: undefined,
        });
      }
      splitCount += 1;
    }
    const totalSec = next.reduce((a, b) => a + Number(b.duration || 5), 0);
    syncData(next, story, Math.round(totalSec), next.length);
    pushToast(
      `已按「${cap?.label || videoModel}」上限 ${limit}s 切分：${shots.length} 镜 → ${next.length} 镜（拆分 ${splitCount} 个长镜头），总时长 ${Math.round(totalSec)}s`,
      'success'
    );
  };

  const handleBreakdown = async () => {
    setBreaking(true);
    try {
      // 如果已经做过制作计划（锁项/风格锚点），分镜严格按锁项生成
      const existingPlan = useStudioStore.getState().nodes.find((n) => n.id === node.id)?.scriptData?.productionPlan;
      const res = await api.storyboardBreakdown({
        story,
        targetDurationSec: targetSec,
        shotCount,
        styleHint: styleHint.trim() || undefined,
        plan: (existingPlan as unknown as Record<string, unknown>) || null,
      });
      const parsed = (res.shots || []) as unknown as ScriptShot[];
      const nextAssets: ScriptAssets = res.assets || { characters: [], scenes: [], props: [] };
      syncData(parsed, story || res.title, res.totalDurationSec, parsed.length, nextAssets);
      setBoardMode(res.mode);
      const assetCount =
        nextAssets.characters.length + nextAssets.scenes.length + nextAssets.props.length;
      if (res.warning) pushToast(res.warning, 'info');
      else
        pushToast(
          `已拆 ${parsed.length} 镜 · 资产 ${assetCount} 项（${res.mode === 'llm' ? '大模型' : '规则引擎'} · ${res.provider}）`,
          'success'
        );
      setStory((prev) => (prev.trim() ? prev : res.title));

      // 拆完直接铺画布：面板有表而画布空白是用户最容易误判为「没生效」的地方。
      // 已铺过（该剧本节点有出边）则不再重复铺，避免越点节点越多。
      const alreadySpawned = useStudioStore.getState().edges.some((e) => e.sourceId === node.id);
      if (parsed.length && !alreadySpawned) {
        const keepUnchecked = (key: 'characters' | 'scenes' | 'props') =>
          (nextAssets[key] || []).filter((a) => assetChecked[`${key}:${a.name}`] !== false);
        const picked = {
          characters: keepUnchecked('characters'),
          scenes: keepUnchecked('scenes'),
          props: keepUnchecked('props'),
        };
        setTimeout(() => {
          spawnAssetPipeline({
            story: story || res.title,
            shots: parsed,
            assets: picked,
            title: node.title,
            originNodeId: node.id,
            linkMode,
            assetModelPreset: assetModel,
            videoModelPreset: videoModel,
          });
        }, 350);
      } else if (parsed.length) {
        pushToast('剧本与资产已更新；画布节点保持不动，需要重铺请点「按资产铺画布」', 'info');
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBreaking(false);
    }
  };

  const updateShot = (idx: number, patch: Partial<ScriptShot>) => {
    const next = shots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    syncData(next);
  };

  const addManualShot = () => {
    const num = shots.length + 1;
    const item: ScriptShot = {
      id: `shot-${Date.now()}`,
      shotNumber: num,
      arc: '推进镜头',
      scale: '中景 Medium',
      camera: '缓慢推镜 Slow Push-In',
      duration: 5,
      character: characters[0]?.name || '主角',
      recommendedMode: num === 1 ? 'ref2va' : 'flf2v',
      visual: `镜头 ${num} 画面描述...`,
      dialogueAudio: '环境氛围音与自然对白',
      h3Prompt: 'Cinematic medium tracking shot, natural lighting, native 32kHz stereo ambience.',
    };
    syncData([...shots, item]);
  };

  const handleSpawnCanvas = () => {
    if (!shots.length) {
      pushToast('请先点击「AI 拆解分镜」生成镜头表', 'info');
      return;
    }
    const picked = selectedAssets();
    const hasAssets = picked.characters.length + picked.scenes.length + picked.props.length > 0;
    if (hasAssets) {
      spawnAssetPipeline({ story, shots, assets: picked, title: node.title, originNodeId: node.id, linkMode, assetModelPreset: assetModel, videoModelPreset: videoModel });
    } else {
      spawnStoryboardPipeline(story, shots, node.id);
    }
    onClose();
  };

  /** 生成全部镜头：资产图还没出图时先提醒（chain 模式需要资产图先就绪） */
  const handleGenerateShots = async () => {
    if (generatingShots) return;
    setGeneratingShots(true);
    try {
      let count = await generateShotVideos(node.id, linkMode);
      if (!count) {
        const picked = selectedAssets();
        spawnAssetPipeline({ story, shots, assets: picked, title: node.title, originNodeId: node.id, linkMode, assetModelPreset: assetModel, videoModelPreset: videoModel });
        await new Promise((r) => setTimeout(r, 400));
        count = await generateShotVideos(node.id, linkMode);
      }
    } finally {
      setGeneratingShots(false);
    }
  };

  /** 一键生成全部资产图；画布上还没铺的话先自动铺一遍再提交 */
  const handleGenerateAssets = async () => {
    if (generatingAssets) return;
    setGeneratingAssets(true);
    try {
      let count = await generateAssetImages(node.id);
      if (!count) {
        const picked = selectedAssets();
        spawnAssetPipeline({ story, shots, assets: picked, title: node.title, originNodeId: node.id, linkMode, assetModelPreset: assetModel, videoModelPreset: videoModel });
        await new Promise((r) => setTimeout(r, 400));
        count = await generateAssetImages(node.id);
      }
      if (count) pushToast(`资产图已排队 ${count} 张，生成完自动回填到画布节点`, 'success');
    } finally {
      setGeneratingAssets(false);
    }
  };

  /** 一键成片：剧本 → 制作计划 → 分镜 → 资产锚点/资产图 → 镜头视频 → 配音配乐 → 成片，全部落画布节点 */
  const handleAutoFilm = () => {
    const text = story.trim();
    if (!text) {
      pushToast('请先输入故事梗概或完整剧本', 'info');
      return;
    }
    const cur = useStudioStore.getState().nodes.find((n) => n.id === node.id)?.scriptData;
    updateNode(node.id, { scriptData: { ...(cur || { story: text, targetDurationSec: targetSec, shotCount, shots: [] }), story: text, linkMode } });
    onClose();
    void runAutoFilm({
      scriptNodeId: node.id,
      story: text,
      styleHint: styleHint.trim(),
      shotCount,
      targetDurationSec: targetSec,
      linkMode,
      voice: 'zh-CN-YunxiNeural',
      assetModelPreset: assetModel,
      videoModelPreset: videoModel,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-6 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className={`relative flex h-[84vh] w-full max-w-[1120px] flex-col rounded-[20px] libtv-glass overflow-hidden ${
          dragOverDoc ? 'ring-2 ring-sky-400/70' : ''
        }`}
        onMouseDown={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOverDoc(true);
          }
        }}
        onDragLeave={() => setDragOverDoc(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverDoc(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleImportDocFile(f);
        }}
      >
        <input
          ref={docFileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,.docx,.pdf,.txt,.md"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportDocFile(f);
            e.target.value = '';
          }}
        />
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="text-[14px] font-medium text-white">{node.title}</span>
            {isLegacy ? (
              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-white/10 text-zinc-400">旧版 Beta</span>
            ) : (
              <NewBadge />
            )}
            <span className="text-[11.5px] text-zinc-400">支持导入 Excel / Word / PDF 分镜剧本 · 自动绑定角色库与 H3 节点</span>
            {importedBadge && (
              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-200">
                {importedBadge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isLegacy && (
              <button
                type="button"
                disabled={importingDoc}
                onClick={() => docFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11.5px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                title="支持导入 .xlsx / .xls / .csv 分镜表直接解析，以及 .docx Word / .pdf 剧本提取（也支持直接拖入窗口）"
              >
                {importingDoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                <span>{importingDoc ? '解析文档中…' : '导入 Excel / Word / PDF'}</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {isLegacy ? (
          <div className="flex flex-1 flex-col gap-3 p-5">
            <div className="flex items-center justify-between text-[12px] text-zinc-400">
              <span>自由文本剧本模式（旧版兼容）— 可直接作为上游文本输入给图片/视频节点</span>
              <button
                type="button"
                onClick={() => updateNode(node.id, { kind: 'script', scriptData: { story: node.text || '', targetDurationSec: 60, shotCount: 6, shots: [] } })}
                className="rounded-lg bg-sky-500/20 px-3 py-1 text-sky-300 hover:bg-sky-500/30"
              >
                升级为「脚本 NEW」结构化分镜
              </button>
            </div>
            <textarea
              value={node.text || ''}
              onChange={(e) => updateNode(node.id, { text: e.target.value })}
              placeholder="在此自由撰写剧本、对白与场次说明..."
              className="flex-1 resize-none rounded-2xl border border-white/[0.08] bg-[#161618] p-4 text-[13.5px] leading-relaxed text-zinc-100 outline-none select-text"
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden p-5 gap-4">
            {/* Story Input + Controls */}
            <div className="grid grid-cols-12 gap-3.5 rounded-2xl border border-white/[0.07] bg-[#171719] p-4">
              <div className="col-span-8">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-[11.5px] text-zinc-400">故事大纲 / 完整剧本输入</span>
                  {boardMode && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9.5px] ${
                        boardMode === 'llm' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {boardMode === 'llm' ? '大模型分镜' : '规则引擎兜底'}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                    <input
                      value={styleHint}
                      onChange={(e) => setStyleHint(e.target.value)}
                      placeholder="风格倾向（可选）"
                      className="w-36 rounded-lg border border-white/[0.08] bg-black/30 px-2 py-1 text-[10.5px] text-zinc-200 placeholder-zinc-600 outline-none select-text focus:border-sky-400/50"
                    />
                    <button
                      type="button"
                      disabled={writing}
                      onClick={handleWriteScript}
                      title="用本地大模型把梗概扩写成完整短剧本，并抽出人物 / 场景 / 物品"
                      className="flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/15 px-2 py-1 text-[10.5px] font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                    >
                      {writing ? <Loader2 className="h-3 w-3 animate-spin" /> : <PenLine className="h-3 w-3" />}
                      {writing ? '写作中…' : 'AI 写剧本'}
                    </button>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={story}
                  onChange={(e) => {
                    setStory(e.target.value);
                    updateNode(node.id, { scriptData: { ...scriptData, story: e.target.value } });
                  }}
                  placeholder="输入你的长视频故事梗概或完整台本，系统将自动拆解为多镜头分镜（景别 / 运镜 / 画面 / 对白与32kHz音效 / 角色绑定）..."
                  className="w-full resize-none rounded-xl border border-white/[0.07] bg-black/35 p-3 text-[12.5px] leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none select-text focus:border-sky-400/50"
                />
              </div>

              <div className="col-span-4 flex flex-col justify-between">
                <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                  <label className="block">
                    <span className="text-zinc-400">目标成片时长</span>
                    <select
                      value={targetSec}
                      onChange={(e) => {
                        const sec = Number(e.target.value);
                        setTargetSec(sec);
                        setShotCount(Math.min(24, Math.max(4, Math.round(sec / 5))));
                      }}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-2 text-zinc-100 outline-none"
                    >
                      {![20, 30, 60, 120, 180].includes(targetSec) && (
                        <option value={targetSec}>{targetSec} 秒 (当前分镜总计)</option>
                      )}
                      <option value={20}>20 秒 (4 镜头快速样片)</option>
                      <option value={30}>30 秒 (6 镜头标准短片)</option>
                      <option value={60}>1 分钟 (12 镜头完整短片)</option>
                      <option value={120}>2 分钟 (16 镜头长剧情)</option>
                      <option value={180}>3 分钟 (24 镜头完整微电影)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-zinc-400">拆解镜头数</span>
                    <input
                      type="number"
                      min={3}
                      max={24}
                      value={shotCount}
                      onChange={(e) => setShotCount(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-2 text-zinc-100 outline-none select-text"
                    />
                  </label>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-2.5 text-[11px]">
                  <label className="block" title="仅本机已安装的本地生图模型（ComfyUI）">
                    <span className="text-zinc-400">资产生图模型（本地）</span>
                    <select
                      value={assetModel}
                      onChange={(e) => setAssetModel(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2 py-1.5 text-[11px] text-zinc-100 outline-none"
                    >
                      {LOCAL_IMAGE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} · {m.steps}步
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block" title="仅本机已安装的本地视频模型（ComfyUI）">
                    <span className="text-zinc-400">分镜视频模型（本地）</span>
                    <select
                      value={videoModel}
                      onChange={(e) => setVideoModel(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2 py-1.5 text-[11px] text-zinc-100 outline-none"
                    >
                      {LOCAL_VIDEO_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {(() => {
                  const cap = LOCAL_VIDEO_MODELS.find((m) => m.id === videoModel);
                  return cap ? (
                    <div className="mt-1.5 text-[10px] leading-snug text-zinc-500">
                      {cap.brief}
                      {cap.nativeAudio ? ' · 对白由视频原生生成为主，不重复叠 TTS' : ' · 无原生音轨，自动走对齐配音 + 字幕'}
                    </div>
                  ) : null;
                })()}

                <div className="flex flex-col gap-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={breaking}
                      onClick={handleBreakdown}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/20 border border-sky-400/40 py-2 text-[12.5px] font-medium text-sky-200 hover:bg-sky-500/30 hover:text-white"
                    >
                      {breaking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      <span>AI 拆解分镜 + 抽资产</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSpawnCanvas}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-zinc-100 py-2 text-[12.5px] font-semibold text-zinc-950 hover:bg-white"
                    >
                      <Wand2 className="h-4 w-4" />
                      <span>按资产铺画布</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoFilm}
                    title="AI 全流程：剧本 → 制作计划 → 分镜 → 资产锚点/资产图 → 镜头视频 → 配音+配乐 → 精剪成片，每一步都在画布生成节点"
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500/80 via-fuchsia-500/75 to-sky-500/80 py-2 text-[12.5px] font-semibold text-white shadow-lg shadow-fuchsia-500/10 hover:brightness-110"
                  >
                    <Film className="h-4 w-4" />
                    <span>一键成片 · AI 全流程（6 步全部落画布）</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Asset List：角色 / 场景 / 道具（来自大模型分镜） */}
            {assets.characters.length + assets.scenes.length + assets.props.length > 0 && (
              <div className="rounded-2xl border border-white/[0.07] bg-[#171719] px-3.5 py-3">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-200">
                    <Boxes className="h-3.5 w-3.5 text-violet-300" />
                    资产清单（
                    {assets.characters.length + assets.scenes.length + assets.props.length}）
                    <span className="ml-1 text-[10px] font-normal text-zinc-500">
                      人物定妆 / 场景空镜 / 物品特写，生成后作为每镜参考图
                    </span>
                  </div>
                  <div className="flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      disabled={generatingAssets}
                      onClick={handleGenerateAssets}
                      title="把勾选的资产一次性提交生图（未铺画布会先自动铺）"
                      className="mr-1 flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                    >
                      {generatingAssets ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                      {generatingAssets ? '提交中…' : '生成全部资产图'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        (['characters', 'scenes', 'props'] as const).forEach((k) =>
                          assets[k].forEach((a) => {
                            next[`${k}:${a.name}`] = true;
                          })
                        );
                        setAssetChecked(next);
                      }}
                      className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssetChecked({})}
                      className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                    >
                      全不选
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    { key: 'characters' as const, label: '人物资产', dot: 'bg-sky-400' },
                    { key: 'scenes' as const, label: '场景资产', dot: 'bg-emerald-400' },
                    { key: 'props' as const, label: '物品资产', dot: 'bg-amber-400' },
                  ]).map((group) => (
                    <div key={group.key} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-2">
                      <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] text-zinc-400">
                        <span className={`h-1.5 w-1.5 rounded-full ${group.dot}`} />
                        {group.label}（{assets[group.key].length}
                        {assets[group.key].some((a) => a.fromLibrary)
                          ? ` · 库 ${assets[group.key].filter((a) => a.fromLibrary).length}`
                          : ''}
                        ）
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {assets[group.key].length === 0 && (
                          <span className="text-[10px] text-zinc-600">无</span>
                        )}
                        {assets[group.key].map((asset) => {
                          const on = assetChecked[`${group.key}:${asset.name}`] !== false;
                          return (
                            <button
                              key={`${group.key}:${asset.name}`}
                              type="button"
                              title={asset.prompt}
                              onClick={() =>
                                setAssetChecked((prev) => ({ ...prev, [`${group.key}:${asset.name}`]: !on }))
                              }
                              className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                                on
                                  ? asset.fromLibrary
                                    ? 'border-sky-400/55 bg-sky-500/15 text-sky-200'
                                    : 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                                  : 'border-white/[0.08] bg-white/[0.02] text-zinc-500 line-through'
                              }`}
                            >
                              {asset.fromLibrary ? '📚 ' : ''}
                              {asset.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Structured Storyboard Table */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#161618]">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2.5 text-[12px]">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-zinc-200">结构化分镜表 ({shots.length} 镜头)</span>
                  <span className="text-zinc-500">
                    合计预估：{shots.reduce((a, b) => a + Number(b.duration || 5), 0)} 秒 · 自动衔接 Ref2VA + FLF2V 保持人物一致
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('xlsx')}
                    className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/12 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/22 disabled:opacity-50"
                    title="导出带样式的专业 Excel 分镜表 (.xlsx)"
                  >
                    {exportingFmt === 'xlsx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileSpreadsheet className="h-3 w-3" />}
                    导出 Excel
                  </button>
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('docx')}
                    className="flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/12 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/22 disabled:opacity-50"
                    title="导出 Word 剧本与分镜表 (.docx)"
                  >
                    {exportingFmt === 'docx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                    导出 Word
                  </button>
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('pdf')}
                    className="flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/12 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/22 disabled:opacity-50"
                    title="导出高清中文 PDF 分镜单 (.pdf)"
                  >
                    {exportingFmt === 'pdf' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    导出 PDF
                  </button>
                  <div className="mr-1 flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.03] p-0.5 text-[10px]">
                    {([
                      { id: 'ref' as const, label: '参考图一致', tip: '每镜用角色/场景/道具图做参考（<Picture n>）' },
                      { id: 'chain' as const, label: '首尾帧连续', tip: '上一镜末帧自动接下一镜首帧（FLF2V，串行渲染）' },
                    ]).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        title={it.tip}
                        onClick={() => {
                          setLinkMode(it.id);
                          updateNode(node.id, { scriptData: { ...scriptData, story, targetDurationSec: targetSec, shotCount, shots, assets, linkMode: it.id } });
                        }}
                        className={`rounded-md px-1.5 py-0.5 transition-colors ${
                          linkMode === it.id ? 'bg-sky-500/25 text-sky-200' : 'text-zinc-500 hover:text-zinc-300'
                        }`}
                      >
                        {it.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleSpawnStoryboard}
                    title="把当前分镜表作为一个节点摆到画布上，并随本脚本节点实时同步更新"
                    className="flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
                  >
                    <Table2 className="h-3 w-3" />
                    {hasStoryboardNode ? '同步分镜表到画布' : '生成分镜表到画布'}
                  </button>
                  <button
                    type="button"
                    disabled={generatingShots}
                    onClick={handleGenerateShots}
                    title="按当前衔接方式提交全部镜头渲染（首尾帧连续会串行排队）"
                    className="flex items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/30 disabled:opacity-50"
                  >
                    {generatingShots ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clapperboard className="h-3 w-3" />}
                    {generatingShots ? '提交中…' : '生成全部镜头'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSmartSplit}
                    title={`单一模型一次只能生成有限时长：按当前所选模型上限 ${LOCAL_VIDEO_MODELS.find((m) => m.id === videoModel)?.maxSec || 5}s 自动把长镜头切成多段（台词按字数分摊、画面继承），切完即可逐段排队渲染`}
                    className="flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                  >
                    <Scissors className="h-3 w-3" />
                    一键智能切分
                  </button>
                  <button
                    type="button"
                    onClick={addManualShot}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/[0.14]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 新增镜头
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {shots.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-[13px] text-zinc-500">
                    <Film className="mb-2 h-8 w-8 text-zinc-700" />
                    输入故事大纲并点击「AI 自动拆解分镜」，即可生成可编辑分镜并一键铺设完整画布流水线
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead className="sticky top-0 bg-[#1B1B1D] text-[11px] text-zinc-400">
                      <tr className="border-b border-white/[0.07]">
                        <th className="w-10 px-3 py-2.5">#</th>
                        <th className="w-40 px-2 py-2.5">景别 / 运镜</th>
                        <th className="px-2 py-2.5">画面与 MiniMax H3 提示词</th>
                        <th className="w-48 px-2 py-2.5">对白 / 32kHz 音效</th>
                        <th className="w-44 px-2 py-2.5">绑定角色 / 模式</th>
                        <th className="w-18 px-2 py-2.5">时长</th>
                        <th className="w-10 px-2 py-2.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {shots.map((s, idx) => (
                        <tr key={s.id} className="hover:bg-white/[0.02]">
                          <td className="px-3 py-2.5 align-top font-semibold text-sky-400">#{s.shotNumber}</td>
                          <td className="px-2 py-2.5 align-top space-y-1.5">
                            <input
                              value={s.scale}
                              onChange={(e) => updateShot(idx, { scale: e.target.value })}
                              className="w-full rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200 outline-none select-text"
                            />
                            <input
                              value={s.camera}
                              onChange={(e) => updateShot(idx, { camera: e.target.value })}
                              className="w-full rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-400 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <textarea
                              rows={4}
                              value={s.h3Prompt}
                              onChange={(e) => updateShot(idx, { h3Prompt: e.target.value })}
                              className="w-full resize-none rounded-lg bg-white/[0.04] p-2 text-[11px] leading-snug text-zinc-200 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <textarea
                              rows={4}
                              value={s.dialogueAudio}
                              onChange={(e) => updateShot(idx, { dialogueAudio: e.target.value })}
                              className="w-full resize-none rounded-lg bg-white/[0.04] p-2 text-[11px] leading-snug text-zinc-300 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top space-y-1.5">
                            <div className="flex items-center gap-1 rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200">
                              <Users className="h-3 w-3 text-sky-400 shrink-0" />
                              <select
                                value={s.character}
                                onChange={(e) => updateShot(idx, { character: e.target.value })}
                                className="w-full truncate bg-transparent outline-none"
                              >
                                {characters.map((c) => (
                                  <option key={c.id} value={c.name} className="bg-[#1e1e1f]">
                                    {c.name}
                                  </option>
                                ))}
                                {!characters.some((c) => c.name === s.character) && (
                                  <option value={s.character} className="bg-[#1e1e1f]">
                                    {s.character}
                                  </option>
                                )}
                              </select>
                            </div>
                            <select
                              value={s.recommendedMode}
                              onChange={(e) => updateShot(idx, { recommendedMode: e.target.value as VideoGenMode })}
                              className="w-full rounded bg-sky-500/15 px-2 py-1 text-[11px] text-sky-300 outline-none"
                            >
                              <option value="ref2va" className="bg-[#1e1e1f]">Ref2VA 多图一致</option>
                              <option value="flf2v" className="bg-[#1e1e1f]">FLF2V 首尾帧续接</option>
                              <option value="i2v" className="bg-[#1e1e1f]">I2V 首帧驱动</option>
                              <option value="t2v" className="bg-[#1e1e1f]">T2V 文生视频</option>
                            </select>
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <select
                              value={s.duration}
                              onChange={(e) => updateShot(idx, { duration: Number(e.target.value) })}
                              className="w-full rounded bg-white/[0.06] px-1.5 py-1 text-[11.5px] text-zinc-100 outline-none"
                            >
                              {[5, 8, 10, 15].map((d) => (
                                <option key={d} value={d} className="bg-[#1e1e1f]">
                                  {d}s
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <button
                              type="button"
                              onClick={() => syncData(shots.filter((_, i) => i !== idx))}
                              className="rounded p-1 text-zinc-500 hover:bg-white/[0.07] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
