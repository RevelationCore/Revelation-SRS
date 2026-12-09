import { setTimeout as delay } from 'node:timers/promises';

export const POINTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="12" cy="10" r="10" fill="#e9bd55" fill-opacity=".32"/><path d="M12 10L14 46L23 37L30 53L39 49L31 33L44 32Z" fill="#143f34" stroke="white" stroke-width="3" stroke-linejoin="round"/></svg>`;
export const CLICK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="23" fill="#edbc51" fill-opacity=".15" stroke="#dfa32b" stroke-width="4"/><circle cx="32" cy="32" r="13" fill="none" stroke="white" stroke-width="2"/></svg>`;
export function curve(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const bend = Math.min(55, distance * 0.16);
  return { x: (from.x + to.x) / 2 - (dy / (distance || 1)) * bend, y: (from.y + to.y) / 2 + (dx / (distance || 1)) * bend };
}
export function pointAt(move, fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  const u = f * f * (3 - 2 * f);
  const axis = a => (1 - u) ** 2 * move.from[a] + 2 * (1 - u) * u * move.control[a] + u ** 2 * move.to[a];
  return { x: axis('x'), y: axis('y') };
}
/** The cursor is composited at 30 fps, independent of screenshot sampling. */
export function motionExpression(motion, axis) {
  const num = n => Number(n).toFixed(4);
  let expression = num(motion.initial[axis]);
  for (const move of motion.moves) {
    const f = `((t-${num(move.start)})/${num(move.end - move.start)})`;
    const u = `(${f}*${f}*(3-2*${f}))`;
    const position = `(1-${u})*(1-${u})*${num(move.from[axis])}+2*(1-${u})*${u}*${num(move.control[axis])}+${u}*${u}*${num(move.to[axis])}`;
    expression = `if(lt(t,${num(move.start)}),${expression},if(lt(t,${num(move.end)}),${position},${num(move.to[axis])}))`;
  }
  return expression;
}
export async function pointTo(page, locator, motion, clock, signal) {
  const before = await locator.boundingBox();
  const viewport = page.viewportSize();
  if (before && viewport && (before.y < 24 || before.y + before.height > viewport.height - 24)) {
    await locator.evaluate(el => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await delay(800, undefined, { signal });
  }
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('The highlighted control has no visible position.');
  const from = { ...motion.position };
  const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const start = clock();
  const duration = 1.25;
  const move = { from, to, control: curve(from, to), start, end: start + duration };
  motion.moves.push(move);
  while (clock() - start < duration) {
    signal.throwIfAborted();
    const p = pointAt(move, (clock() - start) / duration);
    await page.mouse.move(p.x, p.y);
    await delay(25, undefined, { signal });
  }
  await page.mouse.move(to.x, to.y);
  move.end = clock();
  motion.position = to;
  await locator.evaluate(el => {
    el.dataset.studioOutline = el.style.outline;
    el.dataset.studioOutlineOffset = el.style.outlineOffset;
    el.style.outline = '3px solid #d6a23d';
    el.style.outlineOffset = '4px';
  });
  await delay(500, undefined, { signal });
}
export async function clearHighlight(locator) {
  await locator.evaluateAll(elements => elements.forEach(el => {
    el.style.outline = el.dataset.studioOutline ?? '';
    el.style.outlineOffset = el.dataset.studioOutlineOffset ?? '';
    delete el.dataset.studioOutline; delete el.dataset.studioOutlineOffset;
  }));
}

/** Real mouse-down/move/up: supports native HTML drag/drop and SVG pointer drags. */
export async function dragPointer(page, source, destination, position = { x: .5, y: .5 }, presentation, duration = 2.5) {
  await source.scrollIntoViewIfNeeded();
  await destination.scrollIntoViewIfNeeded();
  const a = await source.boundingBox(), b = await destination.boundingBox();
  if (!a || !b) throw new Error('Drag endpoints must have visible geometry.');
  const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const to = { x: b.x + b.width * position.x, y: b.y + b.height * position.y };
  const viewport = page.viewportSize();
  if (viewport && [from, to].some(p => p.x < 0 || p.y < 0 || p.x >= viewport.width || p.y >= viewport.height)) throw new Error('Drag endpoints must be inside the viewport.');
  const start = performance.now();
  const clock = presentation?.clock ?? (() => (performance.now() - start) / 1000);
  const move = { from, to, control: curve(from, to), start: clock(), end: clock() + duration };
  presentation?.motion.moves.push(move);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (presentation) presentation.motion.clicks.push({ ...from, time: clock() });
  try {
    const started = performance.now();
    while (performance.now() - started < duration * 1000) {
      presentation?.signal.throwIfAborted();
      const p = pointAt(move, (performance.now() - started) / (duration * 1000));
      await page.mouse.move(p.x, p.y);
      await delay(25, undefined, { signal: presentation?.signal });
    }
    // Two end moves ensure native HTML dragover is dispatched before drop.
    await page.mouse.move(to.x, to.y);
    await page.mouse.move(to.x, to.y);
    move.end = clock();
    if (presentation) presentation.motion.position = to;
    await delay(250, undefined, { signal: presentation?.signal });
  } finally { await page.mouse.up(); }
  if (presentation) presentation.motion.clicks.push({ ...to, time: clock() });
}
