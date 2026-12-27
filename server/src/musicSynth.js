/**
 * 本地程序化配乐（BGM）合成器 —— 零模型下载、离线可用
 *
 * 对齐 MiniMax post.md 的 BGM 规则：
 *   - 一整集只生成一条完整 BGM，按「intro → build-up → climax → outro」情绪结构推进
 *   - 结尾淡出，可与视频原生音轨按固定增益混音（默认比对白低 10dB）
 * 用 32kHz 立体声 PCM 直接合成，不依赖任何外部模型或 ffmpeg 滤镜。
 */
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { probeMedia, computeWaveformPeaks } from './ffmpegService.js';

const SR = 32000;
const TAU = Math.PI * 2;

const MOODS = {
  tense: {
    label: '紧张悬疑',
    bpm: 98,
    rootMidi: 45, // A2
    quality: ['m', 'M', 'M', 'M'],
    roots: [0, 8, 3, 10], // Am F C G
    scale: [0, 2, 3, 5, 7, 8, 10],
    drums: 'pulse',
    padLevel: 0.34,
    bassLevel: 0.34,
    arpLevel: 0.16,
    bellLevel: 0.1,
  },
  epic: {
    label: '史诗热血',
    bpm: 106,
    rootMidi: 45,
    quality: ['m', 'M', 'M', 'M'],
    roots: [0, 8, 3, 10],
    scale: [0, 2, 3, 5, 7, 8, 10],
    drums: 'epic',
    padLevel: 0.36,
    bassLevel: 0.4,
    arpLevel: 0.2,
    bellLevel: 0.14,
  },
  sad: {
    label: '悲伤抒情',
    bpm: 68,
    rootMidi: 50, // D3
    quality: ['m', 'M', 'M', 'M'],
    roots: [0, 8, 3, 10], // Dm Bb F C
    scale: [0, 2, 3, 5, 7, 8, 10],
    drums: 'none',
    padLevel: 0.36,
    bassLevel: 0.22,
    arpLevel: 0.12,
    bellLevel: 0.2,
  },
  warm: {
    label: '温暖治愈',
    bpm: 84,
    rootMidi: 48, // C3
    quality: ['M', 'M', 'm', 'M'],
    roots: [0, 7, 9, 5], // C G Am F
    scale: [0, 2, 4, 5, 7, 9, 11],
    drums: 'soft',
    padLevel: 0.36,
    bassLevel: 0.26,
    arpLevel: 0.18,
    bellLevel: 0.16,
  },
  ethereal: {
    label: '空灵国风',
    bpm: 74,
    rootMidi: 52, // E3
    quality: ['m', 'M', 'M', 'M'],
    roots: [0, 8, 3, 10],
    scale: [0, 2, 4, 7, 9],
    drums: 'none',
    padLevel: 0.38,
    bassLevel: 0.18,
    arpLevel: 0.12,
    bellLevel: 0.26,
  },
  default: {
    label: '电影氛围',
    bpm: 80,
    rootMidi: 45,
    quality: ['m', 'M', 'M', 'M'],
    roots: [0, 8, 3, 10],
    scale: [0, 2, 3, 5, 7, 8, 10],
    drums: 'none',
    padLevel: 0.36,
    bassLevel: 0.28,
    arpLevel: 0.14,
    bellLevel: 0.14,
  },
};

export function pickMood(text = '') {
  const t = String(text || '');
  if (/史诗|宏大|热血|战斗|燃|大战|决战|复仇|英雄|开场|爆点|激昂|壮阔|action|epic/i.test(t)) return 'epic';
  if (/紧张|悬疑|危机|恐怖|暗黑|压迫|惊悚|追逐|阴谋|杀机|suspense|tense/i.test(t)) return 'tense';
  if (/悲伤|凄凉|孤独|离别|泪|失落|遗憾|哀|sad|melanch/i.test(t)) return 'sad';
  if (/空灵|仙侠|国风|古风|梦幻|冥想|飘渺|水墨|ethereal|zen/i.test(t)) return 'ethereal';
  if (/温暖|治愈|日常|轻松|甜|阳光|温馨|家庭|love|warm/i.test(t)) return 'warm';
  return 'default';
}

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 确定性 RNG（Noise 层可复现）
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 按小节生成和弦时间表：每 chord 占 4 拍（前奏/尾奏 8 拍），随段落强度变化 */
function buildChordTimeline(cfg, durationSec) {
  const beat = 60 / cfg.bpm;
  const timeline = [];
  let t = 0;
  let idx = 0;
  while (t < durationSec - 0.01) {
    const frac = t / durationSec;
    const beatsPerChord = frac < 0.08 || frac > 0.86 ? 8 : 4;
    const dur = Math.min(beatsPerChord * beat, durationSec - t);
    const ci = idx % 4;
    timeline.push({
      start: t,
      end: t + dur,
      root: cfg.rootMidi + cfg.roots[ci],
      quality: cfg.quality[ci],
      index: idx,
      frac,
    });
    t += dur;
    idx += 1;
  }
  return timeline;
}

