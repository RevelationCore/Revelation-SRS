import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { perform } from '../lib/recorder.mjs';
import { loadProject, validateProject } from '../lib/model.mjs';

const target = { by: 'role', role: 'button', name: 'Drag source', exact: true };
const destination = { by: 'role', role: 'region', name: 'Drop area', exact: true };

test('drag validation bounds coordinates, duration, typing and accessible destination', async () => {
  const original = await loadProject('/nonexistent-drag-test-project');
  const project = () => { const p = structuredClone(original); p.scenes[0].steps.unshift({ action: 'drag', target, destination, position: { x: .4, y: .5 }, duration: 2 }); return p; };
  validateProject(project());
  for (const bad of [{ destination: { by: 'css', name: '#any' } }, { destination: null }, { position: { x: 1.1, y: .5 } }, { duration: 0 }, { duration: 11 }, { typingDelay: 50 }]) {
    const p = project(); Object.assign(p.scenes[0].steps[0], bad); assert.throws(() => validateProject(p));
  }
  for (const bad of [{ attribute: 'onclick', rememberAs: 'before' }, { differsFrom: 'before' }, { attribute: 'd', rememberAs: '../before' }, { attribute: 'd', state: 'hidden' }]) {
    const p = project(); Object.assign(p.scenes[0].steps.at(-1), bad); assert.throws(() => validateProject(p));
  }
});
test('shared drag performs native HTML drop with continuous pointer evidence', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<button draggable="true" ondragstart="event.dataTransfer.setData('text/plain','created')">Drag source</button><section aria-label="Drop area" style="position:absolute;left:300px;top:120px;width:300px;height:300px" ondragover="event.preventDefault()" ondrop="this.textContent=event.dataTransfer.getData('text/plain');event.preventDefault()"></section>`);
    const start = performance.now();
    const motion = { initial: { x: 100, y: 100 }, position: { x: 100, y: 100 }, moves: [], clicks: [] };
    await perform(page, { action: 'drag', target, destination, duration: .6, position: { x: .4, y: .5 } }, '', { motion, clock: () => (performance.now() - start) / 1000, signal: new AbortController().signal });
    await expect(page.getByRole('region', { name: 'Drop area' })).toHaveText('created');
    assert.equal(motion.moves.length, 2); assert.equal(motion.clicks.length, 2);
    assert.deepEqual(motion.position, { x: 420, y: 270 });
  } finally { await browser.close(); }
});
test('route outcome rejects unchanged or missing snapshots and passes a real pointer edit', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<svg width="800" height="500"><rect aria-label="Element" x="20" y="20" width="100" height="50" onpointerdown="this.setPointerCapture(event.pointerId)" onpointermove="if(event.buttons) document.querySelector('path').setAttribute('d','M 20 20 L '+event.clientX+' '+event.clientY)"/><path aria-label="Route" d="M 20 20 L 300 20" fill="none" stroke="black"/></svg><section aria-label="Drop area" style="position:absolute;left:300px;top:200px;width:200px;height:200px"></section>`);
    const route = { by: 'label', name: 'Route' };
    await perform(page, { action: 'assert', target: route, state: 'attached', attribute: 'd', rememberAs: 'before' });
    await assert.rejects(perform(page, { action: 'assert', target: route, state: 'attached', attribute: 'd', differsFrom: 'missing' }), /Missing observation/);
    await assert.rejects(perform(page, { action: 'assert', target: route, state: 'attached', attribute: 'd', differsFrom: 'before' }), /Expected d to change/);
    await perform(page, { action: 'drag', target: { by: 'label', name: 'Element' }, destination, duration: .5 });
    await perform(page, { action: 'assert', target: route, state: 'attached', attribute: 'd', differsFrom: 'before' });
  } finally { await browser.close(); }
});
