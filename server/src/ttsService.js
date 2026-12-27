import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { computeWaveformPeaks, probeMedia } from './ffmpegService.js';
import { STUDIO_CONFIG } from './config.js';

const execFileAsync = promisify(execFile);

const PYTHON_EXE = STUDIO_CONFIG.pythonExe;
// 路径动态解析：一键安装 ffmpeg 后无需重启进程即可生效
const ffmpegBin = () => STUDIO_CONFIG.ffmpegPath;
const ffprobeBin = () => STUDIO_CONFIG.ffprobePath;

/**
 * 配音引擎可用性缓存：edge-tts 未安装/断网时会在运行时静默降级到 Windows SAPI
 * （机器狗式含糊语音，用户听感"呜呜啦啦"）。这里探测一次并缓存结果，
 * 让接口能把真实 provider 告诉前端，前端据此提示用户。
 */
let _ttsEngineCache = null; // { ok: boolean, provider: string, checkedAt: number }
const TTS_ENGINE_TTL_MS = 10 * 60 * 1000;

export async function detectTtsEngine() {
  if (_ttsEngineCache && Date.now() - _ttsEngineCache.checkedAt < TTS_ENGINE_TTL_MS) return _ttsEngineCache;
  let ok = false;
  try {
    await execFileAsync(PYTHON_EXE, ['-m', 'edge_tts', '--list-voices'], { timeout: 20000 });
    ok = true;
  } catch {
    ok = false;
  }
  _ttsEngineCache = {
    ok,
    provider: ok ? 'edge-tts' : 'sapi',
    checkedAt: Date.now(),
  };
  return _ttsEngineCache;
}

/**
 * 台词文本清洗：去掉 speaker 前缀（"林夏："）、括号舞台指示（（旁白）（哽咽））、
 * Markdown 符号（**加粗**、*斜体*、#标题）、英文括号内容等，
 * 避免 TTS 把这些标注本身念出来造成"呜呜啦啦"听感。
 */
function cleanDialogueText(text) {
  let s = String(text || '').trim();
  // 去掉 "林夏：" / "林夏:" 这类中文 speaker 前缀（只去最前面一层）
  s = s.replace(/^[^\s：:]{1,6}[：:]\s*/, '');
  // 去掉全角/半角括号包裹的舞台指示：（哽咽）(旁白)（画外音）
  s = s.replace(/[（(][^）)]{1,20}[）)]/g, '');
  // 去掉 Markdown 加粗/斜体/删除线标记
  s = s.replace(/[*_~]{1,3}/g, '');
  // 去掉 Markdown 标题前缀
  s = s.replace(/^#{1,6}\s*/gm, '');
  // 去掉行首行尾多余空白与空行
  s = s.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return s;
}

export const TTS_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温暖电影女声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 沉稳叙事男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', label: '云扬 · 纪录片播音男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 灵动少女声线 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', label: '云健 · 热血解说男声 (中文)', lang: 'zh-CN' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北 · 东北趣味口音 (中文)', lang: 'zh-CN' },
  { id: 'en-US-AriaNeural', label: 'Aria · Cinematic Female (EN)', lang: 'en-US' },
  { id: 'en-US-GuyNeural', label: 'Guy · Documentary Male (EN)', lang: 'en-US' },
];

