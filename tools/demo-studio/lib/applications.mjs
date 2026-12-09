// Application-specific routing/authentication stays outside the recording engine.
const profiles = {
  srs: {
    id: 'srs', label: 'Revelation SRS', referencePattern: /^AJ-\d{2}$/,
    apps: [{ value: 'portal', label: 'Student portal', env: 'DEMO_STUDIO_PORTAL_URL', origin: 'http://localhost:5174', authentication: 'keycloak' },
      { value: 'admin', label: 'Staff console', env: 'DEMO_STUDIO_ADMIN_URL', origin: 'http://localhost:5173', authentication: 'keycloak' }],
    modes: [{ value: 'rehearsal', label: 'Rehearsal · simulated screens' }, { value: 'live', label: 'Live · local Revelation SRS' }],
    liveHint: 'Live mode signs in to the local SRS and performs the storyboard’s actions on prepared synthetic data. It never resets the scenario. Configure demo passwords in the server environment first.',
    libraryLabel: 'Academic journeys', starterLabel: 'Load module-registration starter',
    startPath: '/dashboard', startTarget: { by: 'role', role: 'heading', name: 'Dashboard' },
  },
  modeller: {
    id: 'modeller', label: 'Revelation Modeller', referencePattern: /^RM-\d{2}$/,
    apps: [{ value: 'modeller', label: 'Revelation Modeller', env: 'DEMO_STUDIO_MODELLER_URL', origin: 'http://127.0.0.1:8765', authentication: 'none' }],
    modes: [{ value: 'live', label: 'Live · local Revelation Modeller' }],
    liveHint: 'Records the actual local editor in a fresh private browser context. Synthetic models only; no sign-in or existing browser storage is used.',
    libraryLabel: 'Tutorial recipes', starterLabel: 'Load configured tutorial recipe',
    startPath: '/index.html', startTarget: { by: 'role', role: 'textbox', name: 'Model title' },
    blockExternalRequests: true, reducedMotion: 'no-preference',
  },
};
export function applicationProfile(project) {
  const profile = profiles[project.applicationProfile ?? 'srs'];
  if (!profile) throw new Error('Unknown application profile.');
  return profile;
}
export function publicApplicationProfile(project) {
  const { referencePattern, ...profile } = applicationProfile(project);
  return profile;
}
export function validateRecordingMode(project, mode) {
  const profile = applicationProfile(project);
  if (!profile.modes.some(m => m.value === mode)) throw new Error(`${profile.label} does not support ${mode} recording.`);
  if (mode === 'live') for (const c of project.characters) {
    const app = profile.apps.find(a => a.value === c.app);
    if (!app) throw new Error('Character application does not belong to this profile.');
    localAppUrl(process.env[app.env] ?? app.origin);
    if (app.authentication === 'keycloak' && !(process.env[`DEMO_STUDIO_PASSWORD_${c.id.toUpperCase().replaceAll('-', '_')}`] ?? process.env.DEMO_STUDIO_PASSWORD)) throw new Error('Set demo password environment variables before recording live.');
  }
}
export function localAppUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Live application URLs must be local origins, such as http://localhost:5174.');
  }
  return url.origin;
}
async function login(context, character, base, signal) {
  const password = process.env[`DEMO_STUDIO_PASSWORD_${character.id.toUpperCase().replaceAll('-', '_')}`] ?? process.env.DEMO_STUDIO_PASSWORD;
  if (!password) throw new Error(`Set DEMO_STUDIO_PASSWORD or DEMO_STUDIO_PASSWORD_${character.id.toUpperCase().replaceAll('-', '_')} for live sign-in.`);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(`${base}/login`);
  await page.getByRole('button', { name: /sign in with institutional account/i }).click();
  await page.locator('#username').fill(character.username);
  await page.locator('#password').fill(password);
  signal.throwIfAborted();
  await page.locator('#kc-login').click();
  await page.waitForURL(url => url.origin === base && !url.pathname.includes('login'), { timeout: 30_000 });
  await page.close(); // Login, passwords and cookies are never recorded or exported.
}

export async function prepareSession(context, character, project, { mode, origin, runId, signal, update = () => {} }) {
  const profile = applicationProfile(project);
  const app = profile.apps.find(a => a.value === character.app);
  const base = mode === 'rehearsal' ? `${origin}/rehearsal/${runId}/${character.app}` : localAppUrl(process.env[app.env] ?? app.origin);
  if (profile.blockExternalRequests) await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['http:', 'https:'].includes(url.protocol) && url.origin !== base ? route.abort() : route.continue();
  });
  if (mode === 'rehearsal') await context.addCookies([{ name: 'studio-character', value: character.id, url: origin }]);
  else if (app.authentication === 'keycloak') {
    update('sign-in', `Signing in ${character.name} to ${character.app}.`);
    await login(context, character, base, signal);
  }
  return base;
}
