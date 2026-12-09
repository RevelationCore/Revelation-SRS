import { applicationProfile } from './applications.mjs';
import { validateDelivery } from './delivery.mjs';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const HOME = path.join(ROOT, 'tools/demo-studio');
export const DATA = path.join(HOME, '.data');
const text = (v, max = 500) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const id = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{0,49}$/.test(v);
export function validateProject(p) {
  const fail = (message) => { throw new Error(message); };
  const profile = applicationProfile(p ?? {});
  if (!p || p.version !== 1 || !id(p.id) || !text(p.title) || !profile.referencePattern.test(p.journeyId)) fail('A project needs version 1, an id, title and profile-specific reference id.');
  if (!text(p.scope, 3000)) fail('Describe the scope of this adaptation.');
  if (!Array.isArray(p.characters) || p.characters.length < 1 || p.characters.length > 8) fail('Choose between 1 and 8 characters.');
  const ids = new Set();
  for (const c of p.characters) {
    if (!id(c.id) || ids.has(c.id) || !text(c.name, 80) || !text(c.role, 100)) fail('Characters need unique ids, names and roles.');
    ids.add(c.id);
    validateDelivery(c);
    if (!['student', 'staff'].includes(c.portrait) || !/^#[\da-f]{6}$/i.test(c.colour)) fail('Choose a portrait and a six-digit colour.');
    if (!profile.apps.some(a => a.value === c.app) || (profile.apps.find(a => a.value === c.app)?.authentication !== 'none' && !text(c.username, 100))) fail('Choose the character application and demo username.');
    if (!text(c.voice, 80) || !text(c.providerVoice, 100)) fail('Each character needs local and provider voice names.');
  }
  if (!Array.isArray(p.scenes) || !p.scenes.length || p.scenes.length > 30) fail('Choose between 1 and 30 scenes.');
  const scenes = new Set();
  for (const s of p.scenes) {
    if (!id(s.id) || scenes.has(s.id) || !ids.has(s.characterId) || !id(s.tab) || !text(s.title, 120) || !text(s.narration, 2000)) fail('Scenes need unique ids, a character, tab, title and narration.');
    scenes.add(s.id);
    if (!['ready', 'planned'].includes(s.readiness)) fail('Set scene readiness to ready or planned.');
    if (!Array.isArray(s.steps) || !s.steps.length || s.steps.length > 40) fail('Each scene needs 1–40 steps.');
    if (s.steps.at(-1).action !== 'assert') fail(`Scene ${s.id} must end with an outcome assertion.`);
    if (s.showPointer !== undefined && typeof s.showPointer !== 'boolean') fail('Scene showPointer must be a boolean.');
    if (s.duration !== undefined && (!Number.isFinite(s.duration) || s.duration < 1 || s.duration > 120)) fail('Scene duration must be 1–120 seconds.');
    if (s.setupSteps !== undefined && (!Array.isArray(s.setupSteps) || s.setupSteps.length > 40 || (s.setupSteps.length && s.setupSteps.at(-1).action !== 'assert'))) fail('Scene setup needs at most 40 steps ending with an assertion.');
    for (const step of [...(s.setupSteps ?? []), ...s.steps]) {
      if (step.cue !== undefined && (!Number.isFinite(step.cue) || step.cue < 0 || step.cue > 1)) fail('Step cue must be between 0 and 1 of the narration.');
      if (step.pauseAfter !== undefined && (!Number.isFinite(step.pauseAfter) || step.pauseAfter < 0 || step.pauseAfter > 20)) fail('Step pause must be 0–20 seconds.');
      if (step.focus !== undefined && typeof step.focus !== 'boolean') fail('Step focus must be a boolean.');
      if (!['goto', 'reload', 'click', 'fill', 'select', 'press', 'drag', 'assert'].includes(step.action)) fail('Unsupported browser action.');
      if (step.typingDelay !== undefined && (step.action !== 'fill' || !Number.isFinite(step.typingDelay) || step.typingDelay < 0 || step.typingDelay > 250)) fail('Typing delay must be 0–250 milliseconds on a fill action.');
      if (step.action === 'drag') {
        if (step.duration !== undefined && (!Number.isFinite(step.duration) || step.duration < .5 || step.duration > 10)) fail('Drag duration must be 0.5–10 seconds.');
        if (step.position !== undefined && (!step.position || !['x', 'y'].every(k => Number.isFinite(step.position[k]) && step.position[k] >= 0 && step.position[k] <= 1))) fail('Drag position must be normalized x/y coordinates from 0 to 1.');
        // Validate the destination with the same accessible-target rules.
        const destination = { ...step, action: 'assert', target: step.destination };
        validateProject({ ...p, scenes: [{ ...s, setupSteps: [], steps: [destination] }] });
      }
      if (step.attribute !== undefined && (step.action !== 'assert' || step.state === 'hidden' || !['d', 'transform', 'aria-checked', 'aria-expanded'].includes(step.attribute))) fail('Unsupported observed attribute.');
      if (step.rememberAs !== undefined && (!step.attribute || !id(step.rememberAs))) fail('An observation needs an attribute and a valid name.');
      if (step.differsFrom !== undefined && (!step.attribute || !id(step.differsFrom))) fail('A changed-value assertion needs an attribute and a valid observation name.');
      if (step.action === 'press' && (!['Enter', 'Escape', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(step.key) || (step.repeat !== undefined && (!Number.isInteger(step.repeat) || step.repeat < 1 || step.repeat > 20)))) fail('Press needs a supported key and repeat count from 1 to 20.');
      if (step.action === 'goto') {
        if (!text(step.path, 1000) || !step.path.startsWith('/') || step.path.startsWith('//') || step.path.includes('\\')) fail('Navigation must use an application-relative path.');
      } else if (step.action !== 'reload') {
        const target = step.target;
        if (!target || !['role', 'label', 'text'].includes(target.by) || !text(target.name, 300)) fail('Steps need an accessible role, label or text target.');
        if (target.by === 'role' && !['button', 'heading', 'link', 'row', 'alert', 'status', 'textbox', 'combobox', 'tab', 'tabpanel', 'menuitem', 'menuitemradio', 'region', 'img', 'separator', 'menu', 'toolbar', 'dialog'].includes(target.role)) fail('Unsupported target role.');
        if (target.pressed !== undefined && (target.by !== 'role' || target.role !== 'button' || typeof target.pressed !== 'boolean')) fail('Pressed state requires a button target and a boolean.');
        if (target.exact !== undefined && typeof target.exact !== 'boolean') fail('Exact matching must be boolean.');
        if (target.within !== undefined && (!['region', 'tabpanel', 'dialog', 'menu', 'toolbar'].includes(target.within.role) || !text(target.within.name, 300))) fail('Scope needs a named accessible container.');
        if (step.action === 'assert' && step.value !== undefined && !text(step.value, 1000)) fail('Expected value must be text.');
        if (step.state === 'attached' && step.focus) fail('Only visible assertions can focus the pointer.');
        if (step.state !== undefined && !['visible', 'hidden', 'attached'].includes(step.state)) fail('Unsupported assertion state.');
        if (target.rowText !== undefined && (!target.withinText || !text(target.rowText, 300))) fail('Additional row text needs a row scope.');
        if (target.hasText !== undefined && !text(target.hasText, 300)) fail('Text filter must be nonempty.');
        if (target.withinText !== undefined && !text(target.withinText, 300)) fail('Row scope must be nonempty text.');
        if (['fill', 'select'].includes(step.action) && !text(step.value, 1000)) fail('Fill/select needs a value.');
      }
    }
  }
  return p;
}
export function assertRecordable(p) {
  validateProject(p);
  const planned = p.scenes.filter(s => s.readiness !== 'ready');
  if (planned.length) throw new Error(`Scenes are still planned: ${planned.map(s => s.title).join(', ')}.`);
}
export async function catalogue() {
  const dir = path.join(ROOT, 'docs/product/academic-journeys');
  const files = (await fs.readdir(dir)).filter(f => /^aj-\d{2}-.*\.md$/.test(f)).sort();
  return Promise.all(files.map(async file => {
    const content = await fs.readFile(path.join(dir, file), 'utf8');
    return { id: file.slice(0, 5).toUpperCase(), title: content.split('\n')[0].replace(/^# /, ''), file, status: 'Narrative specification' };
  }));
}
export async function loadProject(dataDir = DATA, starterProject) {
  try { return validateProject(JSON.parse(await fs.readFile(path.join(dataDir, 'project.json'), 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return validateProject(starterProject ? structuredClone(starterProject) : JSON.parse(await fs.readFile(path.join(HOME, 'recipes/module-registration.json'), 'utf8')));
}
export async function saveProject(project, dataDir = DATA) {
  validateProject(project);
  await fs.mkdir(dataDir, { recursive: true });
  const temporary = path.join(dataDir, `project-${randomUUID()}.tmp`);
  await fs.writeFile(temporary, JSON.stringify(project, null, 2));
  await fs.rename(temporary, path.join(dataDir, 'project.json'));
}
export const escapeHtml = (v) => String(v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
