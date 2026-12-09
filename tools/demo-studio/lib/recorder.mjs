import { applicationProfile, prepareSession, validateRecordingMode } from './applications.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { assertRecordable, DATA } from './model.mjs';
import { POINTER_SVG, CLICK_SVG, pointTo, clearHighlight, dragPointer } from './motion.mjs';
import { portrait } from './portraits.mjs';
import { narrate } from './audio.mjs';
import { renderScene, assemble, subtitleFile } from './render.mjs';

export { localAppUrl } from './applications.mjs';
export function locate(page, target) {
  let root = target.withinText ? page.getByRole('row').filter({ hasText: target.withinText }) : page;
  if (target.rowText && target.withinText) root = root.filter({ hasText: target.rowText });
  if (target.within) root = root.getByRole(target.within.role, { name: target.within.name, exact: true });
  let locator = target.by === 'role' ? root.getByRole(target.role, { name: target.name, exact: target.exact ?? false, ...(target.pressed !== undefined ? { pressed: target.pressed } : {}) })
    : target.by === 'label' ? root.getByLabel(target.name, { exact: true }) : root.getByText(target.name, { exact: true });
  if (target.hasText) locator = locator.filter({ hasText: target.hasText });
  return locator;
}
const observations = new WeakMap();
export async function perform(page, step, base, presentation) {
  if (step.action === 'goto') { await page.goto(base + step.path, { waitUntil: 'domcontentloaded' }); return; }
  if (step.action === 'reload') { await page.reload({ waitUntil: 'domcontentloaded' }); return; }
  const locator = locate(page, step.target);
  if (step.action === 'assert') {
    let outcome;
    if (step.state === 'hidden') await expect(locator).toHaveCount(0);
    else {
      if (step.state === 'attached') { await expect(locator).toHaveCount(1); await expect(locator).toBeAttached(); }
      else await expect(locator).toBeVisible();
      if (step.value !== undefined) await expect(locator).toHaveValue(step.value);
      if (step.attribute) {
        const remembered = observations.get(page) ?? new Map();
        outcome = { attribute: step.attribute };
        if (step.differsFrom) {
          if (!remembered.has(step.differsFrom)) throw new Error(`Missing observation: ${step.differsFrom}`);
          const before = remembered.get(step.differsFrom);
          outcome.before = before.value;
          if (before.attribute !== step.attribute) throw new Error('Observation attribute does not match.');
          await expect.poll(async () => {
            const value = await locator.getAttribute(step.attribute);
            return Boolean(value) && value !== before.value;
          }, { message: `Expected ${step.attribute} to change from ${step.differsFrom}` }).toBe(true);
        }
        outcome.value = await locator.getAttribute(step.attribute);
        if (step.rememberAs) {
          const value = await locator.getAttribute(step.attribute);
          if (!value) throw new Error(`Cannot observe empty ${step.attribute}.`);
          remembered.set(step.rememberAs, { attribute: step.attribute, value });
          observations.set(page, remembered);
        }
      }
      if (step.focus && presentation) {
        await pointTo(page, locator, presentation.motion, presentation.clock, presentation.signal);
        await delay(2000, undefined, { signal: presentation.signal });
        await clearHighlight(locator);
      }
    }
    return outcome;
  }
  await expect(locator).toBeVisible();
  if (presentation) {
    await pointTo(page, locator, presentation.motion, presentation.clock, presentation.signal);
    // Clear cosmetic DOM styles before an action can navigate away.
    await clearHighlight(locator);
  }
  if (step.action === 'click') {
    if (presentation) presentation.motion.clicks.push({ ...presentation.motion.position, time: presentation.clock() });
    await locator.click(presentation ? { delay: 250 } : {});
  }
  if (step.action === 'drag') {
    const destination = locate(page, step.destination);
    await expect(destination).toBeVisible();
    await dragPointer(page, locator, destination, step.position, presentation, step.duration ?? 2.5);
  }
  if (step.action === 'fill') {
    await locator.fill(step.typingDelay ? '' : step.value);
    if (step.typingDelay) await locator.pressSequentially(step.value, { delay: step.typingDelay });
  }
  if (step.action === 'press') {
    for (let i = 0; i < (step.repeat ?? 1); i++) {
      await locator.press(step.key);
      // Give application transitions time to settle between repeated keys.
      await delay(300, undefined, { signal: presentation?.signal });
    }
  }
  if (step.action === 'select') await locator.selectOption({ label: step.value });
}

