import fs from 'node:fs';
import path from 'node:path';
import { randomUUID as uuidv4 } from 'node:crypto';

export class AssetStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.mediaDir = path.join(dataDir, 'media');
    this.exportsDir = path.join(dataDir, 'exports');
    this.dbPath = path.join(dataDir, 'db.json');

    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });

    this.db = this.load();
    if (!Array.isArray(this.db.skills)) this.db.skills = [];
    if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
    this.seedExistingMiniMaxSamples();
  }

  load() {
    if (fs.existsSync(this.dbPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      } catch {
        // reset on corruption
      }
    }
    return {
      assets: [],
      // 默认不内置演示角色（旧版会预置「林夏 · 赛博信使 / 陈默 · 档案修复师」，
      // 导致所有新剧本的分镜都被自动绑到这两个角色）。角色库由用户按项目自行添加。
      characters: [],
      project: null,
    };
  }

  save() {
    fs.writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
  }

  seedExistingMiniMaxSamples() {
    const sampleDirs = [process.env.SAMPLE_VIDEO_DIR].filter(Boolean);
    let changed = false;
    for (const dir of sampleDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const fname of fs.readdirSync(dir)) {
        if (!/\.mp4$/i.test(fname)) continue;
        const src = path.join(dir, fname);
        const targetName = `sample_${fname}`;
        const dest = path.join(this.mediaDir, targetName);
        if (!fs.existsSync(dest)) {
          try {
            fs.copyFileSync(src, dest);
          } catch {
            continue;
          }
        }
        const url = `/media/${targetName}`;
        if ((this.db.deletedSampleUrls || []).includes(url)) continue;
        if (!this.db.assets.some((a) => a.url === url)) {
          this.db.assets.unshift({
            id: `asset-${uuidv4().slice(0, 8)}`,
            name: `MiniMax H3 实机样例 · ${fname.replace(/\.mp4$/i, '')}`,
            type: 'video',
            url,
            source: 'comfy-local',
            duration: 2.33,
            resolution: fname.includes('HD') ? '960×544' : '672×384',
            hasAudio: true,
            createdAt: new Date().toISOString(),
          });
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  resolveMediaPath(urlOrPath) {
    if (typeof urlOrPath !== 'string') return null;
    const match = /^\/(media|exports)\/([^/\\]+)$/.exec(urlOrPath);
    if (!match || match[2] === '.' || match[2] === '..' || match[2].includes('\0')) return null;
    const root = match[1] === 'media' ? this.mediaDir : this.exportsDir;
    const candidate = path.join(root, match[2]);
    // Reject symlinks that resolve outside the managed directory.
    try {
      const realRoot = fs.realpathSync(root);
      const realFile = fs.realpathSync(candidate);
      const relative = path.relative(realRoot, realFile);
      if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) return null;
      if (!fs.statSync(realFile).isFile()) return null;
      return candidate;
    } catch {
      return null;
    }
  }

  addAsset(asset) {
    const entry = {
      id: asset.id || `asset-${uuidv4().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
      projectName: asset.projectName || this.db.project?.projectName || '未命名项目',
      ...asset,
    };
    this.db.assets.unshift(entry);
    this.save();
    return entry;
  }

  listAssets(type) {
    if (!type || type === 'all') return this.db.assets;
    if (type === 'saved') return this.db.assets.filter((a) => Boolean(a.saved));
    if (type === 'uploaded') return this.db.assets.filter((a) => a.source === 'upload');
    if (type === 'history') return this.db.assets.filter((a) => a.source !== 'upload');
    return this.db.assets.filter((a) => a.type === type);
  }

  toggleAssetSaved(id, saved) {
    const item = this.db.assets.find((a) => a.id === id);
    if (!item) return null;
    item.saved = saved !== undefined ? Boolean(saved) : !item.saved;
    this.save();
    return item;
  }

  deleteAsset(id) {
    const idx = this.db.assets.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    const [removed] = this.db.assets.splice(idx, 1);
    if (removed.url && removed.url.startsWith('/media/sample_')) {
      if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
      if (!this.db.deletedSampleUrls.includes(removed.url)) {
        this.db.deletedSampleUrls.push(removed.url);
      }
    }
    this.save();
    // Clean up backing file if no other asset references it
    if (removed.url && !this.db.assets.some((a) => a.url === removed.url)) {
      const fullPath = this.resolveMediaPath(removed.url);
      if (fullPath && fs.existsSync(fullPath)) {
        try {
          fs.unlinkSync(fullPath);
        } catch {
          // non-fatal
        }
      }
    }
    return removed;
  }

  listSkills() {
    return this.db.skills || [];
  }

  upsertSkill(skill) {
    if (!Array.isArray(this.db.skills)) this.db.skills = [];
    const id = skill.id || `skill-${uuidv4().slice(0, 8)}`;
    const entry = {
      id,
      name: skill.name || '未命名工作流 Skill',
      description: skill.description || '',
      nodes: Array.isArray(skill.nodes) ? skill.nodes : [],
      edges: Array.isArray(skill.edges) ? skill.edges : [],
      createdAt: skill.createdAt || new Date().toISOString(),
    };
    const idx = this.db.skills.findIndex((s) => s.id === id);
    if (idx >= 0) this.db.skills[idx] = entry;
    else this.db.skills.unshift(entry);
    this.save();
    return entry;
  }

  deleteSkill(id) {
    this.db.skills = (this.db.skills || []).filter((s) => s.id !== id);
    this.save();
  }

  listCharacters() {
    return this.db.characters;
  }

  upsertCharacter(char) {
    const id = char.id || `char-${uuidv4().slice(0, 8)}`;
    const entry = { ...char, id };
    const idx = this.db.characters.findIndex((c) => c.id === id);
    if (idx >= 0) this.db.characters[idx] = entry;
    else this.db.characters.unshift(entry);
    this.save();
    return entry;
  }

  deleteCharacter(id) {
    this.db.characters = this.db.characters.filter((c) => c.id !== id);
    this.save();
  }

  getProject() {
    return this.db.project;
  }

  /**
   * 保存项目。
   * 传入 baseRevision 时做乐观锁校验：与当前版本不一致则抛 conflict，
   * 避免"另一个标签页拿着旧状态把新数据覆盖掉"（本项目已发生两次）。
   */
  saveProject(project, opts = {}) {
    const current = this.db.project || null;
    const currentRev = Number(this.db.projectRevision || 0);
    const baseRev = opts.baseRevision;
    if (baseRev !== undefined && baseRev !== null && Number(baseRev) !== currentRev) {
      const err = new Error('项目已被其他窗口更新');
      err.code = 'PROJECT_CONFLICT';
      err.current = current;
      err.revision = currentRev;
      throw err;
    }
    const nextRev = currentRev + 1;
    this.db.project = { ...project, updatedAt: new Date().toISOString() };
    this.db.projectRevision = nextRev;
    this.save();
    return this.db.project;
  }

  getProjectRevision() {
    return Number(this.db.projectRevision || 0);
  }

  getMcpConfig() {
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

  getLlmConfig() {
    return (
      this.db.llmConfig || {
        enabled: false,
        protocol: 'openai',
        providerName: 'DeepSeek / OpenAI 兼容 API',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
        temperature: 0.7,
        activeAgentSkillIds: [],
      }
    );
  }

  saveLlmConfig(patch) {
    const cur = this.getLlmConfig();
    this.db.llmConfig = {
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.db.llmConfig;
  }
}