export async function synthesizeVoiceover({
  text = '',
  voice = 'zh-CN-XiaoxiaoNeural',
  rate = '+0%',
  pitch = '+0Hz',
  fx = 'none', // none | cinema_warm | broadcast | hall_reverb
  outDir,
}) {
  const cleanText = cleanDialogueText(text);
  if (!cleanText) throw new Error('请输入要合成配音的文本内容');
  fs.mkdirSync(outDir, { recursive: true });

  const id = uuidv4().slice(0, 8);
  const rawMp3 = path.join(outDir, `_tts_raw_${id}.mp3`);
  const outName = `tts_${id}.wav`;
  const outPath = path.join(outDir, outName);

  const fxFilterMap = {
    none: null,
    cinema_warm: 'equalizer=f=120:width_type=o:width=1.2:g=3,equalizer=f=3200:width_type=o:width=1.2:g=2,acompressor=threshold=-18dB:ratio=3:attack=10:release=120',
    broadcast: 'highpass=f=80,equalizer=f=250:width_type=o:width=1:g=2.5,equalizer=f=4500:width_type=o:width=1.5:g=3,loudnorm=I=-16:TP=-1.5:LRA=11',
    hall_reverb: 'aecho=0.8:0.7:45|75:0.25|0.18,equalizer=f=200:width_type=o:width=1.5:g=2',
  };
  const af = fxFilterMap[fx] || null;

  let provider = 'edge-tts (零显存神经语音)';
  try {
    await execFileAsync(
      PYTHON_EXE,
      [
        '-m',
        'edge_tts',
        '--voice',
        voice,
        '--rate',
        rate,
        '--pitch',
        pitch,
        '--text',
        cleanText,
        '--write-media',
        rawMp3,
      ],
      { timeout: 40000 }
    );
    const ffArgs = ['-y', '-i', rawMp3];
    if (af) ffArgs.push('-af', af);
    ffArgs.push('-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath);
    await execFileAsync(ffmpegBin(), ffArgs, { timeout: 25000 });
    fs.rmSync(rawMp3, { force: true });
  } catch {
    // Offline fallback: Windows native System.Speech SAPI
    fs.rmSync(rawMp3, { force: true });
    const rawSapi = path.join(outDir, `_tts_sapi_${id}.wav`);
    const psScript = `
      Add-Type -AssemblyName System.Speech
      $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
      $s.SetOutputToWaveFile('${rawSapi.replace(/'/g, "''")}')
      $s.Speak('${cleanText.replace(/'/g, "''").replace(/\r?\n/g, ' ')}')
      $s.Dispose()
    `;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], { timeout: 30000 });
    const ffArgs = ['-y', '-i', rawSapi];
    if (af) ffArgs.push('-af', af);
    ffArgs.push('-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath);
    await execFileAsync(ffmpegBin(), ffArgs, { timeout: 25000 });
    fs.rmSync(rawSapi, { force: true });
    provider = 'Windows 本地离线语音 (SAPI · 清晰度降级，建议修复 edge-tts)';
  }

  const peaks = await computeWaveformPeaks(outPath, 140);
  const meta = await probeMedia(outPath);
  return { filename: outName, fullPath: outPath, peaks, meta, provider, voice };
}

/**
 * 按镜头时间轴排布的配音轨：每句台词对齐它所在镜头的起点，长句自动顺延，避免重叠；
 * 输出一条 32kHz 立体声母版 + 逐句时间轴（用于字幕），对应短剧后期「对白层」。
 */
