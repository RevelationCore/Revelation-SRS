import { publicApplicationProfile, validateRecordingMode } from './lib/applications.mjs';
import { deliveryConfig } from './lib/delivery.mjs';
import { providerConfig, publicProvider, saveProvider, elevenVoices } from './lib/provider-settings.mjs';
import { createPreviewer, validatePreview } from './lib/preview.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { HOME, DATA, catalogue, loadProject, saveProject, assertRecordable, ROOT } from './lib/model.mjs';
import { audioOptions } from './lib/audio.mjs';
import { recordRun } from './lib/recorder.mjs';
import { rehearsalHtml, REHEARSAL_MODULE_CODES } from './lib/rehearsal.mjs';

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.vtt': 'text/vtt', '.srt': 'text/plain', '.txt': 'text/plain', '.md': 'text/plain; charset=utf-8' };
const runIdPattern = /^[a-f\d-]{36}$/;
async function body(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 256_000) throw new Error('Request too large.');
  }
  return JSON.parse(text);
}
async function serveFile(req, res, filename) {
  const stat = await fs.stat(filename);
  res.setHeader('Content-Type', types[path.extname(filename)] ?? 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.url.includes('/artifacts/')) res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.headers.range) {
    const m = req.headers.range.match(/^bytes=(\d+)-(\d*)$/);
    if (!m) { res.writeHead(416); res.end(); return; }
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) { res.writeHead(416); res.end(); return; }
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    createReadStream(filename, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    createReadStream(filename).pipe(res);
  }
}
export async function createStudio({ port = 4318, runner = recordRun, dataDir = DATA, providerDataDir = dataDir, starterProject, catalogueEntries, previewer } = {}) {
  const preview = previewer ?? createPreviewer(dataDir, { providerDataDir });
  const previewControllers = new Set();
  const token = randomBytes(24).toString('hex');
  const jobs = new Map();
  const controllers = new Map();
  const rehearsals = new Map();
  let origin;
  const server = http.createServer(async (req, res) => {
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
    try {
      // Bind to loopback and reject foreign Host/Origin headers, including DNS rebinding.
      if (req.headers.host !== new URL(origin).host) return json(403, { error: 'Use the studio’s local URL.' });
      if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Cross-origin requests are not allowed.' });
      const url = new URL(req.url, origin);
      const pathname = decodeURIComponent(url.pathname);
      if (req.method === 'GET' && pathname === '/api/bootstrap') {
        const project = await loadProject(dataDir, starterProject);
        return json(200, { token, project, application: publicApplicationProfile(project), catalogue: catalogueEntries ?? await catalogue(), audio: await audioOptions(await providerConfig(providerDataDir)), providerSettings: publicProvider(await providerConfig(providerDataDir)) });
      }
      if (req.method === 'GET' && pathname === '/api/starter') return json(200, starterProject ?? JSON.parse(await fs.readFile(path.join(HOME, 'recipes/module-registration.json'), 'utf8')));
      if (pathname.startsWith('/api/') && req.method !== 'GET' && req.headers['x-studio-token'] !== token) return json(403, { error: 'Refresh the studio before making changes.' });
      if (req.method === 'PUT' && pathname === '/api/provider-settings') {
        const settings = await saveProvider(providerDataDir, await body(req));
        return json(200, { providerSettings: settings, audio: await audioOptions(await providerConfig(providerDataDir)) });
      }
      if (req.method === 'POST' && pathname === '/api/provider-voices') return json(200, { voices: await elevenVoices(await providerConfig(providerDataDir)) });
      if (req.method === 'POST' && pathname === '/api/voice-preview') {
        const request = await body(req);
        validatePreview(request, await providerConfig(providerDataDir));
        if (previewControllers.size >= 2) return json(429, { error: 'Two voice previews are already generating. Please wait.' });
        const controller = new AbortController();
        previewControllers.add(controller);
        const disconnect = () => { if (!res.writableEnded) controller.abort(); };
        res.on('close', disconnect);
        try {
          const result = await preview(request, AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]));
          return json(200, { ...result, url: `/previews/${result.id}.mp3` });
        } finally { previewControllers.delete(controller); res.off('close', disconnect); }
      }
      const previewFile = pathname.match(/^\/previews\/([a-f\d]{64})\.mp3$/);
      if (req.method === 'GET' && previewFile) return await serveFile(req, res, path.join(dataDir, 'previews', `${previewFile[1]}.mp3`));
      if (req.method === 'PUT' && pathname === '/api/project') {
        await saveProject(await body(req), dataDir); return json(200, { saved: true });
      }
      if (req.method === 'POST' && pathname === '/api/runs') {
        if ([...jobs.values()].some(j => j.status === 'running')) return json(409, { error: 'A recording is already running.' });
        const { project, mode, audioMode } = await body(req);
        assertRecordable(project);
        validateRecordingMode(project, mode);
        if (!['rehearsal', 'live'].includes(mode) || !['local', 'provider', 'silent'].includes(audioMode)) throw new Error('Choose recording and narration modes.');
        const config = await providerConfig(providerDataDir);
        const audio = await audioOptions(config);
        if (audioMode === 'local' && !audio.local) throw new Error('Local narration is unavailable on this machine. Use provider narration or explicit silent preview.');
        if (audioMode === 'provider' && !audio.provider) throw new Error('Save a key in Provider settings before using provider narration.');
        if (audioMode !== 'silent') for (const character of project.characters) deliveryConfig(character, audioMode, config.provider);
        const job = { id: randomUUID(), title: project.title, journeyId: project.journeyId, mode, audioMode, status: 'running', phase: 'queued', sceneIndex: 0, sceneCount: project.scenes.length, createdAt: new Date().toISOString(), log: [] };
        const controller = new AbortController();
        jobs.set(job.id, job); controllers.set(job.id, controller);
        rehearsals.set(job.id, { project, state: 'empty' });
        // Project and credentials cannot change underneath an active run.
        void runner(job, structuredClone(project), { origin, mode, audioMode, dataDir, providerConfig: config, signal: controller.signal }).catch(error => {
          job.status = 'failed'; job.phase = 'failed'; job.log.push({ at: new Date().toISOString(), message: error.message });
        }).finally(() => { controllers.delete(job.id); rehearsals.delete(job.id); });
        return json(202, job);
      }
      if (req.method === 'POST' && /^\/api\/runs\/[^/]+\/cancel$/.test(pathname)) {
        const id = pathname.split('/')[3];
        const controller = controllers.get(id);
        if (!controller) return json(404, { error: 'No active recording found.' });
        controller.abort(); return json(200, { cancelling: true });
      }
      if (req.method === 'GET' && pathname === '/api/runs') {
        const history = new Map(jobs);
        const folders = await fs.readdir(path.join(dataDir, 'runs')).catch(() => []);
        for (const id of folders.filter(id => runIdPattern.test(id))) {
          if (history.has(id)) continue;
          try {
            const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'runs', id, 'run.json'), 'utf8'));
            if (saved.clips && saved.project) saved.clips = saved.clips.map(clip => ({ ...clip, title: clip.title ?? saved.project.scenes.find(s => s.id === clip.id)?.title ?? clip.id }));
            delete saved.project;
            if (saved.status === 'running') { saved.status = 'failed'; saved.phase = 'interrupted'; saved.log.push({ at: new Date().toISOString(), message: 'Studio stopped before this recording completed.' }); }
            history.set(id, saved);
          } catch { /* An incomplete run directory has no published result. */ }
        }
        return json(200, [...history.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      }
      const artifact = pathname.match(/^\/artifacts\/([a-f\d-]{36})\/(demo\.mp4|captions\.vtt|captions\.srt|transcript\.txt)$/);
      if (req.method === 'GET' && artifact) {
        const job = jobs.get(artifact[1]) ?? JSON.parse(await fs.readFile(path.join(dataDir, 'runs', artifact[1], 'run.json'), 'utf8'));
        if (job.status !== 'complete') return json(409, { error: 'This recording did not complete.' });
        return await serveFile(req, res, path.join(dataDir, 'runs', artifact[1], artifact[2]));
      }
      const rehearsal = pathname.match(/^\/rehearsal\/([a-f\d-]{36})\/(portal|admin)(\/.*)$/);
      if (rehearsal) {
        const [, id, app, route] = rehearsal;
        const run = rehearsals.get(id);
        if (!run) return json(404, { error: 'Rehearsal not running.' });
        const actorId = req.headers.cookie?.match(/(?:^|;\s*)studio-character=([^;]+)/)?.[1];
        const actor = run.project.characters.find(c => c.id === actorId && c.app === app);
        if (!actor) return json(403, { error: 'Wrong character session.' });
        if (req.method === 'POST' && route === '/state') {
          if (req.headers['x-studio-rehearsal'] !== '1') return json(403, { error: 'Rehearsal header required.' });
          const { action, moduleCode = 'CS101' } = await body(req);
          if (action === 'request' && app === 'portal' && run.state === 'empty' && REHEARSAL_MODULE_CODES.includes(moduleCode)) { run.state = 'pending'; run.moduleCode = moduleCode; }
          else if (action === 'approve' && app === 'admin' && run.state === 'pending') run.state = 'approved';
          else return json(409, { error: 'Invalid rehearsal transition.' });
          return json(200, { state: run.state });
        }
        if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(rehearsalHtml({ runId: id, app, pathname: route, ...run })); return; }
      }
      const narrative = pathname.match(/^\/narratives\/(aj-\d{2}-[a-z0-9-]+\.md)$/);
      if (req.method === 'GET' && narrative) return await serveFile(req, res, path.join(ROOT, 'docs/product/academic-journeys', narrative[1]));
      const publicFile = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css', '/portraits.mjs': '../lib/portraits.mjs' }[pathname];
      if (req.method === 'GET' && publicFile) {
        if (pathname === '/portraits.mjs') res.setHeader('Content-Type', 'text/javascript');
        return await serveFile(req, res, path.join(HOME, 'public', publicFile));
      }
      return json(404, { error: 'Not found.' });
    } catch (error) { if (!res.headersSent) json(error.code === 'ENOENT' ? 404 : 400, { error: error.message }); else res.destroy(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { server, origin, close: async () => { for (const controller of previewControllers) controller.abort(); for (const controller of controllers.values()) controller.abort(); await new Promise(resolve => server.close(resolve)); } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const studio = await createStudio({ port: Number(process.env.DEMO_STUDIO_PORT ?? 4318) });
  console.log(`Demo Studio: ${studio.origin}`);
  process.on('SIGINT', async () => { await studio.close(); process.exit(0); });
  process.on('SIGTERM', async () => { await studio.close(); process.exit(0); });
}
