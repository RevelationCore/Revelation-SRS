import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readTtsConfig } from '../../../tutorials/scripts/lib/tts.mjs';

export async function providerConfig(dataDir) {
  try { return JSON.parse(await fs.readFile(path.join(dataDir, 'private/provider.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const env = readTtsConfig();
  return { ...env, provider: env.provider || 'elevenlabs', source: env.apiKey ? 'environment' : 'none' };
}
export function publicProvider(config) {
  return { provider: config.provider, model: config.model || (config.provider === 'elevenlabs' ? 'eleven_multilingual_v2' : 'gpt-4o-mini-tts'), hasApiKey: Boolean(config.apiKey), source: config.source || 'saved' };
}
export async function saveProvider(dataDir, input) {
  if (!['elevenlabs', 'openai'].includes(input.provider)) throw new Error('Choose ElevenLabs or OpenAI.');
  if (typeof input.apiKey !== 'string' || input.apiKey.length > 1024 || /[\r\n]/.test(input.apiKey)) throw new Error('Enter a valid API key.');
  const previous = await providerConfig(dataDir);
  const apiKey = input.removeKey ? '' : input.apiKey.trim() || (previous.provider === input.provider ? previous.apiKey : '') || '';
  const config = { provider: input.provider, apiKey, model: input.provider === 'elevenlabs' ? 'eleven_multilingual_v2' : 'gpt-4o-mini-tts', source: 'saved' };
  const dir = path.join(dataDir, 'private');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  const temp = path.join(dir, `${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, JSON.stringify(config), { mode: 0o600 });
    await fs.rename(temp, path.join(dir, 'provider.json'));
  } finally { await fs.rm(temp, { force: true }); }
  return publicProvider(config);
}
export async function elevenVoices(config, fetcher = fetch) {
  if (config.provider !== 'elevenlabs' || !config.apiKey) throw new Error('Save an ElevenLabs API key in Provider settings first.');
  const voices = [];
  let next;
  const signal = AbortSignal.timeout(30_000);
  do {
    const url = new URL('https://api.elevenlabs.io/v2/voices');
    url.searchParams.set('page_size', '100');
    if (next) url.searchParams.set('next_page_token', next);
    const response = await fetcher(url, { headers: { 'xi-api-key': config.apiKey }, signal });
    if (!response.ok) throw new Error(`ElevenLabs could not load voices (HTTP ${response.status}). Check your key and its Voices read permission.`);
    const body = await response.json();
    for (const v of body.voices ?? []) voices.push({ id: v.voice_id, name: v.name, labels: v.labels ?? {} });
    const token = body.has_more ? body.next_page_token : null;
    if (token && token === next) throw new Error('ElevenLabs repeated a page. Please try again.');
    next = token;
  } while (next);
  return voices;
}
