# -*- coding: utf-8 -*-
"""②MCP 预留配置 + ③数据/缓存目录可改（幂等）"""
import io

p = 'server/src/index.js'
s = io.open(p, encoding='utf-8').read()

# --- ③ 数据目录支持 .env 覆盖 ---
old_data = "const DATA_DIR = path.join(PROJECT_ROOT, 'server', 'data');"
new_data = "const DATA_DIR = process.env.STUDIO_DATA_DIR?.trim() || path.join(PROJECT_ROOT, 'server', 'data');"
if 'STUDIO_DATA_DIR?.trim()' not in s:
    if old_data not in s:
        raise SystemExit('未找到 DATA_DIR 定义')
    s = s.replace(old_data, new_data, 1)

# --- 新增接口：系统路径 + MCP 预留配置 ---
anchor = "// ---- 系统信息 / 缓存审计（设置页「缓存」「关于」分区使用） ----"
block = '''// ---- 数据/缓存目录查询与切换（写 .env，重启生效） ----
const ENV_PATH = path.join(PROJECT_ROOT, '.env');

function readEnvValue(key) {
  try {
    const raw = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\\uFEFF/, '');
    for (const line of raw.split(/\\r?\\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq <= 0) continue;
      if (t.slice(0, eq).trim() === key) {
        return t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    /* 无 .env 属正常 */
  }
  return '';
}

function writeEnvValue(key, value) {
  let lines = [];
  try {
    lines = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\\uFEFF/, '').split(/\\r?\\n/);
  } catch {
    lines = [];
  }
  const out = [];
  let hit = false;
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('#') && t.includes('=')) {
      const eq = t.indexOf('=');
      if (t.slice(0, eq).trim() === key) {
        out.push(`${key}=${value}`);
        hit = true;
        continue;
      }
    }
    out.push(line);
  }
  if (!hit) out.push(`${key}=${value}`);
  fs.mkdirSync(path.dirname(ENV_PATH), { recursive: true });
  fs.writeFileSync(ENV_PATH, out.join('\\n').replace(/\\n{3,}/g, '\\n\\n'), 'utf8');
}

app.get('/api/system/paths', (_req, res) => {
  res.json({
    dataDir: DATA_DIR,
    mediaDir: assetStore.mediaDir,
    exportsDir: assetStore.exportsDir,
    envDataDir: readEnvValue('STUDIO_DATA_DIR'),
    defaultDataDir: path.join(PROJECT_ROOT, 'server', 'data'),
    platform: process.platform,
  });
});

app.post('/api/system/paths', (req, res) => {
  const raw = String(req.body?.dataDir || '').trim();
  if (!raw) return res.status(400).json({ error: '请填写目录路径' });
  const target = path.resolve(raw);
  if (target.length < 4) return res.status(400).json({ error: '路径太短，已拒绝' });
  try {
    fs.mkdirSync(target, { recursive: true });
    // 可写性检查（建一个临时文件再删）
    const probe = path.join(target, `.write-test-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
  } catch (err) {
    return res.status(400).json({ error: `目录不可写：${err.message}` });
  }
  try {
    writeEnvValue('STUDIO_DATA_DIR', target.replace(/\\\\/g, '/'));
  } catch (err) {
    return res.status(500).json({ error: `写入 .env 失败：${err.message}` });
  }
  res.json({ ok: true, saved: target, current: DATA_DIR, requiresRestart: target !== DATA_DIR });
});

// ---- MCP 预留配置（仅保存，不建立连接；后续自行接入） ----
app.get('/api/mcp/config', (_req, res) => {
  res.json({ config: assetStore.getMcpConfig() });
});

app.post('/api/mcp/config', (req, res) => {
  res.json({ config: assetStore.saveMcpConfig(req.body || {}) });
});

'''
if '/api/system/paths' not in s:
    if anchor not in s:
        raise SystemExit('未找到系统接口锚点')
    s = s.replace(anchor, block + anchor, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('index.js 已加路径切换与 MCP 接口')

# --- assetStore：MCP 配置存取 ---
p2 = 'server/src/assetStore.js'
s2 = io.open(p2, encoding='utf-8').read()
if 'getMcpConfig' not in s2:
    anchor2 = "  getLlmConfig() {"
    block2 = """  getMcpConfig() {
    return this.db.mcp || { enabled: false, transport: 'http', host: '127.0.0.1', port: 7300, note: '' };
  }

  saveMcpConfig(patch = {}) {
    const cur = this.getMcpConfig();
    const next = {
      ...cur,
      ...patch,
      port: Number(patch.port ?? cur.port) || cur.port,
      enabled: Boolean(patch.enabled ?? cur.enabled),
    };
    this.db.mcp = next;
    this.save();
    return next;
  }

"""
    if anchor2 not in s2:
        raise SystemExit('未找到 getLlmConfig')
    s2 = s2.replace(anchor2, block2 + anchor2, 1)
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
print('assetStore 已加 MCP 存取')
