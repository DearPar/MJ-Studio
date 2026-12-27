import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AssetStore } from '../src/assetStore.js';
import { resolveChainOutput } from '../src/queueDependencies.js';

test('asset deletion cannot remove files outside managed directories', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AssetStore(path.join(dir, 'data'));
  const outside = path.join(dir, 'outside.txt');
  fs.writeFileSync(outside, 'keep');
  const asset = store.addAsset({ url: outside });
  store.deleteAsset(asset.id);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  assert.equal(store.resolveMediaPath('/media/../outside.txt'), null);
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(store.mediaDir, 'link.txt'));
    assert.equal(store.resolveMediaPath('/media/link.txt'), null);
  }
  fs.writeFileSync(path.join(store.mediaDir, 'ok.png'), 'image');
  const local = store.addAsset({ url: '/media/ok.png' });
  store.deleteAsset(local.id);
  assert.equal(fs.existsSync(path.join(store.mediaDir, 'ok.png')), false);
});

test('saved assets survive insertion of more than 200 assets', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AssetStore(dir);
  const saved = store.addAsset({ url: '/media/saved.png', saved: true });
  for (let i = 0; i < 205; i++) store.addAsset({ url: '/media/' + i + '.png' });
  assert.equal(store.listAssets('saved')[0].id, saved.id);
  assert.equal(new AssetStore(dir).listAssets('saved')[0].id, saved.id);
});

test('project revision rejects stale writes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AssetStore(dir);
  store.saveProject({ projectName: 'first' }, { baseRevision: 0 });
  assert.throws(() => store.saveProject({ projectName: 'stale' }, { baseRevision: 0 }), { code: 'PROJECT_CONFLICT' });
  assert.equal(store.getProject().projectName, 'first');
});

test('chain dependencies cannot reuse a previous run or failed output', () => {
  const jobs = [
    { chainId: 'old', nodeId: 'a', status: 'completed', result: { url: '/media/old.png' } },
    { chainId: 'new', nodeId: 'a', status: 'failed' },
  ];
  assert.throws(() => resolveChainOutput(jobs, 'new', 'a'));
  jobs[1] = { ...jobs[1], status: 'completed', kind: 'image', result: { url: '/media/new.png' } };
  assert.equal(resolveChainOutput(jobs, 'new', 'a').url, '/media/new.png');
});
