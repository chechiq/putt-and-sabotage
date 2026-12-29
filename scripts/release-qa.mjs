import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const out = 'node_modules/.qa-v3';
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
  p.locator('#putt-ui[data-phase="' + name + '"]').waitFor({ state: 'attached', timeout: 160000 });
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
    // Fix just the single uint32 match seed. Keep PeerJS identifiers and
    // signalling untouched, and run the actual dealer and placement rules.
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(array)=>array instanceof Uint32Array && array.length===1 && window.seedMatch
      ? (window.seedMatch=false,array.fill(3)) : random(array);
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
async function start(p,action){
  await p.evaluate(()=>{window.seedMatch=true});
  await click(p,action);
}

async function pick(p,name){
  const card=p.locator('.card:enabled').filter({has:p.locator('strong',{hasText:name})}).first();
  console.log('Pick',await card.locator('strong').innerText({timeout:5000}));
  await card.click({timeout:5000});
}
async function place(p,bridge,file){
  // The cut-out on Meadow between the two fairways is open water for
  // -2 < x < 2, z > 2. At +1 the deck projects a little above its footprint.
  const x=640, y=bridge?482:470;
  if(bridge){
    await p.keyboard.press('KeyQ');
    await p.waitForFunction(()=>document.querySelector('.elevation')?.textContent.includes('-0,5'));
    for(let i=0;i<3;i++)await p.keyboard.press('KeyE');
    await p.waitForFunction(()=>document.querySelector('.elevation')?.textContent.includes('+1,0'));
  }
  await p.mouse.move(x,y);
  await p.waitForTimeout(280);
  await p.locator('.selection small:not(.invalid)').waitFor({timeout:3000});
  await snap(p,file);
  await p.mouse.click(x,y);
  await p.locator('.selection img').waitFor({state:'detached',timeout:3000});
}
const objects=p=>p.locator('.course-items li').evaluateAll(nodes=>nodes.map(el=>({
  name:el.textContent.split(',')[0],x:+el.dataset.x,y:+el.dataset.y,z:+el.dataset.z
})));
async function check(p,stacked){
  const list=await objects(p);
  console.log('Built',list);
  const bridge=list.find(t=>t.name==='Мост');
  assert(bridge&&Math.abs(bridge.x)<.5&&bridge.z>3&&bridge.y===1,'Raised bridge must be over open water');
  if(stacked)assert(list.some(t=>/^(Бампер|Пила|Вентилятор)$/.test(t.name)&&t.y===bridge.y&&t.x===bridge.x&&t.z===bridge.z),
    'Second player object should snap to the bridge centre and inherit its elevation');
  return list;
}
async function shoot(p) {
  await p.mouse.move(640, 350);
  await p.mouse.down();
  await p.mouse.move(647, 525, { steps: 5 });
  await p.waitForTimeout(120);
  assert.match(await p.locator('.power').innerText(), /%/);
  await snap(p,multiplayer?'guest-aim':'aim');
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
    await start(host, 'start_online');
    const both = [host, guest];
    await Promise.all(both.map((p) => phase(p, 'PARTY_BOX')));
    await host.mouse.move(450,330);
    await guest.waitForFunction(()=>window.framesSeen.some(f=>f.type==='cursor'&&f.playerId==='p1'));
    await guest.waitForFunction(()=>document.querySelector('.race-pointer[data-player=p1]')?.style.top && parseFloat(document.querySelector('.race-pointer:not(.mine)').style.top)>0);
    await guest.mouse.move(835,370);
    await host.waitForFunction(()=>document.querySelector('.race-pointer[data-player=g2]')?.style.top && parseFloat(document.querySelector('.race-pointer:not(.mine)').style.top)>0);
    await snap(guest,'p2p-party');
    await pick(guest,/^Мост$/);
    await host.waitForSelector('.card.taken');
    await pick(host,/^Бампер$/);
    await phase(host, 'BUILD_PHASE');
    await host.waitForTimeout(1000);
    await phase(guest, 'BUILD_PHASE');
    const elapsed = await host.evaluate(() => window.firstDown);
    console.log('Host pointerdown ms after build UI', elapsed);
    assert(elapsed >= 0 && elapsed < 400, 'Grace test gesture outside the 400ms window');
    await host.waitForTimeout(450);
    for (const p of both) assert.equal(await p.locator('.selection img').count(), 1);
    await place(guest, true, 'guest-build');
    await host.waitForSelector('.leaders svg', { timeout: 3500 });
    await check(host,false);
    await place(host,false,'host-build');
    await Promise.all(both.map((p) => phase(p, 'PLAY_PHASE')));
    for (const p of both) assert.equal(await p.evaluate(() => window.readyChecks), 2);
    assert.deepEqual(await check(host,true),await check(guest,true));
    await guest.waitForTimeout(1000);
    await shoot(guest);
    await guest.waitForTimeout(850);
    const trace = await guest.evaluate(() => window.framesSeen.filter(f=>f.type==='snapshot'));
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
    for(const quality of ['low','high','medium']){
      await click(host,'settings');
      await click(host,'quality:'+quality);
      await host.click('[type=submit]');
      await host.waitForFunction(q=>JSON.parse(localStorage.getItem('putt.settings.v1'))?.quality===q,quality);
      await host.waitForTimeout(500);
      assert.equal(await host.evaluate(()=>document.querySelector('canvas').width),quality==='low'?1024:1280);
    }
    for (const id of ['fork', 'coliseum', 'islands', 'bastion', 'meadow']) {
      await click(host, 'course:' + id);
      await host.waitForTimeout(650);
      await snap(host, id);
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
    await start(host, 'start_solo');
    await phase(host, 'PARTY_BOX');
    assert.equal(new Set(await host.locator('.card strong').allTextContents()).size, 6);
    await host.mouse.move(375,298);
    await host.waitForTimeout(650);
    assert.equal(await host.locator('.race-pointer:visible').count(),4);
    await snap(host,'party');
    await pick(host,/^Мост$/);
    await phase(host, 'BUILD_PHASE');
    await host.waitForTimeout(1100);
    assert.equal(await host.locator('.selection img').count(), 1);
    await place(host,true,'build');
    await check(host,false);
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
    await phase(host,'PARTY_BOX');
    await pick(host,/^(Бампер|Пила|Вентилятор)$/);
    await phase(host,'BUILD_PHASE');
    await host.waitForTimeout(1300);
    await place(host,false,'build-layer');
    await check(host,true);
    await phase(host,'PLAY_PHASE');
    await check(host,true);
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
