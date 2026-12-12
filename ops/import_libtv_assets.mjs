// 把 LibTV 本地缓存里「用户自己生成的素材」导入 Qiyu Studio 资产库
// 来源：%LOCALAPPDATA%/LibTV Data/cache/LibTVCache/accounts/<uid>/projects/<pid>/{replicas,resources,artifacts}
// 特性：按内容 sha1 去重、幂等（manifest 记录已导入项）、只读源文件（通过 /api/upload 复制进 media/）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

const API = process.env.STUDIO_API || 'http://127.0.0.1:3090';
const CACHE_ROOT =
  process.env.LIBTV_CACHE || path.join(os.homedir(), 'AppData', 'Local', 'LibTV Data', 'cache');
const MANIFEST = path.resolve('../ops/libtv_import_manifest.json');
const PROJECT_NAME = 'LibTV 迁移素材';
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|bmp|mp4|mov|webm|mkv|wav|mp3|flac|ogg|m4a)$/i;

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.isFile() && MEDIA_EXT.test(ent.name)) out.push(p);
  }
  return out;
}

const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch {
    return { imported: {} };
  }
}
function saveManifest(m) {
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(m, null, 2)}\n`, 'utf8');
}

async function uploadOne(filePath) {
  const name = path.basename(filePath);
  const ext = path.extname(name).toLowerCase();
  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('file', new Blob([buf], { type: MIME[ext] || 'application/octet-stream' }), name);
  form.append('projectName', PROJECT_NAME);

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`${API}/api/upload`, { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
      return await res.json();
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
}

const all = walk(CACHE_ROOT);
console.log(`扫描到 ${all.length} 个媒体文件（${CACHE_ROOT}）`);

const manifest = loadManifest();
const seen = new Set();
const plan = [];
let dupInSource = 0;
let alreadyDone = 0;

for (const filePath of all) {
  const hash = sha1(filePath);
  if (manifest.imported[hash]) {
    alreadyDone++;
    continue;
  }
  if (seen.has(hash)) {
    dupInSource++;
    continue;
  }
  seen.add(hash);
  plan.push({ filePath, hash });
}

console.log(`待导入 ${plan.length} 个；已导入过 ${alreadyDone} 个；源内重复 ${dupInSource} 个`);

if (process.env.DRY) {
  for (const { filePath } of plan) console.log('  ·', path.basename(filePath));
  process.exit(0);
}

let ok = 0;
let failed = 0;
const failures = [];
const nameSeen = new Map();

for (let i = 0; i < plan.length; i++) {
  const { filePath, hash } = plan[i];
  const name = path.basename(filePath);
  const mb = (fs.statSync(filePath).size / 1048576).toFixed(2);
  const tag = `[${i + 1}/${plan.length}]`;

  if (nameSeen.has(name)) {
    console.log(`${tag} ⚠ 同名不同内容：${name}（另存为独立素材）`);
  }
  nameSeen.set(name, true);

  try {
    const { asset, meta } = await uploadOne(filePath);
    manifest.imported[hash] = { assetId: asset.id, name, url: asset.url, at: asset.createdAt, source: filePath };
    saveManifest(manifest);
    ok++;
    const info = meta?.width ? `${meta.width}×${meta.height} ${meta.duration ? `${meta.duration.toFixed(1)}s` : ''}` : asset.type;
    console.log(`${tag} ✓ ${name} (${mb}MB) → ${asset.id} [${info}]`);
  } catch (err) {
    failed++;
    failures.push({ file: filePath, err: err.message });
    console.log(`${tag} ✗ ${name}：${err.message}`);
  }
}

console.log(`\n完成：成功 ${ok}，失败 ${failed}，跳过 ${alreadyDone + dupInSource}`);
if (failures.length) {
  console.log('失败清单：');
  for (const f of failures) console.log(`  - ${f.file}\n    ${f.err}`);
}
const lib = await fetch(`${API}/api/assets`).then((r) => r.json());
const assets = lib.assets || lib || [];
const mine = assets.filter((a) => a.projectName === PROJECT_NAME);
console.log(`资产库当前共 ${assets.length} 条，其中「${PROJECT_NAME}」${mine.length} 条`);
process.exit(failed ? 1 : 0);
