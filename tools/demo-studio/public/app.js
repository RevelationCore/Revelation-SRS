import { portrait } from '/portraits.mjs';

const h = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const view = document.querySelector('#view');
let project, catalogue, audio, token, providerSettings, application;
const appLabel = id => application.apps.find(a => a.value === id)?.label ?? id;
let providerVoices = [];
const voicePreviews = new Map();
let page = 'storyboard', selected = 0, runs = [], lastRuns = '', mode = 'rehearsal', audioMode = 'silent', dirty = false;
const names = { settings: 'Provider settings', storyboard: 'Storyboard', cast: 'Cast & voices', library: 'Academic journeys', recordings: 'Recordings' };
function notice(message) { document.querySelector('#notice').textContent = message; }
function error(message) { const el = document.querySelector('#error'); el.textContent = message; el.hidden = !message; }
async function api(url, method = 'GET', value) {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token ?? '' }, ...(value !== undefined ? { body: JSON.stringify(value) } : {}) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Request failed.');
  return body;
}
function options(list, chosen) { return list.map(v => `<option value="${h(v.value ?? v)}" ${(v.value ?? v) === chosen ? 'selected' : ''}>${h(v.label ?? v)}</option>`).join(''); }
let fieldSequence = 0;
function field(label, input, help = '') {
  const id = input.match(/ id="([^"]+)"/)?.[1] ?? `field-${++fieldSequence}`;
  const control = input.replace(/<(input|select|textarea)\b/, (tag) => `${tag}${input.includes(`id="${id}"`) ? '' : ` id="${id}"`}${help ? ` aria-describedby="${id}-hint"` : ''}`);
  return `<div class="field"><label for="${id}">${h(label)}</label>${control}${help ? `<small id="${id}-hint">${h(help)}</small>` : ''}</div>`;
}
function heading(kicker, title, description, actions = '') { return `<div class="page-heading"><div><span class="eyebrow">${h(kicker)}</span><h1>${h(title)}</h1><p class="muted">${h(description)}</p></div><div class="actions">${actions}</div></div>`; }
function render() {
  document.querySelector('#breadcrumb').textContent = `Workspace / ${names[page]}`;
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-current', button.dataset.view === page ? 'page' : 'false'));
  if (page === 'storyboard') renderStoryboard();
  if (page === 'settings') renderSettings();
  if (page === 'cast') renderCast();
  if (page === 'library') renderLibrary();
  if (page === 'recordings') renderRecordings();
}
function navigate(next) { page = next; error(''); render(); }
function renderStoryboard() {
  const s = project.scenes[selected];
  const c = project.characters.find(c => c.id === s.characterId);
  const ready = project.scenes.every(s => s.readiness === 'ready');
  const busy = runs.some(r => r.status === 'running');
  view.innerHTML = heading('THE DIRECTOR’S DESK', 'Every journey has a story.', 'Bring the people, decisions and outcomes into view.', '<button class="button" id="save">Save storyboard</button>') +
  `<div class="project-bar"><span class="pill">${h(project.journeyId)}</span><strong>${h(project.title)}</strong><span class="meta">${project.scenes.length} scenes · ${project.characters.length} characters</span><span class="pill ${ready ? '' : 'amber'}">${ready ? 'Ready to record' : 'Storyboard in progress'}</span></div>
  <div class="studio-grid"><section class="panel" aria-label="Scene sequence"><div class="panel-header"><h2>Your scenes</h2><span class="muted">01 — ${String(project.scenes.length).padStart(2, '0')}</span></div><div class="scene-list">${project.scenes.map((s, i) => { const actor = project.characters.find(c => c.id === s.characterId); return `<button class="scene ${i === selected ? 'active' : ''}" data-scene="${i}" aria-pressed="${i === selected}"><span class="scene-index">${String(i + 1).padStart(2, '0')}</span>${portrait(actor.portrait, actor.colour)}<span><strong>${h(s.title)}</strong><small>${h(actor.name)} · ${h(appLabel(actor.app))}</small></span><span class="state ${s.readiness}" title="${h(s.readiness)}"></span></button>`; }).join('')}</div><button class="outline-add" id="add-scene">+ Add a scene</button><div class="scene-footer">Each scene follows a character and ends with a checked outcome. Tabs stay open between scenes.</div></section>
  <div><section class="preview" aria-label="Storyboard preview"><div class="preview-top"><span>STORYBOARD PREVIEW · NOT RECORDED FOOTAGE</span><span>${String(selected + 1).padStart(2, '0')} / ${project.scenes.length}</span></div><div class="browser-card"><div class="browser-tabs"><i></i><i></i><i></i><span>${h(appLabel(c.app))} / ${h(s.tab)}</span></div><div class="browser-content"><span class="eyebrow">${h(project.journeyId)} · ${h(c.role)}</span><h3>${h(s.title)}</h3><p>The recorder will open ${h(c.name)}’s session and follow this scene’s browser steps.</p><div class="placeholder-lines"><span>${s.steps.length} browser steps</span><span>Outcome assertion required ✓</span></div></div></div><div class="speaker">${portrait(c.portrait, c.colour)}<div><strong>${h(c.name)}</strong><small>${h(c.role)} · ${h(c.voice)}</small></div><div class="narration">“${h(s.narration.slice(0, 145))}${s.narration.length > 145 ? '…' : ''}”</div></div></section>
  <section class="panel"><div class="panel-body"><div class="section-title"><h2>Scene ${selected + 1} · Direction</h2><div class="actions"><button class="button small" id="move-up" aria-label="Move scene earlier" ${selected === 0 ? 'disabled' : ''}>↑</button><button class="button small" id="move-down" aria-label="Move scene later" ${selected === project.scenes.length - 1 ? 'disabled' : ''}>↓</button><button class="button small danger" id="remove-scene" ${project.scenes.length === 1 ? 'disabled' : ''}>Remove</button></div></div>
  ${field('Scene title', `<input data-scene-field="title" value="${h(s.title)}" maxlength="120">`)}
  <div class="fields">${field('Speaking character', `<select data-scene-field="characterId">${options(project.characters.map(c => ({ value: c.id, label: `${c.name} · ${c.role}` })), s.characterId)}</select>`)}${field('Browser tab', `<input data-scene-field="tab" value="${h(s.tab)}" pattern="[a-z][a-z0-9-]*">`, 'Reuse a tab name to return to the same page.')}</div>
  ${field('Narration', `<textarea data-scene-field="narration" maxlength="2000">${h(s.narration)}</textarea>`, 'Spoken in the character’s voice. Captions are generated from these words.')}
  ${s.duration !== undefined ? `<p class="hint">Fixed shot: ${h(s.duration)} seconds. Narration and actions must fit; overruns fail the recording.</p>` : ''}
  ${s.setupSteps?.length ? `<details><summary>Before this shot · ${s.setupSteps.length} preparation steps</summary><p class="hint">These actions establish the view before recording starts. Edit them in the source recipe.</p><pre class="code">${h(JSON.stringify(s.setupSteps, null, 2))}</pre></details>` : ''}
  ${field('Scene readiness', `<select data-scene-field="readiness">${options([{ value: 'ready', label: 'Ready — actions and outcome are defined' }, { value: 'planned', label: 'Planned — needs implementation or mapping' }], s.readiness)}</select>`)}
  <details><summary>Browser steps · advanced editor</summary><p class="hint">Use accessible roles, labels or text. Navigation paths are relative to the character’s app. The last step must assert an outcome.</p>${field('Browser steps (JSON)', `<textarea class="code" id="steps" spellcheck="false">${h(JSON.stringify(s.steps, null, 2))}</textarea>`)}<button class="button small" id="apply-steps">Apply steps</button></details>
  </div></section></div></div>
  <section class="record-bar" aria-label="Recording options">${field('Recording source', `<select id="mode">${options(application.modes, mode)}</select>`)}${field('Narration', `<select id="audio-mode">${options([...(audio.local ? [{ value: 'local', label: 'Local voices · no API key' }] : []), ...(audio.provider ? [{ value: 'provider', label: `${audio.providerName} · configured voices` }] : []), { value: 'silent', label: 'Silent preview · captions only' }], audioMode)}</select>`)}<button class="button primary" id="record" ${!ready || busy ? 'disabled' : ''}>● ${busy ? 'Recording in progress' : 'Record this story'}</button></section>
  <p class="hint" id="mode-hint">${modeHint()}</p>
  <details><summary>Project details & scope</summary><div class="panel-body">${field('Project title', `<input id="project-title" value="${h(project.title)}">`)}${field('Demonstration scope', `<textarea id="project-scope">${h(project.scope)}</textarea>`, 'State what this adaptation demonstrates and what remains outside it.')}</div></details>`;
  view.querySelectorAll('[data-scene]').forEach(b => b.onclick = () => { if (!applySteps()) return; selected = Number(b.dataset.scene); render(); });
  view.querySelectorAll('[data-scene-field]').forEach(el => el.onchange = () => { s[el.dataset.sceneField] = el.value; dirty = true; if (['characterId', 'readiness', 'title'].includes(el.dataset.sceneField)) { if (applySteps()) render(); } });
  document.querySelector('#save').onclick = save;
  document.querySelector('#apply-steps').onclick = () => { if (applySteps()) { notice('Browser steps applied. Save the storyboard to keep your changes.'); render(); } };
  document.querySelector('#add-scene').onclick = () => { if (!applySteps()) return; project.scenes.push(newScene(project.scenes.length + 1)); selected = project.scenes.length - 1; dirty = true; render(); };
  document.querySelector('#remove-scene').onclick = () => { project.scenes.splice(selected, 1); selected = Math.max(0, selected - 1); dirty = true; render(); };
  for (const [id, delta] of [['move-up', -1], ['move-down', 1]]) document.getElementById(id).onclick = () => { if (!applySteps()) return; [project.scenes[selected], project.scenes[selected + delta]] = [project.scenes[selected + delta], project.scenes[selected]]; selected += delta; dirty = true; render(); };
  document.querySelector('#mode').onchange = e => { mode = e.target.value; document.querySelector('#mode-hint').textContent = modeHint(); };
  document.querySelector('#audio-mode').onchange = e => { audioMode = e.target.value; };
  document.querySelector('#record').onclick = async () => {
    if (!applySteps()) return;
    error('');
    const button = document.querySelector('#record'); button.disabled = true;
    try { const job = await api('/api/runs', 'POST', { project, mode, audioMode }); runs.unshift(job); navigate('recordings'); }
    catch (e) { error(e.message); button.disabled = false; }
  };
  document.querySelector('#project-title').onchange = e => { project.title = e.target.value; dirty = true; };
  document.querySelector('#project-scope').onchange = e => { project.scope = e.target.value; dirty = true; };
}
function modeHint() { return mode === 'rehearsal' ? 'Rehearsal uses the built-in module-request simulator. Every frame is labelled. It tests the production process, not SRS functionality. Other journeys need live browser steps.' : application.liveHint; }
function applySteps() {
  const editor = document.querySelector('#steps');
  if (!editor) return true;
  try { const steps = JSON.parse(editor.value); if (!Array.isArray(steps)) throw new Error('Expected an array of steps.'); if (JSON.stringify(steps) !== JSON.stringify(project.scenes[selected].steps)) dirty = true; project.scenes[selected].steps = steps; error(''); return true; }
  catch (e) { error(`Browser steps: ${e.message}`); return false; }
}
async function save() {
  if (!applySteps()) return;
  try { await api('/api/project', 'PUT', project); dirty = false; notice('Storyboard saved in your local workspace.'); error(''); }
  catch (e) { error(e.message); }
}
function newScene(number) { return { id: `scene-${Date.now().toString(36)}`, title: `Scene ${number}`, characterId: project.characters[0].id, tab: 'main', readiness: 'planned', narration: 'Describe what the character does and the outcome the viewer should understand.', steps: [{ action: 'goto', path: application.startPath }, { action: 'assert', target: { ...application.startTarget } }] }; }
function previewState(character) {
  if (!voicePreviews.has(character.id)) {
    const narration = project.scenes.find(s => s.characterId === character.id)?.narration ?? 'Hello. Let me guide you through this academic journey.';
    voicePreviews.set(character.id, { text: (narration.match(/[^.!?]+[.!?]/)?.[0] ?? narration).slice(0, 400), mode: audio.provider ? 'provider' : 'local', busy: false });
  }
  return voicePreviews.get(character.id);
}
function previewControls(c, i) {
  const state = previewState(c);
  return `<div class="voice-preview" data-preview-card="${h(c.id)}"><h3>Audition this voice</h3>
    ${field('Preview narration source', `<select data-preview-mode="${i}">${options([...(audio.local ? [{value:'local',label:'Local voice'}] : []), ...(audio.provider ? [{value:'provider',label:audio.providerName}] : [])], state.mode)}</select>`)}
    ${field('Preview sentence', `<textarea data-preview-text="${i}" maxlength="400">${h(state.text)}</textarea>`, 'Up to 400 characters. Use the same sentence to compare voices.')}
    <p class="hint" data-preview-cost="${i}">${previewCost(state)}</p>
    <button class="button primary" data-preview-button="${i}" ${state.busy || (!audio.local && !audio.provider) ? 'disabled' : ''}>${state.busy ? 'Generating preview…' : 'Preview voice'}</button>
    <p class="hint" role="status" data-preview-status="${i}">${h(state.message ?? '')}</p>
    <div data-preview-player="${i}">${state.url ? `<audio controls preload="metadata" aria-label="Voice preview for ${h(c.name)}" src="${h(state.url)}"></audio>` : ''}</div></div>`;
}
function previewCost(state) {
  const count = [...state.text].length;
  return `${count}/400 characters · ${state.mode === 'provider' ? 'One provider request if this preview is new; provider charges may apply.' : 'Generated on this Mac. No provider request.'} Unchanged previews reuse saved audio; replay is free of API calls.`;
}
function providerVoiceField(c, i) {
  if (audio.providerName === 'elevenlabs' && providerVoices.length) {
    const choices = providerVoices.map(v => ({ value: v.id, label: `${v.name}${v.labels.accent ? ' · ' + v.labels.accent : ''}${v.labels.gender ? ' · ' + v.labels.gender : ''}` }));
    if (!providerVoices.some(v => v.id === c.providerVoice)) choices.unshift({ value: c.providerVoice, label: 'Choose a voice (current ID is not in this account)' });
    return field('ElevenLabs voice', `<select data-cast="${i}" data-key="providerVoice">${options(choices, c.providerVoice)}</select>`, 'Choose a voice, audition it below, then Save cast.');
  }
  return field('Provider voice', `<input data-cast="${i}" data-key="providerVoice" value="${h(c.providerVoice)}">`, 'Load ElevenLabs voices to choose by name, or enter a voice ID. OpenAI uses voice names.');
}
async function loadProviderVoices(button) {
  button.disabled = true;
  button.textContent = 'Loading voices…';
  try {
    providerVoices = (await api('/api/provider-voices', 'POST', {})).voices;
    notice(`${providerVoices.length} ElevenLabs voices loaded. Choose a voice for each character in Cast & voices.`);
    render();
  } catch (e) { error(e.message); button.disabled = false; button.textContent = 'Load ElevenLabs voices'; }
}
function renderSettings() {
  view.innerHTML = heading('NARRATION', 'Provider settings', 'Save your speech provider here, then assign voices in Cast & voices.') + `<section class="panel"><form class="panel-body" id="provider-form">
    ${field('Speech provider', `<select id="provider-name">${options([{value:'elevenlabs',label:'ElevenLabs'},{value:'openai',label:'OpenAI'}], providerSettings.provider)}</select>`)}
    <p id="key-status" role="status">${providerSettings.hasApiKey ? `API key configured · ${h(providerSettings.source)}` : 'No API key configured'}</p>
    ${field('API key', '<input id="provider-key" type="password" autocomplete="off" spellcheck="false" maxlength="1024" placeholder="Paste your API key">', 'Leave blank to keep the existing key for this provider. Saved on this Mac in a private, unencrypted file outside Git. The key is never included in storyboards or recordings.')}
    <p class="hint">ElevenLabs uses Multilingual v2 with the delivery style and pace controls. OpenAI uses gpt-4o-mini-tts. Loading voices checks your ElevenLabs connection without synthesising speech.</p>
    <div class="actions"><button class="button primary" type="submit">Save provider</button><button class="button" type="button" id="settings-voices">Load ElevenLabs voices</button><button class="button danger" type="button" id="remove-key">Remove key</button></div>
    </form></section>`;
  const submit = async removeKey => {
    const button = view.querySelector('[type="submit"]'); button.disabled = true;
    try {
      const result = await api('/api/provider-settings', 'PUT', { provider: document.querySelector('#provider-name').value, apiKey: removeKey ? '' : document.querySelector('#provider-key').value, removeKey });
      ({ providerSettings, audio } = result); providerVoices = []; voicePreviews.clear();
      if (audio.provider) audioMode = 'provider'; else if (audioMode === 'provider') audioMode = audio.local ? 'local' : 'silent';
      error(''); notice(removeKey ? 'API key removed.' : 'Provider saved. Load ElevenLabs voices, then choose voices in Cast & voices.'); render();
    } catch (e) { error(e.message); button.disabled = false; }
  };
  document.querySelector('#provider-form').onsubmit = e => { e.preventDefault(); void submit(false); };
  document.querySelector('#remove-key').onclick = () => submit(true);
  document.querySelector('#settings-voices').onclick = e => loadProviderVoices(e.currentTarget);
}
function renderCast() {
  view.innerHTML = heading('THE PEOPLE IN YOUR STORY', 'A cast with a point of view.', 'Give each character a role, a portrait and a recognisable voice.', '<button class="button" id="load-voices">Load ElevenLabs voices</button><button class="button" id="save">Save cast</button>') + `<div class="cast-grid">${project.characters.map((c, i) => `<section class="panel"><div class="panel-body"><div class="cast-head">${portrait(c.portrait, c.colour)}<div><h2>${h(c.name)}</h2><span class="pill">${h(c.role)}</span></div></div><div class="fields">${field('Name', `<input data-cast="${i}" data-key="name" value="${h(c.name)}" maxlength="80">`)}${field('Role', `<input data-cast="${i}" data-key="role" value="${h(c.role)}" maxlength="100">`)}</div><div class="fields">${field('Portrait', `<select data-cast="${i}" data-key="portrait">${options(['student', 'staff'], c.portrait)}</select>`)}${field('Portrait colour', `<input type="color" data-cast="${i}" data-key="colour" value="${h(c.colour)}">`)}</div>${field('Local narration voice', `<select data-cast="${i}" data-key="voice">${options([...new Set([c.voice, ...audio.voices])], c.voice)}</select>`, audio.local ? 'Uses installed system voices. Narration stays on this machine.' : 'Local speech is unavailable here. Use configured provider voices.')}${providerVoiceField(c, i)}${field('Delivery style', `<select data-cast="${i}" data-key="deliveryStyle">${options(['natural', 'conversational', 'calm', 'energetic'], c.deliveryStyle ?? 'natural')}</select>`, 'OpenAI receives a style direction. ElevenLabs uses a consistency/variation preset. Local voices use pace only.')}
${field('Voice pace', `<select data-cast="${i}" data-key="deliverySpeed">${options([{value:'0.85',label:'Slower · 0.85×'}, {value:'1',label:'Standard · 1×'}, {value:'1.1',label:'Brisk · 1.1×'}, ...(![.85,1,1.1].includes(c.deliverySpeed ?? 1) ? [{value:String(c.deliverySpeed),label:`Custom · ${c.deliverySpeed}×`}] : [])], String(c.deliverySpeed ?? 1))}</select>`)}
${field('Delivery instructions', `<textarea data-cast="${i}" data-key="deliveryInstructions" maxlength="1000" placeholder="For example: Use a warm British-English delivery. Explain clearly without sounding like an advert.">${h(c.deliveryInstructions ?? '')}</textarea>`, 'Free-form instructions are supported by OpenAI. Leave blank for ElevenLabs or local narration; use the controls above instead. Instructions are never read aloud.')}
${previewControls(c, i)}<div class="fields">${field('Application', `<select data-cast="${i}" data-key="app">${options(application.apps, c.app)}</select>`)}${application.apps.find(a => a.value === c.app)?.authentication === 'none' ? '' : field('Demo username', `<input data-cast="${i}" data-key="username" value="${h(c.username ?? '')}" autocomplete="off">`)}</div><p class="hint">Private browser session · ${project.scenes.filter(s => s.characterId === c.id).length} scenes assigned<br>${application.apps.find(a => a.value === c.app)?.authentication === 'none' ? 'No application sign-in required.' : 'Passwords come from server environment variables, never the storyboard.'}</p><button class="button small danger" data-remove-cast="${i}" ${project.scenes.some(s => s.characterId === c.id) || project.characters.length === 1 ? 'disabled' : ''}>Remove character</button></div></section>`).join('')}</div><p><button class="button" id="add-cast" ${project.characters.length >= 8 ? 'disabled' : ''}>+ Add a character</button></p><p class="hint">Portraits are original vector illustrations. The narrator’s voice and portrait change together at each scene boundary.</p>`;
  view.querySelectorAll('[data-cast]').forEach(el => el.onchange = () => { project.characters[Number(el.dataset.cast)][el.dataset.key] = el.dataset.key === 'deliverySpeed' ? Number(el.value) : el.value; dirty = true; const state = previewState(project.characters[Number(el.dataset.cast)]); if (state.url) { state.message = 'Settings changed. Preview again to hear the current delivery.'; const message = view.querySelector(`[data-preview-status="${el.dataset.cast}"]`); if (message) message.textContent = state.message; } });
  view.querySelectorAll('[data-preview-text]').forEach(el => el.oninput = () => {
    const state = previewState(project.characters[Number(el.dataset.previewText)]); state.text = el.value;
    view.querySelector(`[data-preview-cost="${el.dataset.previewText}"]`).textContent = previewCost(state);
    if (state.url) { state.message = 'Sentence changed. Preview again to hear the new text.'; view.querySelector(`[data-preview-status="${el.dataset.previewText}"]`).textContent = state.message; }
  });
  view.querySelectorAll('[data-preview-mode]').forEach(el => el.onchange = () => {
    const state = previewState(project.characters[Number(el.dataset.previewMode)]); state.mode = el.value;
    view.querySelector(`[data-preview-cost="${el.dataset.previewMode}"]`).textContent = previewCost(state);
    if (state.url) { state.message = 'Narration source changed. Preview again to hear this source.'; view.querySelector(`[data-preview-status="${el.dataset.previewMode}"]`).textContent = state.message; }
  });
  view.querySelectorAll('[data-preview-button]').forEach(button => button.onclick = async () => {
    const i = Number(button.dataset.previewButton), c = project.characters[i], state = previewState(c);
    if (state.busy) return;
    state.busy = true; state.message = 'Generating a voice preview…';
    const snapshot = JSON.stringify({ character: c, text: state.text, mode: state.mode });
    button.disabled = true; button.textContent = 'Generating preview…';
    const status = view.querySelector(`[data-preview-status="${i}"]`); status.textContent = state.message;
    try {
      const result = await api('/api/voice-preview', 'POST', JSON.parse(snapshot));
      state.url = result.url;
      state.message = `${result.cached ? 'Reused saved audio — no new provider request.' : 'Preview ready.'} ${result.duration.toFixed(1)} seconds. Press Play to listen.`;
      if (JSON.stringify({ character: c, text: state.text, mode: state.mode }) !== snapshot) state.message += ' Settings changed while generating; preview again for your latest settings.';
      const player = view.querySelector(`[data-preview-card="${c.id}"] [data-preview-player]`);
      if (player) player.innerHTML = `<audio controls preload="metadata" aria-label="Voice preview for ${h(c.name)}" src="${h(result.url)}"></audio>`;
    } catch (e) { state.message = `Preview failed: ${e.message}`; }
    finally {
      state.busy = false;
      const card = view.querySelector(`[data-preview-card="${c.id}"]`);
      if (card) { card.querySelector('[data-preview-status]').textContent = state.message; const currentButton = card.querySelector('[data-preview-button]'); currentButton.disabled = false; currentButton.textContent = 'Preview voice'; }
    }
  });
  view.querySelectorAll('[data-remove-cast]').forEach(el => el.onclick = () => { project.characters.splice(Number(el.dataset.removeCast), 1); dirty = true; render(); });
  document.querySelector('#load-voices').onclick = e => loadProviderVoices(e.currentTarget);
  document.querySelector('#save').onclick = save;
  document.querySelector('#add-cast').onclick = () => { project.characters.push({ id: `character-${Date.now().toString(36)}`, name: 'New character', role: 'Staff colleague', portrait: 'staff', colour: '#595687', app: application.apps.at(-1).value, username: 'registry', voice: audio.voices.includes('Daniel') ? 'Daniel' : audio.voices[0] ?? 'Daniel', providerVoice: 'onyx' }); dirty = true; render(); };
}
function renderLibrary(query = '') {
  if (!catalogue.length) {
    view.innerHTML = heading(application.libraryLabel, 'Your configured tutorial.', 'The recipe was selected when this workspace started.') + `<button class="button" id="starter">${h(application.starterLabel)}</button>`;
    document.querySelector('#starter').onclick = loadStarter;
    return;
  }
  view.innerHTML = heading(application.libraryLabel, 'Find your next story.', 'Load the configured starter or choose a source narrative.') + `<div class="library-toolbar">${field('Search academic journeys', `<input id="journey-search" type="search" value="${h(query)}" placeholder="Search title or journey ID">`)}<span class="pill amber">Narrative coverage ≠ recorded capability</span><button class="button small" id="starter">${h(application.starterLabel)}</button></div><div class="library">${catalogue.filter(j => `${j.id} ${j.title}`.toLowerCase().includes(query.toLowerCase())).map(j => `<article class="panel"><div class="panel-body"><span class="eyebrow">${h(j.id)}</span><h2>${h(j.title.replace(/^AJ-\d+\s*[—–-]\s*/, ''))}</h2><span class="muted">Narrative specification</span><div class="actions"><button class="button small" data-create="${h(j.id)}">Create storyboard</button><a class="button small" href="/narratives/${h(j.file)}" target="_blank" rel="noopener">Read story ↗</a></div></div></article>`).join('')}</div>`;
  document.querySelector('#journey-search').oninput = e => { const pos = e.target.selectionStart; renderLibrary(e.target.value); const input = document.querySelector('#journey-search'); input.focus(); input.setSelectionRange(pos, pos); };
  view.querySelectorAll('[data-create]').forEach(button => button.onclick = () => {
    if (dirty && !confirm('Replace the unsaved storyboard with a new draft?')) return;
    const j = catalogue.find(j => j.id === button.dataset.create);
    project = { ...project, id: j.id.toLowerCase(), title: j.title, journeyId: j.id, scope: 'Draft adaptation. Map the scenes to implemented screens and describe the boundaries before recording.', scenes: [newScene(1)] };
    dirty = true; selected = 0; navigate('storyboard');
  });
  document.querySelector('#starter').onclick = loadStarter;
}
async function loadStarter() {
  if (dirty && !confirm('Replace the unsaved storyboard with the starter?')) return;
  try { project = await api('/api/starter'); selected = 0; dirty = true; navigate('storyboard'); } catch (e) { error(e.message); }
}