export async function synthesizeTimedVoiceover({
  lines = [],
  totalDurationSec = 0,
  voice = 'zh-CN-YunxiNeural',
  voicesByCharacter = {},
  rate = '+0%',
  pitch = '+0Hz',
  fx = 'cinema_warm',
  outDir,
}) {
  const valid = (Array.isArray(lines) ? lines : [])
    .map((l) => ({
      ...l,
      text: String(l?.text || '').trim(),
      startSec: Math.max(0, Number(l?.startSec) || 0),
    }))
    .filter((l) => l.text);
  if (!valid.length) throw new Error('分镜里没有可配音的台词（请先在分镜里填写 dialogue）');

  fs.mkdirSync(outDir, { recursive: true });
  const batchId = uuidv4().slice(0, 8);
  const tmpDir = path.join(outDir, `_voice_${batchId}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const segs = [];
  const subtitles = [];
  let provider = 'edge-tts (按镜头对齐配音)';
  let lastEnd = 0;

  try {
    for (let i = 0; i < valid.length; i += 1) {
      const line = valid[i];
      const voiceId =
        line.voice ||
        (line.speaker && voicesByCharacter[line.speaker]) ||
        (line.character && voicesByCharacter[line.character]) ||
        voice;
      const one = await synthesizeVoiceover({
        text: line.text,
        voice: voiceId,
        rate: line.rate || rate,
        pitch: line.pitch || pitch,
        fx,
        outDir: tmpDir,
      });
      provider = one.provider;
      const dur = Number((one.meta.duration || 1.5).toFixed(2));
      // 对齐镜头起点；与上一句重叠时顺延，避免叠音
      const start = Number(Math.max(line.startSec, lastEnd > 0 ? lastEnd + 0.12 : 0).toFixed(2));
      const end = Number((start + dur).toFixed(2));
      segs.push({ path: one.fullPath, startSec: start, dur });
      subtitles.push({
        id: `sub-${batchId}-${i}`,
        startSec: start,
        endSec: end,
        text: line.text,
        shotNumber: line.shotNumber,
        speaker: line.speaker || line.character || '',
      });
      lastEnd = end;
    }

    const total = Number(Math.max(Number(totalDurationSec) || 0, lastEnd + 0.6).toFixed(2));
    const args = ['-y', '-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=32000:d=${total}`];
    segs.forEach((s) => args.push('-i', s.path));

    const chains = ['[0:a]aresample=32000[a0]'];
    const labels = ['[a0]'];
    segs.forEach((s, idx) => {
      const ms = Math.max(0, Math.round(s.startSec * 1000));
      chains.push(`[${idx + 1}:a]aresample=32000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${idx}]`);
      labels.push(`[v${idx}]`);
    });
    chains.push(`${labels.join('')}amix=inputs=${labels.length}:duration=first:normalize=0[aout]`);
    args.push('-filter_complex', chains.join(';'), '-map', '[aout]', '-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2');

    const outName = `tts_voice_${batchId}.wav`;
    const outPath = path.join(outDir, outName);
    args.push(outPath);
    await execFileAsync(ffmpegBin(), args, { timeout: 180000 });

    const peaks = await computeWaveformPeaks(outPath, 160);
    const meta = await probeMedia(outPath);
    return { filename: outName, fullPath: outPath, peaks, meta, subtitles, provider, totalDurationSec: total };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Batch-synthesizes multiple script lines into ONE synchronized 32kHz stereo master voiceover track
 * AND returns exact millisecond-accurate aligned SRT subtitle entries!
 */
export async function synthesizeBatchVoiceover({
  lines = [],
  voice = 'zh-CN-YunxiNeural',
  rate = '+0%',
  pitch = '+0Hz',
  fx = 'cinema_warm',
  gapSec = 0.35,
  outDir,
}) {
  const validLines = (lines || [])
    .map((l) => (typeof l === 'string' ? { text: l } : l))
    .filter((l) => l && String(l.text || '').trim().length > 0);
  if (!validLines.length) throw new Error('至少需要一条旁白/台词文本才能批量合成');

  fs.mkdirSync(outDir, { recursive: true });
  const batchId = uuidv4().slice(0, 8);
  const tmpDir = path.join(outDir, `_tts_batch_${batchId}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const segPaths = [];
  const subtitles = [];
  let cursor = 0;
  let provider = 'edge-tts (批量对齐语音)';

  try {
    // Generate reusable silence gap wav
    const gapPath = path.join(tmpDir, 'gap.wav');
    const safeGap = Math.max(0.05, Math.min(2.0, Number(gapSec) || 0.35));
    await execFileAsync(
      ffmpegBin(),
      ['-y', '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=32000', '-t', safeGap.toFixed(2), '-acodec', 'pcm_s16le', gapPath],
      { timeout: 15000 }
    );

    for (let i = 0; i < validLines.length; i++) {
      const item = validLines[i];
      const one = await synthesizeVoiceover({
        text: item.text,
        voice: item.voice || voice,
        rate: item.rate || rate,
        pitch: item.pitch || pitch,
        fx,
        outDir: tmpDir,
      });
      provider = one.provider;
      const dur = Number((one.meta.duration || 1.5).toFixed(2));
      subtitles.push({
        id: `sub-${batchId}-${i}`,
        startSec: Number(cursor.toFixed(2)),
        endSec: Number((cursor + dur).toFixed(2)),
        text: String(item.text).trim(),
      });
      segPaths.push(one.fullPath);
      cursor += dur;
      if (i < validLines.length - 1) {
        segPaths.push(gapPath);
        cursor += safeGap;
      }
    }

    const listPath = path.join(tmpDir, 'list.txt');
    fs.writeFileSync(
      listPath,
      segPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );
    const outName = `tts_batch_${batchId}.wav`;
    const outPath = path.join(outDir, outName);
    await execFileAsync(
      ffmpegBin(),
      ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-acodec', 'pcm_s16le', '-ar', '32000', '-ac', '2', outPath],
      { timeout: 60000 }
    );
    const peaks = await computeWaveformPeaks(outPath, 140);
    const meta = await probeMedia(outPath);
    return { filename: outName, fullPath: outPath, peaks, meta, subtitles, provider };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
