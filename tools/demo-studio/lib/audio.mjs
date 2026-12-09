import { deliveryConfig } from './delivery.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { synthesizeScene, readTtsConfig, hasTtsCredentials } from '../../../tutorials/scripts/lib/tts.mjs';
import { writeSilentWav } from '../../../tutorials/scripts/lib/silent-wav.mjs';
import { getDuration } from '../../../tutorials/scripts/lib/ffmpeg.mjs';

const exec = promisify(execFile);
export async function audioOptions(config = readTtsConfig()) {
  let voices = [];
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await exec('/usr/bin/say', ['-v', '?']);
      voices = stdout.split('\n').flatMap(line => {
        const m = line.match(/^(.*?)\s+en_\w+\s+#/);
        return m ? [m[1].trim()] : [];
      });
    } catch { /* Local voices are optional; the UI reports availability. */ }
  }
  return { local: voices.length > 0, voices, provider: hasTtsCredentials(config), providerName: config.provider || null, model: config.model || (config.provider === 'elevenlabs' ? 'eleven_multilingual_v2' : 'gpt-4o-mini-tts') };
}
export async function narrate(scene, character, mode, dir, signal, config = readTtsConfig()) {
  signal.throwIfAborted();
  const delivery = mode === 'silent' ? {} : deliveryConfig(character, mode, config.provider);
  const textPath = path.join(dir, `${scene.id}-narration.txt`);
  await fs.writeFile(textPath, scene.narration);
  let file;
  if (mode === 'local') {
    const { voices } = await audioOptions();
    if (!voices.includes(character.voice)) throw new Error(`Local voice “${character.voice}” is not installed. Choose an available voice in Cast.`);
    file = path.join(dir, `${scene.id}.aiff`);
    await exec('/usr/bin/say', ['-v', character.voice, '-r', String(delivery.localRate), '-f', textPath, '-o', file], { signal, timeout: 180_000 });
  } else if (mode === 'provider') {
    if (!hasTtsCredentials(config)) throw new Error('Save your API key in Provider settings before using provider narration.');
    file = path.join(dir, `${scene.id}.mp3`);
    await synthesizeScene(scene.narration, file, { ...config, ...delivery, voice: character.providerVoice, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
  } else if (mode === 'silent') {
    file = path.join(dir, `${scene.id}.wav`);
    await writeSilentWav(file, scene.duration ?? Math.max(3, scene.narration.split(/\s+/).length / 2.7));
  } else throw new Error('Unsupported narration mode.');
  signal.throwIfAborted();
  return { file, duration: await getDuration(file) };
}