function renderRecordings() {
  view.innerHTML = heading('THE SCREENING ROOM', 'Your stories, on screen.', 'Preview the finished film, inspect the run and download your files.') + (runs.length ? runs.map(r => `<article class="panel run"><div class="panel-body"><div class="section-title"><div><h2>${h(r.title)}</h2><p class="hint">${h(new Date(r.createdAt).toLocaleString('en-GB'))} · ${h(r.journeyId)} · ${h(r.audioMode === 'silent' ? 'Silent preview' : `${r.audioMode} narration`)}</p></div><span class="pill ${r.mode === 'rehearsal' || r.status === 'failed' ? 'amber' : ''}">${h(r.mode === 'rehearsal' ? 'REHEARSAL · ' : 'LIVE · ')}${h(r.status)}</span></div>${r.status === 'running' ? `<div class="progress"><span style="width:${Math.min(95, 10 + 80 * (r.sceneIndex ?? 0) / (r.sceneCount ?? 4))}%"></span></div><p class="muted" role="status">${h(r.log.at(-1)?.message ?? 'Preparing the recording…')}</p><button class="button small" data-cancel="${r.id}">Cancel recording</button>` : ''}${r.status === 'complete' ? `<video data-run="${r.id}" controls preload="metadata" aria-label="${h(r.title)}"><source src="/artifacts/${r.id}/demo.mp4" type="video/mp4"><track kind="captions" label="English" srclang="en" src="/artifacts/${r.id}/captions.vtt"></video><div class="chapters" aria-label="Recording chapters">${r.clips.map((clip, index) => {
      const start = r.clips.slice(0, index).reduce((sum, c) => sum + c.duration, 0);
      const time = `${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, '0')}`;
      return `<button class="chapter" data-seek="${start}" data-run="${r.id}" data-end="${start + clip.duration}" aria-label="Jump to scene ${index + 1}: ${h(clip.title ?? clip.id)}"><small>${String(index + 1).padStart(2, '0')} · ${time}</small>${h(clip.title ?? clip.id)}</button>`;
    }).join('')}</div><div class="actions"><a class="button primary" href="/artifacts/${r.id}/demo.mp4" download="${r.mode}-demo.mp4">↓ Download video</a><a class="button" href="/artifacts/${r.id}/captions.vtt" download>WebVTT</a><a class="button" href="/artifacts/${r.id}/captions.srt" download>SRT captions</a><a class="button" href="/artifacts/${r.id}/transcript.txt" download>Transcript</a><span class="muted">${Math.round(r.media.duration)} seconds · ${r.clips.length} scenes</span></div>` : ''}<details ${r.status === 'failed' || r.status === 'cancelled' ? 'open' : ''}><summary>Recording log</summary><pre>${h(r.log.map(l => l.message).join('\n'))}</pre></details></div></article>`).join('') : '<div class="panel empty"><span class="eyebrow">READY WHEN YOU ARE</span><h2>Your first recording starts with a story.</h2><p class="muted">Load a recipe in Storyboard and choose a recording source.</p><button class="button primary" id="back-story">Open storyboard</button></div>');
  view.querySelectorAll('[data-cancel]').forEach(button => button.onclick = async () => { button.disabled = true; try { await api(`/api/runs/${button.dataset.cancel}/cancel`, 'POST', {}); notice('Cancelling the recording…'); } catch (e) { error(e.message); } });
  view.querySelectorAll('[data-seek]').forEach(button => button.onclick = () => {
    const video = view.querySelector(`video[data-run="${button.dataset.run}"]`);
    video.currentTime = Number(button.dataset.seek);
    void video.play().catch(e => error(`Playback: ${e.message}`));
  });
  view.querySelectorAll('video[data-run]').forEach(video => video.ontimeupdate = () => {
    view.querySelectorAll(`button[data-run="${video.dataset.run}"]`).forEach(button => {
      button.setAttribute('aria-current', video.currentTime >= Number(button.dataset.seek) && video.currentTime < Number(button.dataset.end) ? 'step' : 'false');
    });
  });
  const back = document.querySelector('#back-story'); if (back) back.onclick = () => navigate('storyboard');
}
async function poll() {
  try {
    const next = await api('/api/runs');
    const signature = JSON.stringify(next);
    if (signature !== lastRuns) { const wasBusy = runs.some(r => r.status === 'running'); runs = next; lastRuns = signature; if (page === 'recordings') renderRecordings(); else if (page === 'storyboard' && wasBusy !== runs.some(r => r.status === 'running') && applySteps()) renderStoryboard(); }
  } catch (e) { error(`Cannot reach the studio: ${e.message}`); }
  setTimeout(poll, 1500);
}
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => { if (applySteps()) navigate(button.dataset.view); });
window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
try {
  const initial = await api('/api/bootstrap');
  ({ project, catalogue, audio, token, providerSettings, application } = initial);
  mode = application.modes[0].value;
  names.library = application.libraryLabel;
  document.querySelector('[data-view="library"] span').textContent = application.libraryLabel;
  document.title = `Demo Studio · ${application.label}`;
  document.querySelector('footer').textContent = `${application.label} · Guided demonstrations`;
  document.querySelector('.sidebar-note p').textContent = 'From stories to guided demonstrations.';
  document.querySelectorAll('[data-view]').forEach(button => { button.disabled = false; });
  audioMode = audio.provider ? 'provider' : audio.local ? 'local' : 'silent';
  document.querySelector('#journey-count').textContent = catalogue.length || 1;
  render(); void poll();
} catch (e) { error(e.message); }
