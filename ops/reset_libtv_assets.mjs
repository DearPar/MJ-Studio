// 清空「LibTV 迁移素材」这批资产（含 media 文件）与导入清单，便于修好文件名后重导
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.STUDIO_API || 'http://127.0.0.1:3090';
const MANIFEST = path.resolve('../ops/libtv_import_manifest.json');
const PROJECT_NAME = 'LibTV 迁移素材';

const lib = await fetch(`${API}/api/assets`).then((r) => r.json());
const assets = lib.assets || [];
const mine = assets.filter((a) => a.projectName === PROJECT_NAME);
console.log(`待删除 ${mine.length} 条（库内共 ${assets.length} 条）`);

let ok = 0;
for (const a of mine) {
  const res = await fetch(`${API}/api/assets/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
  if (res.ok) {
    ok++;
  } else {
    console.log('删除失败', a.id, a.name, res.status);
  }
}

const left = (await fetch(`${API}/api/assets`).then((r) => r.json())).assets || [];
console.log(`已删除 ${ok} 条，删除后库内 ${left.length} 条`);

if (fs.existsSync(MANIFEST)) {
  fs.rmSync(MANIFEST);
  console.log('已清除导入清单，可重新导入');
}
