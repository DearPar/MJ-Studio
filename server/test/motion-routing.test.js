import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoApiPrompt } from '../src/workflowBuilder.js';

test('explicit H3 frame mode keeps both frames even with reference preset and extra images', () => {
  const { prompt } = buildVideoApiPrompt({
    mode: 'flf2v', modelPreset: 'h3-ref2va-turbo4',
    firstFrameComfyName: 'first.png', lastFrameComfyName: 'last.png',
    refImageComfyNames: ['a.png', 'b.png'],
  });
  assert.equal(prompt['10'].class_type, 'MiniMaxH3ImageToVideo');
  assert.ok(prompt['10'].inputs.first_frame);
  assert.ok(prompt['10'].inputs.last_frame);
});

test('H3 reference mode binds references to the reference conditioning node', () => {
  const { prompt } = buildVideoApiPrompt({
    mode: 'ref2va', modelPreset: 'h3-cinema-pro', refImageComfyNames: ['a.png', 'b.png'],
  });
  assert.equal(prompt['10'].class_type, 'MiniMaxH3ReferenceToVideo');
  assert.ok(prompt['10'].inputs['ref_images.ref_image_1']);
});

test('Wan receives the requested video shift', () => {
  const { prompt } = buildVideoApiPrompt({ modelPreset: 'wan22-5b', shiftVideo: 6 });
  assert.equal(prompt['4'].inputs.shift, 6);
});

test('incomplete frame modes fail clearly', () => {
  assert.throws(() => buildVideoApiPrompt({ mode: 'i2v' }), /首帧/);
  assert.throws(() => buildVideoApiPrompt({ mode: 'flf2v', firstFrameComfyName: 'first.png' }), /尾帧/);
});
