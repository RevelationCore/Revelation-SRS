import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { encode } from '../lib/render.mjs';
import { renderWithoutPresenter } from '../lib/presentation.mjs';
import { FFMPEG } from '../../../tutorials/scripts/lib/ffmpeg.mjs';
const exec = promisify(execFile);
test('restyling retains actual footage/audio but removes the complete presenter band', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-presentation-'));
  const signal = new AbortController().signal;
  try {
    await encode(['-f', 'lavfi', '-i', 'color=red:s=1280x900:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=1', '-vf', 'drawbox=x=0:y=720:w=1280:h=180:color=yellow:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'original.mp4'], dir, signal);
    const source = path.join(dir, 'original.mp4'), output = path.join(dir, 'out');
    const rendered = await renderWithoutPresenter({ source, dir: output, narration: 'A verified outcome.', audioDuration: .7, duration: 1, signal });
    assert.equal(rendered.cues[0].end, 1);
    async function pixel(file, x, y) {
      const { stdout } = await exec(FFMPEG, ['-v', 'error', '-ss', '0.4', '-i', file, '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
      return [...stdout.subarray(0, 3)];
    }
    const before = await pixel(source, 20, 200), after = await pixel(path.join(output, 'scene.mp4'), 20, 200);
    assert(before.every((v, i) => Math.abs(v - after[i]) < 4), 'Application region is retained');
    const band = await pixel(path.join(output, 'scene.mp4'), 20, 760);
    assert(band.every((v, i) => Math.abs(v - [16, 29, 37][i]) < 5), 'Old avatar band is replaced by background');
    await assert.rejects(renderWithoutPresenter({ source, dir: output, narration: 'Too long.', audioDuration: 2, duration: 1, signal }), /must fit/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
