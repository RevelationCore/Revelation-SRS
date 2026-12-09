import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { recordRun } from '../lib/recorder.mjs';
import { validateProject } from '../lib/model.mjs';

const target = { by: 'role', role: 'button', name: 'Ready', exact: true };
function project() {
  return { version: 1, id: 'timed-test', applicationProfile: 'modeller', journeyId: 'RM-00', title: 'Timed scene', scope: 'Synthetic test only',
    characters: [{ id: 'guide', name: 'Guide', role: 'Narrator', portrait: 'staff', colour: '#426a80', app: 'modeller', voice: 'Daniel', providerVoice: 'synthetic' }],
    scenes: [{ id: 'shot', title: 'Shot', characterId: 'guide', tab: 'editor', readiness: 'ready', narration: 'Ready.', duration: 1, showPointer: false,
      setupSteps: [{ action: 'goto', path: '/' }, { action: 'click', target: { ...target, name: 'Prepare' } }, { action: 'assert', target }], steps: [{ action: 'assert', target }] }] };
}
test('timed scenes validate budgets and setup with the same accessible action rules', () => {
  validateProject(project());
  for (const change of [{ showPointer: 'hidden' }, { duration: 0 }, { duration: 121 }, { duration: '2' }, { setupSteps: 'bad' }, { setupSteps: [{ action: 'goto', path: '/' }] }, { setupSteps: [{ action: 'assert', target: { by: 'css', name: '#unsafe' } }] }]) {
    const p = project(); Object.assign(p.scenes[0], change); assert.throws(() => validateProject(p));
  }
});
test('timed capture prepares the real UI and refuses to truncate over-budget actions', { timeout: 30000 }, async () => {
  const server = http.createServer((_req, res) => res.end('<button onclick="this.textContent=\'Ready\'">Prepare</button>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const before = process.env.DEMO_STUDIO_MODELLER_URL;
  process.env.DEMO_STUDIO_MODELLER_URL = `http://127.0.0.1:${server.address().port}`;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-timed-'));
  async function record(p) {
    const job = { id: randomUUID(), status: 'running', log: [] };
    await recordRun(job, p, { mode: 'live', audioMode: 'silent', dataDir: dir, signal: new AbortController().signal });
    return job;
  }
  try {
    const passed = await record(project());
    assert.equal(passed.status, 'complete');
    assert.ok(Math.abs(passed.media.duration - 1) < .1);
    const capture = JSON.parse(await fs.readFile(path.join(dir, 'runs', passed.id, 'shot', 'capture.json')));
    assert.equal(capture.setupEvents.length, 3);
    assert.equal(capture.events.length, 1);
    const overrun = project(); overrun.scenes[0].steps[0].pauseAfter = 1;
    const failed = await record(overrun);
    assert.equal(failed.status, 'failed');
    assert.match(failed.log.at(-1).message, /Actions exceed/);
    await assert.rejects(fs.access(path.join(dir, 'runs', failed.id, 'demo.mp4')));
  } finally {
    if (before === undefined) delete process.env.DEMO_STUDIO_MODELLER_URL; else process.env.DEMO_STUDIO_MODELLER_URL = before;
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
