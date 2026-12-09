import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { curve, pointAt, motionExpression } from '../lib/motion.mjs';
import { validateProject, HOME } from '../lib/model.mjs';

test('cursor follows a smooth curved path with exact endpoints', () => {
  const from = { x: 100, y: 100 }, to = { x: 900, y: 400 };
  const move = { from, to, control: curve(from, to), start: 2, end: 3.25 };
  assert.deepEqual(pointAt(move, 0), from);
  assert.deepEqual(pointAt(move, 1), to);
  assert.deepEqual(pointAt(move, -1), from);
  assert.deepEqual(pointAt(move, 2), to);
  const halfway = pointAt(move, .5);
  assert.ok(Math.abs(halfway.y - 250) > 10, 'The path bends rather than jumping to the target');
  assert.ok(Math.hypot(pointAt(move, .01).x - from.x, pointAt(move, .01).y - from.y) < 1, 'The path eases in');
  const expr = motionExpression({ initial: from, moves: [move] }, 'x');
  assert.match(expr, /if\(lt\(t,2\.0000\)/);
  assert.match(expr, /900\.0000/);
  assert.equal(motionExpression({ initial: from, moves: [] }, 'y'), '100.0000');
});

test('pacing controls reject invalid durations and narration cues', async () => {
  const starter = JSON.parse(await fs.readFile(`${HOME}/recipes/module-registration.json`, 'utf8'));
  for (const field of [{ cue: -1 }, { cue: 1.1 }, { pauseAfter: -1 }, { pauseAfter: 21 }, { focus: 'yes' }]) {
    const project = structuredClone(starter);
    Object.assign(project.scenes[0].steps[1], field);
    assert.throws(() => validateProject(project));
  }
  assert.equal(validateProject(starter), starter);
});

test('guided clicks can navigate without trying to clean up the previous document', async () => {
  const { createServer } = await import('node:http');
  const { chromium, expect } = await import('@playwright/test');
  const { perform } = await import('../lib/recorder.mjs');
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/next' ? '<h1>Confirmation</h1>' : '<a href="/next">Continue</a>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base);
    const start = performance.now();
    const motion = { initial: { x: 100, y: 100 }, position: { x: 100, y: 100 }, moves: [], clicks: [] };
    await perform(page, { action: 'click', target: { by: 'role', role: 'link', name: 'Continue' } }, base, { motion, clock: () => (performance.now() - start) / 1000, signal: new AbortController().signal });
    await expect(page.getByRole('heading', { name: 'Confirmation' })).toBeVisible();
    assert.equal(motion.moves.length, 1);
    assert.equal(motion.clicks.length, 1);
    assert.ok(motion.clicks[0].time >= motion.moves[0].end);
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