function chordNotes(root, quality) {
  const third = quality === 'm' ? 3 : 4;
  return [root, root + third, root + 7, root + 12];
}

function intensityAt(frac) {
  if (frac < 0.08) return { level: 0.42, sec: 'intro' };
  if (frac < 0.58) return { level: 0.68, sec: 'build' };
  if (frac < 0.86) return { level: 1.0, sec: 'climax' };
  return { level: 0.55, sec: 'outro' };
}

/**
 * 生成一条 BGM，写入 outDir，返回 { filename, fullPath, mood, moodLabel, durationSec, meta }
 */
export async function synthesizeBgm({ durationSec = 60, mood = '', prompt = '', title = 'bgm', outDir, seed = 0 }) {
  const T = clamp(Number(durationSec) || 60, 6, 300);
  const moodKey = MOODS[mood] ? mood : pickMood(`${mood} ${prompt} ${title}`);
  const cfg = MOODS[moodKey];
  const n = Math.ceil(T * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rand = mulberry32(seed || (moodKey.length * 977 + Math.round(T * 13)));
  const beat = 60 / cfg.bpm;
  const timeline = buildChordTimeline(cfg, T);

  const addSample = (i, l, r) => {
    if (i < 0 || i >= n) return;
    L[i] += l;
    R[i] += r;
  };

  for (const chord of timeline) {
    const i0 = Math.max(0, Math.floor(chord.start * SR));
    const i1 = Math.min(n, Math.ceil(chord.end * SR));
    const segLen = Math.max(1, i1 - i0);
    const fracMid = (chord.start + chord.end) / 2 / T;
    const { level, sec } = intensityAt(fracMid);
    const chordDur = chord.end - chord.start;

    // ---------- 1. 弦乐/合成 PAD：和弦音 + 慢起慢落
    const notes = chordNotes(chord.root, chord.quality);
    const padEnv = Math.min(1.4, chordDur * 0.25);
    for (let k = 0; k < notes.length; k += 1) {
      const f = midiToFreq(notes[k]);
      const detuneL = 1 + (k % 2 === 0 ? 0.0016 : -0.0012);
      const detuneR = 1 + (k % 2 === 0 ? -0.0011 : 0.0015);
      const w = (k === 3 ? 0.55 : 0.8) * (cfg.padLevel * (0.55 + level * 0.45)) / notes.length;
      let phL = rand() * TAU;
      let phR = rand() * TAU;
      const incL = (TAU * f * detuneL) / SR;
      const incR = (TAU * f * detuneR) / SR;
      for (let i = i0; i < i1; i += 1) {
        const t = (i - i0) / SR;
        const attack = t < padEnv ? t / padEnv : 1;
        const release = t > chordDur - 0.6 ? Math.max(0, (chordDur - t) / 0.6) : 1;
        const tremolo = 0.86 + 0.14 * Math.sin(TAU * 0.17 * (i / SR) + k);
        const env = attack * release * tremolo * w;
        phL += incL;
        phR += incR;
        // 柔和的三角波近似（比纯正弦更"有质感"，又不像锯齿刺耳）
        const sL = Math.sin(phL) + 0.22 * Math.sin(phL * 2);
        const sR = Math.sin(phR) + 0.22 * Math.sin(phR * 2);
        L[i] += sL * env;
        R[i] += sR * env;
      }
    }

    // ---------- 2. SUB BASS：根音低八度
    {
      const f = midiToFreq(chord.root - 12);
      const w = cfg.bassLevel * (sec === 'intro' ? 0.45 : sec === 'outro' ? 0.6 : 0.95);
      let ph = 0;
      const inc = (TAU * f) / SR;
      for (let i = i0; i < i1; i += 1) {
        const t = (i - i0) / SR;
        const attack = Math.min(1, t / 0.18);
        const release = Math.min(1, Math.max(0, (chordDur - t) / 0.25));
        const pulse = 0.72 + 0.28 * Math.cos(TAU * (t % (beat * 2)) / (beat * 2));
        ph += inc;
        const s = Math.sin(ph) * attack * release * pulse * w;
        L[i] += s;
        R[i] += s;
      }
    }

    // ---------- 3. ARP / PLUCK：八分音符分解和弦（build 段稀疏，climax 段密集）
    if (sec !== 'intro') {
      const stepBeats = sec === 'climax' ? 0.5 : 1;
      const stepSec = beat * stepBeats;
      const steps = Math.floor(chordDur / stepSec);
      const pattern = sec === 'climax' ? [0, 2, 1, 3, 2, 1, 3, 2] : [0, 2, 1, 3];
      for (let s = 0; s < steps; s += 1) {
        const tStart = chord.start + s * stepSec;
        const iStart = Math.floor(tStart * SR);
        const freqs = chordNotes(chord.root + 12, chord.quality);
        const f = midiToFreq(freqs[pattern[s % pattern.length] % freqs.length]);
        const noteDur = Math.min(0.5, stepSec * 1.6);
        const len = Math.floor(noteDur * SR);
        const amp = cfg.arpLevel * (sec === 'climax' ? 1.0 : 0.62) * (0.85 + rand() * 0.3);
        const pan = s % 2 === 0 ? -0.35 : 0.35;
        let ph = 0;
        const inc = (TAU * f) / SR;
        for (let j = 0; j < len; j += 1) {
          const idx = iStart + j;
          if (idx >= n) break;
          const tt = j / SR;
          const decay = Math.exp(-tt * 9.5);
          ph += inc;
          const sVal = (Math.sin(ph) + 0.32 * Math.sin(ph * 2) * decay) * decay * amp;
          L[idx] += sVal * (1 - pan * 0.5);
          R[idx] += sVal * (1 + pan * 0.5);
        }
      }
    }

    // ---------- 4. BELL / 点缀音：高八度和弦音，稀疏出现，负责记忆点
    if (sec !== 'outro' || chord.index % 2 === 0) {
      const bellFreqs = [chord.root + 24, chord.root + 24 + (chord.quality === 'm' ? 3 : 4), chord.root + 31];
      const every = sec === 'climax' ? 2 : 4;
      if (chord.index % every === 0) {
        const f = midiToFreq(bellFreqs[chord.index % bellFreqs.length]);
        const iStart = i0 + Math.floor(rand() * Math.min(segLen * 0.3, SR));
        const len = Math.floor(Math.min(2.4, chordDur * 0.9) * SR);
        const amp = cfg.bellLevel * (0.7 + level * 0.5);
        let ph = 0;
        const inc = (TAU * f) / SR;
        for (let j = 0; j < len; j += 1) {
          const idx = iStart + j;
          if (idx >= n) break;
          const tt = j / SR;
          const decay = Math.exp(-tt * 2.6);
          ph += inc;
          const v = (Math.sin(ph) + 0.35 * Math.sin(ph * 2.01) + 0.18 * Math.sin(ph * 3.02)) * decay * amp * 0.5;
          L[idx] += v * 0.8;
          R[idx] += v * 1.0;
        }
      }
    }

    // ---------- 5. 打击：kick / noise hat / 低频脉冲
    if (cfg.drums === 'epic' || cfg.drums === 'pulse') {
      const kickBeats = cfg.drums === 'epic' ? (sec === 'climax' ? 2 : 1) : 1;
      for (let s = 0; s < Math.floor(chordDur / beat); s += 1) {
        if (cfg.drums === 'pulse' && sec === 'intro' && s % 2 === 1) continue;
        if (cfg.drums === 'epic' && sec === 'intro') continue;
        const iStart = i0 + Math.floor(s * beat * SR);
        const isKick = cfg.drums === 'epic' ? s % 2 === 0 : true;
        const dur = isKick ? 0.32 : 0.12;
        const len = Math.floor(dur * SR);
        const amp = (isKick ? 0.5 : 0.16) * (0.65 + level * 0.45) * (cfg.drums === 'pulse' ? 0.55 : 1);
        let ph = 0;
        let prevNoise = 0;
        for (let j = 0; j < len; j += 1) {
          const idx = iStart + j;
          if (idx >= n) break;
          const tt = j / SR;
          if (isKick) {
            const f0 = 120;
            const f1 = 44;
            const f = f0 + (f1 - f0) * (tt / dur);
            ph += (TAU * f) / SR;
            const v = Math.sin(ph) * Math.exp(-tt * 11) * amp;
            L[idx] += v;
            R[idx] += v;
          } else {
            const noise = rand() * 2 - 1;
            const hp = noise - prevNoise;
            prevNoise = noise;
            const v = hp * Math.exp(-tt * 38) * amp;
            L[idx] += v * 0.9;
            R[idx] += v * 1.05;
          }
        }
      }
    }
  }

  // ---------- 6. 简易混响（交叉反馈延迟）+ 收尾 stinger + 淡入淡出
  const delay = Math.floor(0.27 * SR);
  for (let i = delay; i < n; i += 1) {
    const l = L[i - delay];
    const r = R[i - delay];
    L[i] += 0.16 * (l * 0.8 + r * 0.35);
    R[i] += 0.16 * (r * 0.8 + l * 0.35);
  }
  // 结尾 stinger：最后一个和弦根音 + 五度的低频击打，配合 0.5s 黑场
  if (cfg.drums !== 'none') {
    const startI = Math.max(0, n - Math.floor(1.8 * SR));
    const f0 = midiToFreq(timeline[timeline.length - 1]?.root || cfg.rootMidi);
    for (let j = 0; j < n - startI; j += 1) {
      const tt = j / SR;
      const env = Math.min(1, tt / 0.05) * Math.exp(-tt * 2.2) * 0.35;
      const v = Math.sin(TAU * f0 * tt) * env + Math.sin(TAU * f0 * 1.5 * tt) * env * 0.5;
      L[startI + j] += v;
      R[startI + j] += v;
    }
  }
  const fadeInN = Math.floor(0.8 * SR);
  const fadeOutN = Math.floor(Math.min(2.4, T * 0.18) * SR);
  for (let i = 0; i < fadeInN && i < n; i += 1) {
    const g = i / fadeInN;
    L[i] *= g;
    R[i] *= g;
  }
  for (let i = 0; i < fadeOutN; i += 1) {
    const idx = n - 1 - i;
    if (idx < 0) break;
    const g = i / fadeOutN;
    L[idx] *= g;
    R[idx] *= g;
  }

  // ---------- 7. 归一化 + 软限幅 + 写 WAV（PCM16 立体声 32kHz）
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    const a = Math.abs(L[i]);
    const b = Math.abs(R[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  const gain = peak > 0 ? 0.86 / peak : 1;
  const dataSize = n * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  let off = 44;
  for (let i = 0; i < n; i += 1) {
    const l = Math.tanh(L[i] * gain * 1.1) * 0.92;
    const r = Math.tanh(R[i] * gain * 1.1) * 0.92;
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(l * 32767))), off);
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r * 32767))), off + 2);
    off += 4;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const id = uuidv4().slice(0, 8);
  const safeTitle = String(title || 'bgm').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 20) || 'bgm';
  const filename = `bgm_${safeTitle}_${id}.wav`;
  const fullPath = path.join(outDir, filename);
  fs.writeFileSync(fullPath, buf);

  const [peaks, meta] = await Promise.all([computeWaveformPeaks(fullPath, 140), probeMedia(fullPath)]);
  return {
    filename,
    fullPath,
    mood: moodKey,
    moodLabel: cfg.label,
    bpm: cfg.bpm,
    sections: 'intro → build-up → climax → outro',
    durationSec: T,
    peaks,
    meta,
    provider: '本地程序化配乐合成 (32kHz WAV)',
  };
}
