// Re-present completed Studio footage without repeating browser writes or paid speech.
// The source stays untouched. This layout is specific to Studio's 1280x900 export.
import fs from 'node:fs/promises';
import path from 'node:path';
import { encode, captions } from './render.mjs';
import { FFPROBE, run, probeStreams } from '../../../tutorials/scripts/lib/ffmpeg.mjs';
import { findTitleFont } from '../../../tutorials/scripts/lib/fonts.mjs';

async function checkedClip(dir, duration) {
  const media = await probeStreams(path.join(dir, 'scene.mp4'));
  if (!media.hasVideo || !media.hasAudio || Math.abs(media.duration - duration) > .3) throw new Error('Presentation export failed audio/video duration checks.');
  return media.duration;
}
export async function renderWithoutPresenter({ source, dir, narration, audioDuration, duration, signal }) {
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', source]);
  const [video] = JSON.parse(stdout).streams;
  if (video?.width !== 1280 || video?.height !== 900) throw new Error('Presenter removal requires a standard 1280x900 Studio export.');
  if (!(audioDuration > 0 && audioDuration <= duration)) throw new Error('Narration must fit the scene.');
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(await findTitleFont(), path.join(dir, 'font.ttf'));
  const cues = captions(narration, audioDuration);
  cues.at(-1).end = duration;
  // Keep the title, application recording and already-composited pointer exactly
  // where they were. Replace the entire old presenter/caption band, not an overlay.
  let filter = 'crop=1280:720:0:0,pad=1280:900:0:0:color=0x101d25';
  for (const [i, cue] of cues.entries()) {
    await fs.writeFile(path.join(dir, `caption-${i}.txt`), cue.text);
    filter += `,drawtext=fontfile=font.ttf:textfile=caption-${i}.txt:expansion=none:fontsize=24:fontcolor=white:x=(w-text_w)/2:y=790:enable='gte(t,${cue.start})*lt(t,${cue.end})'`;
  }
  await encode(['-i', source, '-vf', filter, '-map', '0:v:0', '-map', '0:a:0', '-t', String(duration), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'copy', 'scene.mp4'], dir, signal);
  return { duration: await checkedClip(dir, duration), cues };
}
export async function renderTitleCard({ imageFile, soundFile, dir, duration, signal }) {
  if (!(duration >= 1 && duration <= 10)) throw new Error('Title card must last 1–10 seconds.');
  await fs.mkdir(dir, { recursive: true });
  await encode(['-loop', '1', '-framerate', '30', '-i', imageFile, '-i', soundFile,
    '-vf', `scale=1280:900,fade=t=in:st=0:d=0.3,fade=t=out:st=${duration - .25}:d=0.25`,
    '-af', 'apad', '-t', String(duration), '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '1', 'scene.mp4'], dir, signal);
  return { duration: await checkedClip(dir, duration) };
}