export async function recordRun(job, project, { origin, mode, audioMode, signal, onChange = () => {}, dataDir = DATA, providerConfig }) {
  assertRecordable(project);
  validateRecordingMode(project, mode);
  const dir = path.join(dataDir, 'runs', job.id);
  await fs.mkdir(dir, { recursive: true });
  const update = (phase, message) => { job.phase = phase; job.log.push({ at: new Date().toISOString(), message }); onChange(); };
  const persist = async () => fs.writeFile(path.join(dir, 'run.json'), JSON.stringify({ ...job, project }, null, 2));
  await persist();
  let browser;
  let closeOnAbort;
  try {
    update('narration', 'Preparing narration for each scene.');
    const audios = new Map();
    for (const scene of project.scenes) {
      signal.throwIfAborted();
      const sceneDir = path.join(dir, scene.id);
      await fs.mkdir(sceneDir, { recursive: true });
      const audio = await narrate(scene, project.characters.find(c => c.id === scene.characterId), audioMode, sceneDir, signal, providerConfig);
      if (scene.duration !== undefined && audio.duration > scene.duration) throw new Error(`Narration exceeds the ${scene.duration}s budget for ${scene.title}. Shorten the script or increase the scene duration.`);
      audios.set(scene.id, audio);
    }
    browser = await chromium.launch({ headless: true });
    closeOnAbort = () => { void browser.close(); };
    signal.addEventListener('abort', closeOnAbort, { once: true });
    const sessions = new Map();
    const portraits = new Map();
    const artist = await browser.newPage({ viewport: { width: 96, height: 96 } });
    for (const character of project.characters) {
      await artist.setContent(`<style>body{margin:0}svg{width:96px;height:96px}</style>${portrait(character.portrait, character.colour)}`);
      const image = path.join(dir, `${character.id}-portrait.png`);
      await artist.screenshot({ path: image, omitBackground: true });
      portraits.set(character.id, image);
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-GB', reducedMotion: applicationProfile(project).reducedMotion ?? 'reduce' });
      const base = await prepareSession(context, character, project, { mode, origin, runId: job.id, signal, update });
      sessions.set(character.id, { context, base, tabs: new Map() });
    }
    await artist.setViewportSize({ width: 64, height: 64 });
    const pointerFile = path.join(dir, 'pointer.png');
    const clickFile = path.join(dir, 'click.png');
    for (const [svg, file] of [[POINTER_SVG, pointerFile], [CLICK_SVG, clickFile]]) {
      await artist.setContent(`<style>body{margin:0}</style>${svg}`);
      await artist.screenshot({ path: file, omitBackground: true });
    }
    await artist.close();
    const clips = [];
    const cues = [];
    let offset = 0;
    for (const [index, scene] of project.scenes.entries()) {
      signal.throwIfAborted();
      job.sceneIndex = index;
      const character = project.characters.find(c => c.id === scene.characterId);
      const session = sessions.get(character.id);
      const sceneDir = path.join(dir, scene.id);
      update('recording', `${index + 1}/${project.scenes.length} · ${character.name} · ${scene.title}`);
      let page = session.tabs.get(scene.tab);
      if (!page) {
        page = await session.context.newPage();
        page.setDefaultTimeout(15_000);
        session.tabs.set(scene.tab, page);
      }
      await page.bringToFront();
      const pageErrors = [];
      const onError = error => pageErrors.push(error.message);
      page.on('pageerror', onError);
      // Editorial establishing shots are prepared through the same real UI actions.
      // Setup is outside the shot; it never masquerades as an on-screen interaction.
      const setupEvents = [];
      for (const step of scene.setupSteps ?? []) {
        signal.throwIfAborted();
        const outcome = await perform(page, step, session.base);
        setupEvents.push({ action: step.action, target: step.target, outcome });
        if (step.pauseAfter) await delay(step.pauseAfter * 1000, undefined, { signal });
      }
      if (scene.setupSteps?.length) await delay(500, undefined, { signal });
      const steps = [...scene.steps];
      if (steps[0].action === 'goto') await perform(page, steps.shift(), session.base);
      if (page.url() === 'about:blank') throw new Error(`The first scene for tab “${scene.tab}” needs a navigation step.`);
      const frames = [];
      let capturing = true;
      let captureError;
      const start = performance.now();
      const clock = () => (performance.now() - start) / 1000;
      const initial = page.studioPointer ?? { x: 100, y: 100 };
      const motion = { initial: { ...initial }, position: { ...initial }, moves: [], clicks: [] };
      const events = [];
      async function frame() {
        signal.throwIfAborted();
        const time = frames.length ? (performance.now() - start) / 1000 : 0;
        const name = `frame-${String(frames.length).padStart(5, '0')}.jpg`;
        await page.screenshot({ path: path.join(sceneDir, name), type: 'jpeg', quality: 82 });
        frames.push({ name, time });
      }
      await frame();
      const capture = (async () => {
        while (capturing && !signal.aborted) {
          await delay(65, undefined, { signal });
          if (capturing) await frame();
        }
      })().catch(error => { captureError = error; });
      try {
        await delay(scene.duration === undefined ? 2000 : 200, undefined, { signal });
        for (const step of steps) {
          signal.throwIfAborted();
          const cueTime = (step.cue ?? 0) * audios.get(scene.id).duration;
          if (cueTime > clock()) await delay((cueTime - clock()) * 1000, undefined, { signal });
          const event = { action: step.action, target: step.target, start: clock() };
          const outcome = await perform(page, step, session.base, { motion, clock, signal });
          if (outcome) event.outcome = outcome;
          event.end = clock();
          events.push(event);
          await delay((step.pauseAfter ?? (scene.duration !== undefined ? 0 : step.action === 'assert' ? 0.75 : 2.5)) * 1000, undefined, { signal });
        }
        const elapsed = clock();
        if (scene.duration !== undefined && elapsed > scene.duration - .25) throw new Error(`Actions exceed the ${scene.duration}s budget for ${scene.title}. No completed video published.`);
        const wait = scene.duration !== undefined ? (scene.duration - elapsed) * 1000 : Math.max(3000, audios.get(scene.id).duration * 1000 - (performance.now() - start) + 1800);
        await delay(wait, undefined, { signal });
        if (pageErrors.length) throw new Error(`Application error in ${scene.title}: ${pageErrors[0]}`);
      } finally {
        capturing = false;
        await capture;
        page.off('pageerror', onError);
      }
      if (captureError) throw captureError;
      const duration = scene.duration ?? (performance.now() - start) / 1000;
      page.studioPointer = motion.position;
      update('rendering', `Rendering ${scene.title}. Outcome assertion passed.`);
      const rendered = await renderScene({ dir: sceneDir, scene, character, audio: audios.get(scene.id), frames, duration, portraitFile: portraits.get(character.id), rehearsal: mode === 'rehearsal', signal, motion, pointerFile, clickFile, chapter: { index: index + 1, count: project.scenes.length, app: applicationProfile(project).apps.find(a => a.value === character.app).label, tab: scene.tab } });
      cues.push(...rendered.cues.map(c => ({ ...c, start: c.start + offset, end: c.end + offset, text: `${character.name}: ${c.text}` })));
      offset += rendered.duration;
      clips.push({ id: scene.id, title: scene.title, characterName: character.name, characterId: character.id, tab: scene.tab, duration: rendered.duration, assertionsPassed: true });
      await fs.writeFile(path.join(sceneDir, 'capture.json'), JSON.stringify({ frames, duration, motion, events, setupEvents }, null, 2));
      // Raw frames can be large; keep video and timing evidence, not thousands of images.
      await Promise.all(frames.map(f => fs.unlink(path.join(sceneDir, f.name))));
      await persist();
    }
    update('assembling', 'Joining scenes and writing captions and transcript.');
    const media = await assemble(dir, clips, signal);
    await fs.writeFile(path.join(dir, 'captions.vtt'), subtitleFile(cues));
    await fs.writeFile(path.join(dir, 'captions.srt'), subtitleFile(cues, 'srt'));
    await fs.writeFile(path.join(dir, 'transcript.txt'), `${mode === 'rehearsal' ? 'REHEARSAL — simulated screens, not SRS evidence.\n\n' : ''}${project.title}\n${project.scope}\n\n` + project.scenes.map(s => `${s.title}\n${project.characters.find(c => c.id === s.characterId).name}: ${s.narration}`).join('\n\n'));
    job.media = media;
    job.clips = clips;
    job.status = 'complete';
    update('complete', `${mode === 'rehearsal' ? 'Rehearsal' : 'Live demo'} ready: ${Math.round(media.duration)} seconds, ${clips.length} verified scenes.`);
  } catch (error) {
    job.status = signal.aborted ? 'cancelled' : 'failed';
    update(job.status, signal.aborted ? 'Recording cancelled. No completed video published.' : error.message);
  } finally {
    if (closeOnAbort) signal.removeEventListener('abort', closeOnAbort);
    await browser?.close();
    await persist();
    onChange();
  }
}
