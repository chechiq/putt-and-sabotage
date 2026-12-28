import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const out = 'node_modules/.qa-v2';
await mkdir(out, { recursive: true });
const url = process.argv[2] ?? 'http://127.0.0.1:4173/';
const multiplayer = process.argv.includes('--p2p');
const preview = process.argv.includes('--preview')
  ? await (
      await import('vite')
    ).preview({
      preview: { host: '127.0.0.1', port: Number(new URL(url).port), strictPort: true },
    })
  : null;
let server;
const port = Number(process.env.PEER_PORT || 19057);
if (multiplayer && process.env.PEER_MODULE) {
  const { PeerServer } = createRequire(import.meta.url)(resolve(process.env.PEER_MODULE));
  await new Promise((resolve) =>
    PeerServer({ host: '127.0.0.1', port, path: '/' }, (s) => {
      server = s;
      resolve();
    }),
  );
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  headless: true,
  args: [
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    process.platform === 'win32' ? '--use-angle=d3d11' : '--enable-unsafe-swiftshader',
  ],
});
const errors = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const phase = (p, name) =>
  p.locator('#putt-ui[data-phase="' + name + '"]').waitFor({ state: 'attached', timeout: 85000 });
const button = (p, id) => p.locator('[data-action="' + id + '"]');
const click = (p, id) => button(p, id).click({ timeout: 6000 });
const snap = (p, file) => p.screenshot({ path: out + '/' + file + '.png' });
async function tab(href) {
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(e.stack));
  p.on('console', (m) => {
    if (m.type() === 'error' || /WebGL.*(ERROR|INVALID|failed)/i.test(m.text())) errors.push(m.text());
  });
  p.on('requestfailed', (r) => errors.push([r.url(), r.failure()]));
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()]);
  });
  await p.addInitScript(() => {
    window.framesSeen = [];
    const create = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      const ch = create.apply(this, args);
      if (args[0] === 'putt-stream')
        ch.addEventListener('message', (e) => {
          const text = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data);
          window.framesSeen.push(JSON.parse(text));
        });
      return ch;
    };
    window.readyChecks = 0;
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (window.buildStarted && !('firstDown' in window)) window.firstDown = e.timeStamp - window.buildStarted;
      },
      true,
    );
    new MutationObserver(() => {
      if (document.querySelector('[data-phase=BUILD_PHASE]')) {
        if (!window.buildStarted) {
          window.buildStarted = performance.now();
          // Inject at the phase boundary itself. Playwright round trips may take longer
          // than the grace window during shader compilation on two WebGL canvases.
          const canvas = document.querySelector('canvas');
          const opts = { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX: 640, clientY: 360 };
          canvas.dispatchEvent(new PointerEvent('pointerdown', { ...opts, buttons: 1 }));
          setTimeout(() => {
            canvas.dispatchEvent(new PointerEvent('pointerup', opts));
            canvas.dispatchEvent(new MouseEvent('click', opts));
          }, 700);
        }
        window.readyChecks = Math.max(window.readyChecks, document.querySelectorAll('.leaders svg').length);
      }
    }).observe(document, { subtree: true, childList: true });
  });
  await p.goto(href);
  await phase(p, 'LOBBY');
  await p.evaluate(() => document.fonts.ready);
  assert(await p.evaluate(() => !!document.querySelector('canvas').getContext('webgl2')));
  return p;
}
async function pick(p) {
  const card = p
    .locator('.card:enabled')
    .filter({ hasNotText: /Портал|Бомба/ })
    .first();
  console.log('Pick', await card.locator('strong').innerText());
  await card.click({ timeout: 5000 });
}
async function place(p, side, file) {
  for (const [x, y] of [
    [640 + side * 130, 357],
    [640 + side * 100, 393],
    [640 + side * 63, 326],
    [640 + side * 196, 369],
    [640 + side * 48, 370],
    [640, 362],
  ]) {
    await p.mouse.move(x, y);
    await p.waitForTimeout(185);
    if (await p.locator('.selection small:not(.invalid)').count()) {
      await snap(p, file);
      await p.mouse.click(x, y);
      console.log('Place', x, y);
      await p.locator('.selection img').waitFor({ state: 'detached', timeout: 3000 });
      return;
    }
  }
  throw Error('No valid hover');
}
async function shoot(p) {
  await p.mouse.move(640, 350);
  await p.mouse.down();
  await p.mouse.move(647, 525, { steps: 5 });
  await p.waitForTimeout(120);
  assert.match(await p.locator('.power').innerText(), /%/);
  await p.mouse.up();
  await p.waitForFunction(() => document.querySelector('.strokes')?.textContent.includes('1/8'), null, {
    timeout: 5000,
  });
}
try {
  const host = await tab(url);
  assert.equal(await host.locator('.course').count(), 5);
  for (const n of [0, 1, 2, 3]) {
    await click(host, 'botCount:' + n);
    assert(await button(host, 'botCount:' + n).evaluate((b) => b.classList.contains('selected')));
  }
  if (multiplayer) {
    await click(host, 'botCount:0');
    if (server) {
      await click(host, 'settings');
      await click(host, 'net');
      await host.fill('[name=peerHost]', '127.0.0.1');
      await host.fill('[name=peerPort]', String(port));
      await host.uncheck('[name=peerSecure]');
      await host.click('[type=submit]');
    }
    await click(host, 'create_room');
    const code = await host.locator('.invite b').innerText({ timeout: 15000 });
    const guest = await tab(url + '?room=' + code);
    await host.locator('.members span').nth(1).waitFor({ timeout: 15000 });
    assert(await button(host, 'botCount:3').isDisabled());
    await click(host, 'start_online');
    const both = [host, guest];
    await Promise.all(both.map((p) => phase(p, 'PARTY_BOX')));
    await pick(guest);
    await host.waitForSelector('.card.taken');
    await pick(host);
    await phase(host, 'BUILD_PHASE');
    await host.waitForTimeout(1000);
    await phase(guest, 'BUILD_PHASE');
    const elapsed = await host.evaluate(() => window.firstDown);
    console.log('Host pointerdown ms after build UI', elapsed);
    assert(elapsed >= 0 && elapsed < 400, 'Grace test gesture outside the 400ms window');
    await host.waitForTimeout(450);
    for (const p of both) assert.equal(await p.locator('.selection img').count(), 1);
    await place(guest, 1, 'guest-build');
    await host.waitForSelector('.leaders svg', { timeout: 3500 });
    await place(host, -1, 'host-build');
    await Promise.all(both.map((p) => phase(p, 'PLAY_PHASE')));
    for (const p of both) assert.equal(await p.evaluate(() => window.readyChecks), 2);
    await guest.waitForTimeout(1000);
    await shoot(guest);
    await guest.waitForTimeout(850);
    const trace = await guest.evaluate(() => window.framesSeen);
    assert(trace.some((f) => f.balls.length === 2 && f.balls.every((b) => Number.isInteger(b.teleportSeq))));
    assert(trace.some((f) => f.balls.find((b) => b.id === 'g2' && Math.hypot(...b.v) > 1)));
    console.log('Replicated snapshots', trace.length, trace.at(-1));
    await snap(host, 'host-play');
    await snap(guest, 'guest-play');
    for (let i = 0; i < 20 && (await guest.locator('.strokes').count()); i++) {
      await guest.keyboard.press('KeyR');
      await guest.waitForTimeout(1000);
    }
    await guest.waitForSelector('.watch', { timeout: 3500 });
    const gap = await guest.evaluate(
      () =>
        document.querySelector('.hints').getBoundingClientRect().top -
        document.querySelector('.watch').getBoundingClientRect().bottom,
    );
    assert(gap >= 16, 'Spectator gap ' + gap);
    console.log('Spectator gap', gap);
    await snap(guest, 'watch');
  } else {
    await host.waitForTimeout(900);
    await snap(host, 'lobby');
    for (const id of ['fork', 'coliseum', 'islands', 'bastion', 'meadow']) {
      await click(host, 'course:' + id);
      await host.waitForTimeout(650);
      if (['fork', 'coliseum'].includes(id)) await snap(host, id);
    }
    await click(host, 'profile');
    await click(host, 'tauntPreset:modest');
    await host.fill('[name=customTaunt]', 'Ещё разок!');
    await host.click('[type=submit]');
    await click(host, 'rules');
    await click(host, 'turns:yes');
    for (const id of ['doubleStart', 'collisions', 'turbo', 'hopEnabled']) {
      const box = host.locator('[name=' + id + ']');
      const before = await box.isChecked();
      await box.click();
      assert.equal(await box.isChecked(), !before);
      await box.click();
    }
    await snap(host, 'rules');
    await click(host, 'turns:no');
    await host.click('[type=submit]');
    await click(host, 'start_solo');
    await phase(host, 'PARTY_BOX');
    assert.equal(new Set(await host.locator('.card strong').allTextContents()).size, 6);
    await pick(host);
    await phase(host, 'BUILD_PHASE');
    await host.waitForTimeout(1100);
    assert.equal(await host.locator('.selection img').count(), 1);
    await place(host, -1, 'build');
    await phase(host, 'PLAY_PHASE');
    await host.waitForTimeout(1000);
    await snap(host, 'play');
    await shoot(host);
    await host.locator('.taunts summary').click();
    assert.match(await button(host, 'taunt:4').innerText(), /Ещё разок/);
    await click(host, 'taunt:4');
    await phase(host, 'SCORE_PHASE');
    await host.waitForTimeout(1300);
    await snap(host, 'score');
  }
  assert.deepEqual(errors, []);
  console.log('PASS', multiplayer ? 'P2P' : 'Solo');
} catch (e) {
  console.error(errors);
  for (const [i, p] of context.pages().entries()) {
    console.error(await p.locator('body').innerText());
    await snap(p, 'error-' + i);
  }
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
  await preview?.close();
  // PeerServer owns its own housekeeping timers even after its HTTP listener closes.
  if (server) process.exit(process.exitCode ?? 0);
}
