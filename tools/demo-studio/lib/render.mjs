import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FFMPEG, probeStreams } from '../../../tutorials/scripts/lib/ffmpeg.mjs';
import { motionExpression } from './motion.mjs';
import { findTitleFont } from '../../../tutorials/scripts/lib/fonts.mjs';

// Rendering runs in the private run directory. All filter paths below are generated basenames.
export function encode(args, cwd, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, signal, stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', data => { error = (error + data).slice(-5000); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`Video rendering failed (${code}): ${error}`)));
  });
}
export function captions(text, duration) {
  const words = text.split(/\s+/);
  const groups = [];
  for (let i = 0; i < words.length; i += 11) groups.push({ text: words.slice(i, i + 11).join(' '), start: duration * i / words.length, end: duration * Math.min(i + 11, words.length) / words.length });
  return groups;
}
function timestamp(seconds, comma = false) {
  const ms = Math.round(seconds * 1000);
  const pad = (v, n = 2) => String(v).padStart(n, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${comma ? ',' : '.'}${pad(ms % 1000, 3)}`;
}
export function subtitleFile(cues, format = 'vtt') {
  return (format === 'vtt' ? 'WEBVTT\n\n' : '') + cues.map((c, i) => `${i + 1}\n${timestamp(c.start, format === 'srt')} --> ${timestamp(c.end, format === 'srt')}\n${c.text.replace(/-->/g, '→').replace(/</g, '‹')}\n`).join('\n');
}
export async function renderScene({ dir, scene, character, audio, frames, duration, portraitFile, rehearsal, signal, motion, pointerFile, clickFile, chapter }) {
  const font = await findTitleFont();
  await fs.copyFile(font, path.join(dir, 'font.ttf'));
  await fs.writeFile(path.join(dir, 'heading.txt'), `${rehearsal ? 'REHEARSAL · ' : ''}${scene.title}`);
  await fs.writeFile(path.join(dir, 'speaker.txt'), `${character.name} · ${character.role}`);
  await fs.writeFile(path.join(dir, 'chapter.txt'), `SCENE ${chapter.index} OF ${chapter.count}  ·  ${chapter.app.toUpperCase()}  ·  ${chapter.tab}`);
  const concat = frames.map((f, i) => `file '${f.name}'\nduration ${Math.max(0.001, (frames[i + 1]?.time ?? duration) - f.time).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1).name}'\n`;
  await fs.writeFile(path.join(dir, 'frames.txt'), concat);
  const cues = captions(scene.narration, audio.duration);
  // Keep the final sentence visible during the outcome-reading hold.
  cues.at(-1).end = duration;
  const filters = [
    '[0:v]fps=30,scale=1152:648,pad=1280:900:64:64:color=0x101d25[screen]',
    '[screen][2:v]overlay=32:745',
  ];
  // A single chain after overlay, with one bounded caption line per cue.
  let draw = 'drawtext=fontfile=font.ttf:textfile=heading.txt:expansion=none:fontsize=22:fontcolor=white:x=64:y=10';
  draw += ',drawtext=fontfile=font.ttf:textfile=chapter.txt:expansion=none:fontsize=11:fontcolor=0xb7d2c4:x=64:y=42';
  draw += ',drawtext=fontfile=font.ttf:textfile=speaker.txt:expansion=none:fontsize=22:fontcolor=0xc2dfd2:x=160:y=750';
  for (let i = 0; i < cues.length; i++) {
    await fs.writeFile(path.join(dir, `caption-${i}.txt`), cues[i].text);
    draw += `,drawtext=fontfile=font.ttf:textfile=caption-${i}.txt:expansion=none:fontsize=20:fontcolor=white:x=160:y=795:enable='gte(t,${cues[i].start})*lt(t,${cues[i].end})'`;
  }
  draw += ',format=yuv420p[base]';
  let filter = filters[0] + ';' + filters[1] + ',' + draw;
  let last = 'base';
  if (motion.clicks.length) {
    filter += `;[4:v]split=${motion.clicks.length}${motion.clicks.map((_, i) => `[ring${i}]`).join('')}`;
    for (const [i, click] of motion.clicks.entries()) {
      filter += `;[${last}][ring${i}]overlay=x=${(64 + click.x * 0.9 - 32).toFixed(2)}:y=${(64 + click.y * 0.9 - 32).toFixed(2)}:enable='between(t,${click.time.toFixed(3)},${(click.time + 0.7).toFixed(3)})'[clicked${i}]`;
      last = `clicked${i}`;
    }
  }
  if (scene.showPointer === false) filter += `;[${last}]null[v]`;
  else filter += `;[${last}][3:v]overlay=x='64+0.9*(${motionExpression(motion, 'x')})-12':y='64+0.9*(${motionExpression(motion, 'y')})-10':eval=frame,format=yuv420p[v]`;
  await encode(['-f', 'concat', '-safe', '1', '-i', 'frames.txt', '-i', audio.file, '-i', portraitFile, '-i', pointerFile, ...(motion.clicks.length ? ['-i', clickFile] : []),
    '-filter_complex', filter, '-map', '[v]', '-map', '1:a', '-af', 'apad', '-t', String(duration),
    '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', 'scene.mp4'], dir, signal);
  const result = await probeStreams(path.join(dir, 'scene.mp4'));
  if (!result.hasVideo || !result.hasAudio || Math.abs(result.duration - duration) > 0.3) throw new Error('Rendered scene failed audio/video duration checks.');
  return { cues, duration: result.duration };
}
export async function assemble(dir, scenes, signal) {
  await fs.writeFile(path.join(dir, 'clips.txt'), scenes.map(s => `file '${s.id}/scene.mp4'`).join('\n'));
  await encode(['-f', 'concat', '-safe', '1', '-i', 'clips.txt', '-c', 'copy', '-movflags', '+faststart', 'demo.mp4'], dir, signal);
  const result = await probeStreams(path.join(dir, 'demo.mp4'));
  if (!result.hasVideo || !result.hasAudio || Math.abs(result.duration - scenes.reduce((sum, s) => sum + s.duration, 0)) > 0.5) throw new Error('Final video failed audio/video duration checks.');
  return result;
}
