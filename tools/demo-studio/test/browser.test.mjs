import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createStudio } from '../server.mjs';

test('studio editor, journey drafts, playback and responsive accessibility', { timeout: 90_000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-test-'));
  const studio = await createStudio({ dataDir, port: 0 });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(studio.origin);
    await expect(page.getByRole('heading', { name: 'Every journey has a story.' })).toBeVisible();
    await page.getByLabel('Narration', { exact: true }).first().fill('This is an edited narration for Alice.');
    await page.getByRole('button', { name: /Registry reviews the request/ }).click();
    await expect(page.getByLabel('Speaking character')).toHaveValue('registry');
    await page.getByRole('button', { name: /Choose an optional module/ }).click();
    await expect(page.getByLabel('Narration', { exact: true }).first()).toHaveValue('This is an edited narration for Alice.');
    await page.getByLabel('Scene readiness').selectOption('planned');
    await expect(page.getByRole('button', { name: 'Record this story' })).toBeDisabled();
    await page.getByLabel('Scene readiness').selectOption('ready');
    const initial = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    assert.deepEqual(initial.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), []);
    await page.getByRole('button', { name: /Cast & voices/ }).click();
    await expect(page.getByRole('heading', { name: 'A cast with a point of view.' })).toBeVisible();
    await page.getByRole('button', { name: 'Add a character' }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveCount(3);
    await page.getByRole('button', { name: /Academic journeys/ }).click();
    await expect(page.getByRole('button', { name: 'Create storyboard' })).toHaveCount(40);
    await page.getByLabel('Search academic journeys').fill('AJ-18');
    await expect(page.getByRole('button', { name: 'Create storyboard' })).toHaveCount(1);
    page.on('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Create storyboard' }).click();
    await expect(page.getByLabel('Scene readiness')).toHaveValue('planned');
    await expect(page.getByRole('button', { name: 'Record this story' })).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const mobile = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    assert.deepEqual(mobile.violations.map(v => v.id), []);
    await page.getByRole('button', { name: /Recordings/ }).click();
    await expect(page.getByRole('heading', { name: 'Your stories, on screen.' })).toBeVisible();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('rehearsal shows navigation, options, confirmation and a populated approval queue', { timeout: 30_000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-flow-'));
  const studio = await createStudio({ port: 0, dataDir, runner: async (job, _project, { signal }) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })); job.status = 'cancelled';
  } });
  const browser = await chromium.launch();
  try {
    const { token, project } = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    const job = await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token }, body: JSON.stringify({ project, mode: 'rehearsal', audioMode: 'silent' }) }).then(r => r.json());
    const studentContext = await browser.newContext();
    const staffContext = await browser.newContext();
    await studentContext.addCookies([{ name: 'studio-character', value: 'alice', url: studio.origin }]);
    await staffContext.addCookies([{ name: 'studio-character', value: 'registry', url: studio.origin }]);
    const student = await studentContext.newPage(), staff = await staffContext.newPage();
    const base = `${studio.origin}/rehearsal/${job.id}`;
    await student.goto(`${base}/portal/modules`);
    await student.getByRole('link', { name: 'Add module' }).click();
    await expect(student).toHaveURL(`${base}/portal/modules/add`);
    await expect(student.getByRole('button', { name: 'Add module' })).toHaveCount(3);
    await expect(student.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
    // The other options are genuinely selectable, not disabled scenery.
    await student.getByRole('row', { name: /MA102/ }).getByRole('button', { name: 'Add module' }).click();
    await expect(student.getByRole('row', { name: /MA102/ }).getByRole('button', { name: 'Confirm' })).toBeVisible();
    await student.getByRole('row', { name: /CS101/ }).getByRole('button', { name: 'Add module' }).click();
    await expect(student.getByRole('button', { name: 'Confirm' })).toHaveCount(1);
    await student.getByRole('button', { name: 'Confirm' }).click();
    await expect(student).toHaveURL(`${base}/portal/modules`);
    await expect(student.getByRole('status')).toContainText('Request submitted');
    const pending = student.getByRole('table', { name: 'Pending requests', exact: true });
    await expect(pending.getByRole('row')).toHaveCount(4);
    await expect(pending.getByRole('row', { name: /CS101/ })).toContainText('Awaiting approval');
    await expect(student.getByRole('table', { name: 'Registered modules' }).getByRole('row', { name: /CS101/ })).toHaveCount(0);
    await staff.goto(`${base}/admin/module-registration-requests`);
    await expect(staff.getByRole('row')).toHaveCount(4);
    await expect(staff.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    const request = staff.getByRole('row', { name: /Alice.*CS101/ });
    await request.getByRole('button', { name: 'Decide', exact: true }).click();
    await request.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(staff.getByRole('row', { name: /Alice.*CS101/ })).toHaveCount(0);
    await expect(staff.getByRole('row', { name: /Ben Carter/ })).toBeVisible();
    await expect(staff.getByRole('row', { name: /Chloe Evans/ })).toBeVisible();
    await student.reload();
    await expect(student.getByRole('table', { name: 'Registered modules' }).getByRole('row', { name: /CS101/ })).toContainText('Registered');
    await expect(student.getByRole('table', { name: 'Pending requests', exact: true }).getByRole('row')).toHaveCount(3);
  } finally { await browser.close(); await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('cast previews use unsaved voice settings, report caching and recover from errors', { timeout: 30_000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-cast-preview-'));
  const studio = await createStudio({ port: 0, dataDir });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    let requests = [], release;
    await page.route('**/api/voice-preview', async route => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) await new Promise(resolve => { release = resolve; });
      if (requests.length === 3) return route.fulfill({ status: 400, json: { error: 'Voice not found.' } });
      return route.fulfill({ json: { cached: requests.length === 2, url: '/previews/' + 'a'.repeat(64) + '.mp3', duration: 3.5 } });
    });
    await page.goto(studio.origin);
    await page.getByRole('button', { name: /Cast & voices/ }).click();
    const cast = page.locator('.cast-grid > section').first();
    await cast.getByLabel('Delivery style', { exact: true }).selectOption('calm');
    await cast.getByLabel('Voice pace', { exact: true }).selectOption('0.85');
    const preview = cast.locator('[data-preview-card]');
    await preview.getByLabel('Preview sentence').fill('Hello, this is a preview.');
    await expect(preview.locator('[data-preview-cost]')).toContainText('25/400');
    await preview.getByRole('button', { name: 'Preview voice' }).click();
    await expect(preview.getByRole('button', { name: 'Generating preview…' })).toBeDisabled();
    await expect.poll(() => requests.length).toBe(1);
    assert.equal(requests[0].character.deliveryStyle, 'calm');
    assert.equal(requests[0].character.deliverySpeed, .85);
    assert.equal(requests[0].text, 'Hello, this is a preview.');
    release();
    await expect(preview.getByRole('status')).toContainText('Preview ready.');
    await expect(preview.locator('audio')).toBeVisible();
    await preview.getByRole('button', { name: 'Preview voice' }).click();
    await expect(preview.getByRole('status')).toContainText('Reused saved audio');
    await preview.getByLabel('Preview sentence').fill('A different sentence.');
    await expect(preview.getByRole('status')).toContainText('Sentence changed');
    await preview.getByRole('button', { name: 'Preview voice' }).click();
    await expect(preview.getByRole('status')).toContainText('Preview failed: Voice not found.');
    await expect(preview.getByRole('button', { name: 'Preview voice' })).toBeEnabled();
    const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    assert.deepEqual(result.violations.map(v => v.id), []);
  } finally { await browser.close(); await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('provider settings save a private key and account voices can be assigned and persisted', { timeout: 60_000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-provider-ui-'));
  const studio = await createStudio({ dataDir, port: 0 });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(studio.origin);
    await page.getByRole('button', { name: /Provider settings/ }).click();
    await page.getByLabel('API key', { exact: true }).fill('test-secret-ui');
    await page.getByRole('button', { name: 'Save provider', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'API key configured' })).toBeVisible();
    await expect(page.getByLabel('API key', { exact: true })).toHaveValue('');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    assert.deepEqual(results.violations.map(v => v.id), []);
    await page.route('**/api/provider-voices', route => route.fulfill({ json: { voices: [{ id: 'alice-voice', name: 'Alice warm', labels: { accent: 'british' } }, { id: 'alex-voice', name: 'Alex clear', labels: {} }] } }));
    await page.getByRole('button', { name: 'Load ElevenLabs voices' }).click();
    await expect(page.locator('#notice')).toContainText('2 ElevenLabs voices loaded');
    await page.getByRole('button', { name: /Cast & voices/ }).click();
    await page.getByLabel('ElevenLabs voice', { exact: true }).nth(0).selectOption('alice-voice');
    await page.getByLabel('ElevenLabs voice', { exact: true }).nth(1).selectOption('alex-voice');
    await page.getByRole('button', { name: 'Save cast' }).click();
    await expect(page.locator('#notice')).toContainText('Storyboard saved');
    const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'project.json'), 'utf8'));
    assert.deepEqual(saved.characters.map(c => c.providerVoice), ['alice-voice', 'alex-voice']);
    assert.ok(!JSON.stringify(saved).includes('test-secret-ui'));
    await page.reload();
    await page.getByRole('button', { name: /Provider settings/ }).click();
    await expect(page.locator('#key-status')).toContainText('API key configured');
    await page.getByRole('button', { name: 'Remove key' }).click();
    await expect(page.locator('#key-status')).toContainText('No API key configured');
  } finally { await browser.close(); await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});
