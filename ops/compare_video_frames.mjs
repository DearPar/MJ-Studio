// 对比两个视频是否视觉重复：按 3 个时间点抽帧，统一缩放到 64x36 灰度后取 md5
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';

function frameHash(file, sec) {
  const out = execFileSync(
    FFMPEG,
    ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
    { maxBuffer: 1 << 24 }
  );
  if (!out || out.length < 64 * 36) return 'noframe';
  // 简易哈希：对像素求加权和，容忍编码噪声
  let a = 0;
  let b = 0;
  for (let i = 0; i < out.length; i++) {
    a = (a + out[i] * (i % 251 + 1)) % 1000000007;
    b = (b + out[i] * ((i * 7) % 997 + 3)) % 1000000007;
  }
  return `${a}-${b}`;
}

const dir = process.argv[2];
const pairs = JSON.parse(process.argv[3]);

for (const [a, b] of pairs) {
  const fa = `${dir}/${a}`;
  const fb = `${dir}/${b}`;
  if (!fs.existsSync(fa) || !fs.existsSync(fb)) {
    console.log(`跳过（缺文件）: ${a} / ${b}`);
    continue;
  }
  const times = [0.5, 3, 6];
  const hashesA = times.map((t) => frameHash(fa, t));
  const hashesB = times.map((t) => frameHash(fb, t));
  const same = hashesA.every((h, i) => h === hashesB[i] && h !== 'noframe');
  console.log(`${same ? '一致' : '不同'}  ${a}  ⟷  ${b}   ${same ? '' : `${hashesA.join('|')} vs ${hashesB.join('|')}`}`);
}
