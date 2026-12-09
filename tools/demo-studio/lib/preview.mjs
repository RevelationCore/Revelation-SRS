import { providerConfig } from './provider-settings.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { narrate } from './audio.mjs';
import { deliveryConfig } from './delivery.mjs';
import { readTtsConfig, hasTtsCredentials } from '../../../tutorials/scripts/lib/tts.mjs';
import { encode } from './render.mjs';
import { getDuration } from '../../../tutorials/scripts/lib/ffmpeg.mjs';

export function validatePreview({ character, text, mode }, config = readTtsConfig()) {
  if (!['local', 'provider'].includes(mode)) throw new Error('Choose local or provider narration for the preview.');
  if (typeof text !== 'string' || !text.trim() || [...text].length > 400) throw new Error('Preview text must contain 1–400 characters.');
  if (!character || typeof character.voice !== 'string' || !character.voice.trim() || character.voice.length > 100 || typeof character.providerVoice !== 'string' || !character.providerVoice.trim() || character.providerVoice.length > 100) throw new Error('Choose a voice before previewing.');
  deliveryConfig(character, mode, config.provider);
}
export function createPreviewer(dataDir, { synthesise = narrate, convert = encode, providerDataDir = dataDir } = {}) {
  const inFlight = new Map();
  return async (request, signal) => {
    const config = await providerConfig(providerDataDir);
    validatePreview(request, config);
    const { character, text, mode } = request;
    if (mode === 'provider' && !hasTtsCredentials(config)) throw new Error('Configure the provider API key before previewing provider voices.');
    const delivery = deliveryConfig(character, mode, config.provider);
    const id = createHash('sha256').update(JSON.stringify({ version: 1, text, mode, voice: mode === 'local' ? character.voice : character.providerVoice, provider: mode === 'local' ? 'macos' : config.provider, model: config.model || (config.provider === 'elevenlabs' ? 'eleven_multilingual_v2' : 'gpt-4o-mini-tts'), delivery })).digest('hex');
    const directory = path.join(dataDir, 'previews');
    const filename = path.join(directory, `${id}.mp3`);
    try { return { id, cached: true, characters: [...text].length, duration: await getDuration(filename) }; }
    catch (error) { if (signal.aborted) throw error; }
    if (inFlight.has(id)) return { ...await inFlight.get(id), cached: true };
    const promise = (async () => {
      const temp = path.join(directory, randomUUID());
      await fs.mkdir(temp, { recursive: true });
      try {
        const result = await synthesise({ id: 'preview', narration: text }, character, mode, temp, signal, config);
        await convert(['-i', result.file, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', 'preview.mp3'], temp, signal);
        signal.throwIfAborted();
        await fs.rename(path.join(temp, 'preview.mp3'), filename);
        return { id, cached: false, characters: [...text].length, duration: result.duration };
      } finally { await fs.rm(temp, { recursive: true, force: true }); }
    })();
    inFlight.set(id, promise);
    try { return await promise; } finally { inFlight.delete(id); }
  };
}
