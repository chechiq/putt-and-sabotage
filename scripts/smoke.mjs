import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const out = 'node_modules/.qa';
await mkdir(out, { recursive: true });
const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  headless: true,
  args: process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
const report = (x) => {
  console.error(x);
  errors.push(x);
};
page.on('pageerror', (e) => report(e.stack));
page.on('console', (m) => {
  if (m.type() === 'error') report(m.text());
  if (m.type() === 'warning') console.warn(m.text().slice(0, 200));
});
page.on('requestfailed', (r) => report([r.url(), r.failure()]));
page.on('response', (r) => {
  if (r.status() >= 400) report([r.status(), r.url()]);
});
const snap = async (name) => {
  await page.waitForTimeout(800);
  await page.screenshot({ path: out + '/' + name + '.png' });
  console.log(name, await page.locator('body').innerText());
};
const phase = async (name) =>
  page.locator('#putt-ui[data-phase="' + name + '"]').waitFor({ state: 'attached', timeout: 45000 });
try {
  await page.addInitScript(() => {
    const Context = window.AudioContext;
    window.AudioContext = class extends Context {
      constructor(...args) {
        super(...args);
        window.testAudio = this;
      }
    };
  });
  await page.goto(url);
  await phase('LOBBY');
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => !!document.querySelector('canvas').getContext('webgl2')));
  await snap('lobby');
  await page.locator('[data-action=start_solo]').click();
  await phase('PARTY_BOX');
  await snap('party');
  assert.equal(await page.evaluate(() => window.testAudio?.state), 'running');
  assert(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('.wasm'))));
  const cards = page.locator('.card:enabled');
  const card = cards.filter({ hasNotText: /Порталы|Бомба/ }).first();
  await card.click();
  await phase('BUILD_PHASE');
  await page.waitForTimeout(1100);
  let placed = false;
  for (const [x, y] of [
    [640, 362],
    [520, 390],
    [732, 323],
    [430, 360],
    [842, 294],
    [600, 356],
  ]) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(180);
    if (await page.locator('.selection small:not(.invalid)').count()) {
      await snap('build');
      await page.mouse.click(x, y);
      await page.waitForTimeout(100);
      if ((await page.locator('.selection img').count()) === 0) {
        placed = true;
        break;
      }
    }
  }
  assert(placed);
  await phase('PLAY_PHASE');
  await snap('play');
  await page.locator('.taunts summary').click();
  await page.locator('[data-action="taunt:1"]').click();
  assert.match(await page.locator('.strokes').innerText(), /0\/8/);
  await page.mouse.move(640, 350);
  await page.mouse.down();
  await page.mouse.move(637, 529, { steps: 7 });
  await page.waitForTimeout(160);
  assert.match(await page.locator('.power').innerText(), /%/);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(120);
  assert.match(await page.locator('.strokes').innerText(), /0\/8/);
  await page.mouse.move(640, 350);
  await page.mouse.down();
  await page.mouse.move(643, 537, { steps: 5 });
  await snap('aim');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.strokes')?.textContent.includes('1/8'));
  await page.keyboard.press('Space');
  await snap('shot');
  assert.match(await page.locator('.strokes').innerText(), /потрачен/);
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(550);
  await page.keyboard.up('KeyA');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(700);
  await page.locator('[data-action=exit]').click();
  await page.locator('.modal [type=submit]').click();
  await phase('LOBBY');
  for (const course of ['islands', 'bastion', 'fork', 'coliseum', 'meadow']) {
    await page.locator('[data-action="course:' + course + '"]').click();
    await page.waitForTimeout(400);
  }
  assert.deepEqual(errors, []);
  console.log('PASS', url);
} catch (e) {
  console.error(await page.locator('body').innerText());
  await page.screenshot({ path: out + '/error.png' });
  throw e;
} finally {
  await browser.close();
}
