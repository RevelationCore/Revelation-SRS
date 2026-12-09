import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { applicationProfile, prepareSession, validateRecordingMode } from '../lib/applications.mjs';
import { validateProject, loadProject, saveProject } from '../lib/model.mjs';
import { createStudio } from '../server.mjs';
import { saveProvider } from '../lib/provider-settings.mjs';
import { createPreviewer } from '../lib/preview.mjs';
import { writeSilentWav } from '../../../tutorials/scripts/lib/silent-wav.mjs';
import { perform } from '../lib/recorder.mjs';

function modeller() {
  return { version: 1, id: 'modeller-test', applicationProfile: 'modeller', journeyId: 'RM-01', title: 'Modeller test', scope: 'Synthetic test',
    characters: [{ id: 'guide', name: 'Guide', role: 'Narrator', portrait: 'staff', colour: '#426a80', app: 'modeller', voice: 'Daniel', providerVoice: 'synthetic-voice' }],
    scenes: [{ id: 'intro', title: 'Introduction', characterId: 'guide', tab: 'editor', readiness: 'ready', narration: 'This is the editor.', steps: [{ action: 'goto', path: '/index.html' }, { action: 'assert', target: { by: 'role', role: 'textbox', name: 'Model title', exact: true }, value: 'Northbridge' }] }] };
}
test('profiles retain SRS defaults and reject wrong apps, references and rehearsal for Modeller', async () => {
  assert.equal(applicationProfile({}).id, 'srs');
  validateProject(await loadProject('/nonexistent-studio-test-directory'));
  const p = modeller(); validateProject(p); validateRecordingMode(p, 'live');
  assert.throws(() => validateRecordingMode(p, 'rehearsal'), /does not support/);
  assert.throws(() => validateProject({ ...p, journeyId: 'AJ-18' }), /reference/);
  assert.throws(() => validateProject({ ...p, applicationProfile: 'unknown' }), /Unknown/);
  p.characters[0].app = 'portal'; assert.throws(() => validateProject(p), /application/);
});
test('Modeller prepares a fresh no-login session and blocks external requests', async () => {
  let handler;
  const context = { route: async (_, callback) => { handler = callback; }, newPage: () => { throw new Error('Must not open a login page'); }, addCookies: () => { throw new Error('Must not add SRS cookies'); } };
  const p = modeller();
  const base = await prepareSession(context, p.characters[0], p, { mode: 'live' });
  assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1)/);
  let outcome;
  for (const [url, expected] of [[base + '/index.html', 'continue'], ['https://analytics.example/track', 'abort']]) {
    await handler({ request: () => ({ url: () => url }), abort: () => { outcome = 'abort'; }, continue: () => { outcome = 'continue'; } });
    assert.equal(outcome, expected);
  }
});
test('separate project/media store reuses provider settings for UI and auditions without copying credentials', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-profile-'));
  const shared = path.join(dir, 'srs'), local = path.join(dir, 'modeller');
  const srsProject = await loadProject(shared); await saveProject(srsProject, shared);
  await saveProvider(shared, { provider: 'elevenlabs', apiKey: 'synthetic-test-key' });
  const original = await fs.readFile(path.join(shared, 'project.json'), 'utf8');
  const studio = await createStudio({ port: 0, dataDir: local, providerDataDir: shared, starterProject: modeller(), catalogueEntries: [] });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage(); await page.goto(studio.origin);
    await expect(page.getByLabel('Recording source')).toHaveValue('live');
    assert.equal(await page.getByLabel('Recording source').locator('option').count(), 1);
    await expect(page).toHaveTitle('Demo Studio · Revelation Modeller');
    await page.getByRole('button', { name: /Cast & voices/ }).click();
    await expect(page.getByLabel('Application', { exact: true })).toHaveValue('modeller');
    assert.equal(await page.getByLabel('Demo username').count(), 0);
    await expect(page.getByRole('button', { name: 'Preview voice', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save cast' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Storyboard saved' })).toContainText('saved');
    const bootstrap = await fetch(studio.origin + '/api/bootstrap').then(r => r.json());
    assert.equal(bootstrap.providerSettings.hasApiKey, true);
    assert.equal(JSON.stringify(bootstrap).includes('synthetic-test-key'), false);
    const response = await fetch(studio.origin + '/api/runs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': bootstrap.token }, body: JSON.stringify({ project: modeller(), mode: 'rehearsal', audioMode: 'silent' }) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /does not support/);
    let receivedConfig;
    const preview = createPreviewer(local, { providerDataDir: shared, synthesise: async (_scene, _character, _mode, temp, _signal, config) => {
      receivedConfig = config;
      const file = path.join(temp, 'fake.wav'); await writeSilentWav(file, .25); return { file, duration: .25 };
    } });
    const result = await preview({ character: modeller().characters[0], text: 'Synthetic audition.', mode: 'provider' }, new AbortController().signal);
    assert.equal(receivedConfig.apiKey, 'synthetic-test-key');
    assert.equal(JSON.stringify(result).includes('synthetic-test-key'), false);
    await fs.access(path.join(local, 'previews', result.id + '.mp3'));
    await assert.rejects(fs.access(path.join(local, 'private/provider.json')));
    assert.equal(await fs.readFile(path.join(shared, 'project.json'), 'utf8'), original);
  } finally { await browser.close(); await studio.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('scoped outcome assertions cannot be satisfied by duplicate text outside the canvas', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div>Student</div><section aria-label="Model diagram"><span>Service</span></section><input aria-label="Model title" value="Northbridge">');
    await perform(page, { action: 'assert', state: 'hidden', target: { by: 'text', name: 'Student', within: { role: 'region', name: 'Model diagram' } } });
    await perform(page, { action: 'assert', target: { by: 'role', role: 'textbox', name: 'Model title', exact: true }, value: 'Northbridge' });
  } finally { await browser.close(); }
});
test('bounded keyboard steps exercise the real control and reject arbitrary keys', async () => {
  const p = modeller();
  const key = { action: 'press', target: { by: 'role', role: 'separator', name: 'Resize panel', exact: true }, key: 'ArrowRight', repeat: 2 };
  p.scenes[0].steps.splice(1, 0, key); validateProject(p);
  for (const change of [{ key: 'Meta+r' }, { repeat: 0 }, { repeat: 21 }]) {
    const bad = structuredClone(p); Object.assign(bad.scenes[0].steps[1], change);
    assert.throws(() => validateProject(bad), /Press needs/);
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div role="separator" tabindex="0" aria-label="Resize panel" style="width:20px;height:20px" onkeydown="if(event.key===\'ArrowRight\') this.style.width=(parseInt(this.style.width)+24)+\'px\'"></div>');
    await perform(page, key);
    assert.equal(await page.getByRole('separator').evaluate(el => el.style.width), '68px');
  } finally { await browser.close(); }
});

test('pressed button assertions distinguish the selected JSON record and reject multiple selections', async () => {
  const p = modeller(); const selected = { by: 'role', role: 'button', name: 'Select ', pressed: true };
  p.scenes[0].steps = [{ action: 'assert', target: selected }]; validateProject(p);
  for (const bad of [{ pressed: 'true' }, { role: 'textbox' }, { by: 'label' }]) {
    const changed = structuredClone(p); Object.assign(changed.scenes[0].steps[0].target, bad);
    assert.throws(() => validateProject(changed), /Pressed state/);
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<button aria-pressed="true">Select system Portal</button><button aria-pressed="false">Select interaction Uses</button>');
    await perform(page, { action: 'assert', target: selected });
    await perform(page, { action: 'assert', target: { ...selected, name: 'Select interaction' }, state: 'hidden' });
    await page.getByRole('button', { name: 'Select interaction Uses' }).evaluate(el => el.setAttribute('aria-pressed', 'true'));
    await assert.rejects(perform(page, { action: 'assert', target: selected }), /strict mode violation/);
  } finally { await browser.close(); }
});
