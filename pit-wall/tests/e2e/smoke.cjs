// Browser smoke test: daily drill (shot clock, timeout, call, stars, Run it back), Career,
// offline reload, a full weekend with a what-if rule, and a quick drill, on phone and desktop.
// Usage: npm run build && npx vite preview --port 4173 & node tests/e2e/smoke.cjs
// Env: BASE_URL (default http://localhost:4173/), SHOTS (screenshot folder, default shots/),
// DESKTOP_ONLY=1 to skip the phone run. Exits 1 on any page error or failed step.
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:4173/';
const OUT = process.env.SHOTS || 'shots/';
require('node:fs').mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(...a);
(async () => {
  const b = await chromium.launch();
  const errors = [];
  const run = async (name, ctxOpts, fn) => {
    const ctx = await b.newContext(ctxOpts);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`);
    });
    await p.goto(BASE);
    try {
      await fn(p, ctx);
    } catch (e) {
      errors.push(`${name} FAILED: ${e.message.split('\n')[0]}`);
      await p.screenshot({ path: OUT + name + '-fail.png' }).catch(() => {});
    }
    await ctx.close();
  };

  // Phone: the daily drill, end to end.
  if (!process.env.DESKTOP_ONLY) await run('iphone', { ...devices['iPhone 14'] }, async (p, ctx) => {
    await p.waitForSelector('.daily', { timeout: 20000 });
    await p.screenshot({ path: OUT + 'm0-home.png' });
    await p.locator('.daily').click();
    await p.getByRole('button', { name: 'Lights out' }).waitFor({ timeout: 20000 });
    await p.screenshot({ path: OUT + 'm1-brief.png' });
    await p.getByRole('button', { name: 'Lights out' }).click();
    await p.waitForSelector('.shotclock');
    const secs = async () => (await p.locator('.shotclock .secs').textContent()).trim();
    const lapNow = async () => (await p.locator('.topbar').textContent()).match(/(\d+)\s*\/\s*\d+/)?.[1];
    const s0 = await secs();
    const l0 = await lapNow();
    await p.waitForTimeout(2500);
    const s1 = await secs();
    log('clock', s0, '->', s1, 'lap', l0);
    await p.screenshot({ path: OUT + 'm2-clock.png' });
    // Timeout stops the clock.
    await p.getByRole('button', { name: /Timeout/ }).click();
    await p.waitForTimeout(1200);
    log('timeout shows', await secs());
    await p.screenshot({ path: OUT + 'm3-timeout.png' });
    await p.getByRole('button', { name: 'Resume' }).click();
    // Box the first car on the first offered compound.
    await p.locator('.mobile .car').first().locator('.boxbtn').first().click();
    if (await p.getByRole('button', { name: 'Box anyway' }).count()) await p.getByRole('button', { name: 'Box anyway' }).click();
    await p.screenshot({ path: OUT + 'm4-call.png' });
    // Let the clock run the laps out by itself (with an early snap now and then).
    let lapsSeen = new Set();
    for (let k = 0; k < 120; k++) {
      await p.waitForTimeout(500);
      if (await p.locator('.outcome').count()) break;
      lapsSeen.add(await lapNow().catch(() => null));
      if (k === 30) log('auto laps after 15 s', [...lapsSeen].join(','));
      if (k > 30 && k % 6 === 0) await p.getByRole('button', { name: /Next lap/ }).click().catch(() => {});
    }
    await p.waitForSelector('.outcome', { timeout: 60000 });
    await p.waitForTimeout(800);
    log('outcome:', (await p.locator('.outcome').textContent()).replace(/\s+/g, ' ').slice(0, 300));
    await p.screenshot({ path: OUT + 'm5-outcome.png', fullPage: true });
    log('daily state', await p.evaluate(() => localStorage.getItem('pitwall.daily')));
    // Run it back: brief appears again.
    await p.getByRole('button', { name: 'Run it back' }).click();
    await p.getByRole('button', { name: 'Lights out' }).waitFor({ timeout: 20000 });
    log('run it back ok');
    // Home shows the daily done and the streak.
    await p.goto(BASE);
    await p.waitForSelector('.daily');
    log('home daily:', (await p.locator('.daily').textContent()).replace(/\s+/g, ' '));
    // Career screen.
    await p.getByRole('button', { name: /Career/ }).click();
    await p.waitForSelector('.drillrow');
    log('career rows', await p.locator('.drillrow').count(), 'seasons', (await p.locator('.seasons').textContent()).replace(/\s+/g, ' '));
    await p.screenshot({ path: OUT + 'm6-career.png' });
    await p.locator('.seasons button').nth(1).click();
    log('second season rows (locked?)', await p.locator('.drillrow').count());
    await p.screenshot({ path: OUT + 'm7-career-locked.png' });
    // Offline: reload with the network off.
    await p.waitForTimeout(1500);
    await ctx.setOffline(true);
    await p.reload();
    await p.waitForSelector('.daily', { timeout: 20000 });
    log('offline home ok');
    await ctx.setOffline(false);
  });

  // Desktop: full weekend with a what-if rule.
  await run('desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, async (p) => {
    await p.waitForSelector('.daily', { timeout: 20000 });
    await p.screenshot({ path: OUT + 'd0-home.png' });
    await p.getByRole('button', { name: /Full weekend/ }).click();
    await p.locator('.seasons button', { hasText: '2024' }).click();
    await p.locator('.racecard', { hasText: 'Monaco' }).click();
    await p.locator('.teamcard', { hasText: 'Ferrari' }).click();
    await p.screenshot({ path: OUT + 'd1-rules.png' });
    await p.locator('.whatif', { hasText: 'Two-stop rule' }).click();
    await p.getByRole('button', { name: 'Start with what-if rules' }).click();
    await p.waitForSelector('text=Run plan for Q1', { timeout: 20000 });
    await p.screenshot({ path: OUT + 'd2-quali.png' });
    for (const q of ['Run Q1', 'Run Q2', 'Run Q3']) await p.getByRole('button', { name: q }).click().catch(() => {});
    await p.getByRole('button', { name: 'Go to the grid' }).click();
    await p.waitForSelector('.topbar');
    await p.keyboard.press('f');
    for (let k = 0; k < 400; k++) {
      await p.waitForTimeout(400);
      if (await p.locator('.gradebox').count()) break;
      if (k % 3 === 2) await p.keyboard.press('Space');
    }
    await p.waitForSelector('.gradebox', { timeout: 30000 });
    await p.waitForTimeout(800);
    log('weekend grade:', (await p.locator('.gradebox').textContent()).replace(/\s+/g, ' ').slice(0, 200));
    await p.screenshot({ path: OUT + 'd3-results.png', fullPage: true });
    // Quick drill on desktop.
    await p.goto(BASE);
    await p.getByRole('button', { name: /Quick drill/ }).click();
    await p.getByRole('button', { name: 'Lights out' }).click({ timeout: 20000 });
    await p.waitForSelector('.shotclock');
    await p.screenshot({ path: OUT + 'd4-quick.png' });
    log('quick drill ok');
  });
  await b.close();
  log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) process.exitCode = 1;
})();
