import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { providerConfig, saveProvider, elevenVoices } from '../lib/provider-settings.mjs';
import { createStudio } from '../server.mjs';

test('saved credentials survive restart, are private and never appear in public responses or jobs', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-provider-'));
  let received;
  let studio = await createStudio({ port: 0, dataDir });
  try {
    let bootstrap = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    const input = { provider: 'elevenlabs', apiKey: 'test-secret-do-not-return' };
    assert.equal((await fetch(`${studio.origin}/api/provider-settings`, { method: 'PUT', body: JSON.stringify(input) })).status, 403);
    const response = await fetch(`${studio.origin}/api/provider-settings`, { method: 'PUT', headers: { 'X-Studio-Token': bootstrap.token }, body: JSON.stringify(input) }).then(r => r.json());
    assert.equal(response.audio.provider, true);
    assert.ok(!JSON.stringify(response).includes(input.apiKey));
    assert.equal((await fs.stat(path.join(dataDir, 'private/provider.json'))).mode & 0o777, 0o600);
    assert.equal((await fs.stat(path.join(dataDir, 'private'))).mode & 0o777, 0o700);
    await studio.close();
    studio = await createStudio({ port: 0, dataDir, runner: async (job, project, config) => { received = config.providerConfig; job.status = 'complete'; } });
    bootstrap = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    assert.equal(bootstrap.providerSettings.hasApiKey, true);
    assert.ok(!JSON.stringify(bootstrap).includes(input.apiKey));
    const result = await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers: { 'X-Studio-Token': bootstrap.token }, body: JSON.stringify({ project: bootstrap.project, mode: 'rehearsal', audioMode: 'provider' }) }).then(r => r.json());
    assert.equal(received.apiKey, input.apiKey);
    assert.ok(!JSON.stringify(result).includes(input.apiKey));
    await saveProvider(dataDir, { ...input, apiKey: '' });
    assert.equal((await providerConfig(dataDir)).apiKey, input.apiKey);
    await saveProvider(dataDir, { ...input, apiKey: '', removeKey: true });
    assert.equal((await providerConfig(dataDir)).apiKey, '');
  } finally { await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('ElevenLabs voice loading follows pagination and hides provider error bodies', async () => {
  let calls = 0;
  const config = { provider: 'elevenlabs', apiKey: 'private-test-key' };
  const voices = await elevenVoices(config, async (url, options) => {
    assert.equal(options.headers['xi-api-key'], config.apiKey);
    calls++;
    if (calls === 2) assert.equal(url.searchParams.get('next_page_token'), 'second');
    return { ok: true, json: async () => ({ voices: [{ voice_id: `voice-${calls}`, name: `Voice ${calls}`, labels: { accent: 'british' } }], has_more: calls === 1, next_page_token: 'second' }) };
  });
  assert.equal(voices.length, 2);
  await assert.rejects(elevenVoices(config, async () => ({ ok: false, status: 401, text: async () => config.apiKey })), /HTTP 401/);
});

test('voice auditions use saved credentials and voice settings without exposing credentials in the result', async () => {
  const { createPreviewer } = await import('../lib/preview.mjs');
  const { writeSilentWav } = await import('../../../tutorials/scripts/lib/silent-wav.mjs');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-provider-preview-'));
  try {
    await saveProvider(dataDir, { provider: 'elevenlabs', apiKey: 'private-preview-key' });
    let calls = 0;
    const preview = createPreviewer(dataDir, { synthesise: async (_scene, character, mode, dir, signal, config) => {
      calls++;
      assert.equal(config.apiKey, 'private-preview-key');
      assert.equal(config.provider, 'elevenlabs');
      assert.equal(character.providerVoice, 'selected-account-voice');
      assert.equal(mode, 'provider');
      const file = path.join(dir, 'source.wav');
      await writeSilentWav(file, .5);
      return { file, duration: .5 };
    } });
    const request = { mode: 'provider', character: { voice: 'Samantha', providerVoice: 'selected-account-voice' }, text: 'Welcome to the demo.' };
    const result = await preview(request, new AbortController().signal);
    assert.ok(!JSON.stringify(result).includes('private-preview-key'));
    await preview(request, new AbortController().signal);
    assert.equal(calls, 1);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});
