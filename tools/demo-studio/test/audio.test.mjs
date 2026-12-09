import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeScene } from '../../../tutorials/scripts/lib/tts.mjs';

test('provider speech receives the cancellation signal', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController(); controller.abort();
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.signal, controller.signal);
    options.signal.throwIfAborted();
  };
  try {
    await assert.rejects(() => synthesizeScene('A cancelled scene.', '/unused.mp3', { provider: 'openai', apiKey: 'test', signal: controller.signal }), { name: 'AbortError' });
    await assert.rejects(() => synthesizeScene('A cancelled scene.', '/unused.mp3', { provider: 'elevenlabs', apiKey: 'test', signal: controller.signal }), { name: 'AbortError' });
  } finally { globalThis.fetch = original; }
});

test('delivery instructions stay separate from narration and map to provider-native settings', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { deliveryConfig } = await import('../lib/delivery.mjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-voice-payload-'));
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
  try {
    const direction = deliveryConfig({ deliveryStyle: 'calm', deliverySpeed: .85, deliveryInstructions: 'Use a warm British-English accent.' }, 'provider', 'openai');
    await synthesizeScene('My request is ready.', path.join(directory, 'openai.mp3'), { provider: 'openai', apiKey: 'test', voice: 'cedar', ...direction });
    assert.equal(requests[0].body.input, 'My request is ready.');
    assert.match(requests[0].body.instructions, /calmly.*British-English/);
    assert.equal(requests[0].body.speed, .85);
    const settings = deliveryConfig({ deliveryStyle: 'conversational', deliverySpeed: 1.1 }, 'provider', 'elevenlabs');
    await synthesizeScene('My request is ready.', path.join(directory, 'eleven.mp3'), { provider: 'elevenlabs', apiKey: 'test', voice: 'voice/id', ...settings });
    assert.equal(requests[1].body.text, 'My request is ready.');
    assert.deepEqual(requests[1].body.voice_settings, { stability: .4, similarity_boost: .75, speed: 1.1 });
    assert.equal(requests[1].body.instructions, undefined);
    assert.match(requests[1].url, /voice%2Fid$/);
    assert.throws(() => deliveryConfig({ deliveryInstructions: 'Whisper' }, 'provider', 'elevenlabs'), /require OpenAI/);
    assert.throws(() => deliveryConfig({ deliveryInstructions: 'Whisper' }, 'local', ''), /require OpenAI/);
    assert.equal(deliveryConfig({ deliverySpeed: .85 }, 'local', '').localRate, 128);
  } finally { globalThis.fetch = original; await fs.rm(directory, { recursive: true, force: true }); }
});

test('voice previews reuse identical audio and invalidate the cache when delivery changes', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createPreviewer, validatePreview } = await import('../lib/preview.mjs');
  const { writeSilentWav } = await import('../../../tutorials/scripts/lib/silent-wav.mjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-voice-cache-'));
  let calls = 0;
  const preview = createPreviewer(directory, { synthesise: async (_scene, _character, _mode, dir) => {
    calls++; const file = path.join(dir, 'source.wav'); await writeSilentWav(file, .5); return { file, duration: .5 };
  } });
  const request = { mode: 'local', character: { voice: 'Samantha', providerVoice: 'coral' }, text: 'Hello, welcome to the studio.' };
  try {
    const first = await preview(request, new AbortController().signal);
    const second = await preview(request, new AbortController().signal);
    assert.equal(calls, 1); assert.equal(first.cached, false); assert.equal(second.cached, true); assert.equal(first.id, second.id);
    const changed = await preview({ ...request, character: { ...request.character, deliverySpeed: .85 } }, new AbortController().signal);
    assert.equal(calls, 2); assert.notEqual(changed.id, first.id);
    const next = { ...request, text: 'A different sentence.' };
    await Promise.all([preview(next, new AbortController().signal), preview(next, new AbortController().signal)]);
    assert.equal(calls, 3, 'Concurrent identical previews share synthesis');
    assert.throws(() => validatePreview({ ...request, text: 'x'.repeat(401) }), /1–400/);
    assert.throws(() => validatePreview({ ...request, character: { ...request.character, deliverySpeed: 4 } }), /pace/);
    assert.throws(() => validatePreview({ ...request, mode: 'silent' }), /local or provider/);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
