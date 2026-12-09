import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStudio } from '../server.mjs';

test('local API protects writes and recording lifecycle, and isolates character sessions', async () => {
  let release;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-test-'));
  const studio = await createStudio({ dataDir, port: 0, runner: async (job, _project, { signal }) => {
    await new Promise(resolve => { release = resolve; signal.addEventListener('abort', resolve, { once: true }); });
    job.status = 'cancelled';
  } });
  try {
    const bootstrap = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    assert.equal(bootstrap.catalogue.length, 40);
    const request = { project: bootstrap.project, mode: 'rehearsal', audioMode: 'silent' };
    const headers = { 'Content-Type': 'application/json', 'X-Studio-Token': bootstrap.token };
    assert.equal((await fetch(`${studio.origin}/api/runs`, { method: 'POST', body: JSON.stringify(request) })).status, 403);
    assert.equal((await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers: { ...headers, Origin: 'https://untrusted.example' }, body: JSON.stringify(request) })).status, 403);
    const hostileHostStatus = await new Promise((resolve, reject) => {
      const req = http.get(`${studio.origin}/api/bootstrap`, { headers: { Host: 'untrusted.example' } }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
    });
    assert.equal(hostileHostStatus, 403);
    const started = await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers, body: JSON.stringify(request) });
    assert.equal(started.status, 202);
    const job = await started.json();
    assert.equal((await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers, body: JSON.stringify(request) })).status, 409);
    assert.equal((await fetch(`${studio.origin}/artifacts/${job.id}/demo.mp4`)).status, 409);
    const base = `${studio.origin}/rehearsal/${job.id}`;
    assert.equal((await fetch(`${base}/admin/module-registration-requests`, { headers: { Cookie: 'studio-character=alice' } })).status, 403);
    const student = { Cookie: 'studio-character=alice', 'X-Studio-Rehearsal': '1', 'Content-Type': 'application/json' };
    const staff = { ...student, Cookie: 'studio-character=registry' };
    assert.equal((await fetch(`${base}/portal/state`, { method: 'POST', headers: student, body: '{"action":"approve"}' })).status, 409);
    assert.equal((await fetch(`${base}/portal/state`, { method: 'POST', headers: student, body: '{"action":"request"}' })).status, 200);
    assert.equal((await fetch(`${base}/admin/state`, { method: 'POST', headers: staff, body: '{"action":"approve"}' })).status, 200);
    const final = await fetch(`${base}/portal/modules`, { headers: student }).then(r => r.text());
    assert.match(final, /Registered/);
    assert.match(final, /REHEARSAL/);
    assert.equal((await fetch(`${studio.origin}/api/runs/${job.id}/cancel`, { method: 'POST', headers, body: '{}' })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 10));
    const runs = await fetch(`${studio.origin}/api/runs`).then(r => r.json());
    assert.equal(runs.find(r => r.id === job.id).status, 'cancelled');
  } finally { release?.(); await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('project saves survive a restart without changing the source recipe', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-save-'));
  let studio = await createStudio({ port: 0, dataDir });
  try {
    let bootstrap = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    bootstrap.project.title = 'My saved storyboard';
    Object.assign(bootstrap.project.characters[0], { deliveryStyle: 'calm', deliverySpeed: .85, deliveryInstructions: 'A warm British-English voice.' });
    const response = await fetch(`${studio.origin}/api/project`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': bootstrap.token }, body: JSON.stringify(bootstrap.project) });
    assert.equal(response.status, 200);
    await studio.close();
    studio = await createStudio({ port: 0, dataDir });
    bootstrap = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    assert.equal(bootstrap.project.title, 'My saved storyboard');
    assert.equal(bootstrap.project.characters[0].deliveryStyle, 'calm');
    assert.equal(bootstrap.project.characters[0].deliverySpeed, .85);
    assert.equal(bootstrap.project.characters[0].deliveryInstructions, 'A warm British-English voice.');
    const starter = await fetch(`${studio.origin}/api/starter`).then(r => r.json());
    assert.notEqual(starter.title, bootstrap.project.title);
  } finally { await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('a real failed browser assertion cannot publish a successful video', { timeout: 30_000 }, async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-studio-failure-'));
  const studio = await createStudio({ port: 0, dataDir });
  try {
    const { token, project } = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    project.characters = [project.characters[0]];
    project.scenes = [project.scenes[0]];
    project.scenes[0].narration = 'This scene must fail.';
    project.scenes[0].steps = [{ action: 'goto', path: '/modules/add' }, { action: 'assert', target: { by: 'role', role: 'row', name: 'A module that does not exist' } }];
    const started = await fetch(`${studio.origin}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token }, body: JSON.stringify({ project, mode: 'rehearsal', audioMode: 'silent' }) });
    assert.equal(started.status, 202);
    const { id } = await started.json();
    let result;
    for (let i = 0; i < 100; i++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      result = (await fetch(`${studio.origin}/api/runs`).then(r => r.json())).find(r => r.id === id);
      if (result.status !== 'running') break;
    }
    assert.equal(result.status, 'failed');
    assert.match(result.log.at(-1).message, /visible|locator|expect/i);
    assert.equal((await fetch(`${studio.origin}/artifacts/${id}/demo.mp4`)).status, 409);
  } finally { await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('preview endpoint protects requests, validates input and returns playable audio', async () => {
  const { writeSilentWav } = await import('../../../tutorials/scripts/lib/silent-wav.mjs');
  const { encode } = await import('../lib/render.mjs');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-preview-api-'));
  let received;
  const id = 'a'.repeat(64);
  await fs.mkdir(path.join(dataDir, 'previews'));
  await writeSilentWav(path.join(dataDir, 'sample.wav'), .25);
  await encode(['-i', 'sample.wav', '-c:a', 'libmp3lame', `previews/${id}.mp3`], dataDir, new AbortController().signal);
  const studio = await createStudio({ port: 0, dataDir, previewer: async request => { received = request; return { id, cached: false, duration: .25, characters: request.text.length }; } });
  try {
    const { token, project } = await fetch(`${studio.origin}/api/bootstrap`).then(r => r.json());
    const request = { character: { ...project.characters[0], deliveryStyle: 'calm', deliverySpeed: .85 }, text: 'Welcome.', mode: 'local' };
    assert.equal((await fetch(`${studio.origin}/api/voice-preview`, { method: 'POST', body: JSON.stringify(request) })).status, 403);
    const headers = { 'Content-Type': 'application/json', 'X-Studio-Token': token };
    assert.equal((await fetch(`${studio.origin}/api/voice-preview`, { method: 'POST', headers, body: JSON.stringify({ ...request, text: '' }) })).status, 400);
    const response = await fetch(`${studio.origin}/api/voice-preview`, { method: 'POST', headers, body: JSON.stringify(request) });
    assert.equal(response.status, 200); assert.deepEqual(received, request);
    const result = await response.json();
    const audio = await fetch(studio.origin + result.url, { headers: { Range: 'bytes=0-15' } });
    assert.equal(audio.status, 206); assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal((await audio.arrayBuffer()).byteLength, 16);
  } finally { await studio.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
});
