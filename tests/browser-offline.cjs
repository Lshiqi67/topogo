const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {chromium} = require('playwright-core');

(async () => {
  const browser = await chromium.launch({...(process.env.BROWSER_PATH ? {executablePath: process.env.BROWSER_PATH} : {channel: 'msedge'}), headless: true});
  try {
    const context = await browser.newContext({offline: true, viewport: {width: 390, height: 844}});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.completedWorkers = 0;
      window.Worker = class extends Worker {
        constructor(url) { super(url); this.addEventListener('message', () => window.completedWorkers++); }
      };
      window.confirm = () => true;
    });
    await page.goto(pathToFileURL(resolve(__dirname, '../index.html')).href + '#torus');
    const select = value => page.selectOption('#opponent', value);
    const waitMoves = n => page.waitForFunction(n => document.querySelector('#move').textContent.startsWith('已行 ' + n + ' 手'), n, {timeout: 8000});
    const click = id => page.locator('#' + id).click();
    async function place() {
      const board = page.locator('#board');
      await board.press('ArrowRight');
      await board.press('Enter');
    }
    await select('1'); await waitMoves(1);
    assert.equal(await page.evaluate(() => completedWorkers), 1);
    assert.equal(await page.inputValue('#go-time'), '1500');
    await page.selectOption('#go-time','4000');
    await page.reload(); await waitMoves(1);
    assert.equal(await page.inputValue('#go-time'),'4000');
    await place();
    await page.selectOption('#go-time','500');
    await waitMoves(3);
    await click('undo'); await waitMoves(1);
    assert.ok(await page.isDisabled('#undo'));
    await place(); await waitMoves(3); await click('undo'); await waitMoves(1);
    await page.reload(); await waitMoves(1); assert.equal(await page.inputValue('#opponent'), '1');
    await select('2'); await waitMoves(0); await place(); await waitMoves(2);
    await page.reload(); await waitMoves(2); await click('undo'); await waitMoves(0);
    await click('pass'); await waitMoves(2); assert.ok(await page.isVisible('#score'));
    await click('resume'); await place(); await waitMoves(4);
    await click('pass'); await waitMoves(6); await click('finish');
    const [file] = await Promise.all([page.waitForEvent('download'), click('export')]);
    assert.ok(file.suggestedFilename().includes('人机对弈'));
    const record = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
    assert.ok(record.result); assert.equal(record.computerColor, 'white');
    await select('0'); await waitMoves(0);
    await page.evaluate(() => {
      const menu = document.querySelector('#opponent');
      menu.value = '1'; menu.onchange(); document.querySelector('#new').click();
      menu.value = '0'; menu.onchange();
    });
    await page.waitForTimeout(150); await waitMoves(0);
    await select('1'); await waitMoves(1);
    for (const name of ['cube','sphere','klein','projective','mobius']) {
      await page.locator('[data-board="' + name + '"]').click(); await waitMoves(1);
      assert.ok(await page.isDisabled('#undo'));
    }
    await page.locator('[data-band-mode="mobius-single"]').click(); await waitMoves(1);
    await page.locator('[data-game="gomoku"]').click(); await waitMoves(0);
    assert.equal(await page.isVisible('#go-time'), false);
    assert.equal(await page.isVisible('#opponent'), true);
    assert.equal(await page.inputValue('#opponent'), '0');
    await select('1'); await waitMoves(1);
    for (const name of ['cube','klein','projective','torus','mobius']) {
      await page.locator('[data-board="' + name + '"]').click(); await waitMoves(1);
      assert.ok((await page.title()).includes('五子棋'));
    }
    await page.locator('[data-band-mode="mobius"]').click(); await waitMoves(1);
    await place(); await waitMoves(3); await click('undo'); await waitMoves(1);
    await select('2'); await waitMoves(0);
    // Undo while a real worker is still searching its reply.
    await page.evaluate(() => {
      const board = document.querySelector('#board');
      for (const key of ['ArrowRight','Enter']) board.dispatchEvent(new KeyboardEvent('keydown',{key}));
      if (!document.querySelector('#turn').textContent.includes('思考')) throw Error('expected computer turn');
      document.querySelector('#undo').click();
    });
    await page.waitForTimeout(1200); await waitMoves(0);
    await place(); await waitMoves(2);
    await page.reload(); await waitMoves(2); assert.equal(await page.inputValue('#opponent'), '2');
    await page.locator('[data-board="torus"]').click();
    await page.evaluate(() => {
      const id=(x,y)=>y*24+(x+24)%24;
      const moves=[id(-2,4),id(8,1),id(-1,4),id(11,5),id(1,4),id(13,7),id(2,4),id(16,0)];
      localStorage.setItem('topology.practice.gomoku.computer','1');
      localStorage.setItem('torus.practice.24x10.v1.gomoku.v1.ai.black',JSON.stringify({moves}));
    });
    await page.reload(); await waitMoves(9);
    assert.equal(await page.textContent('#turn'),'黑方胜');
    const [winFile] = await Promise.all([page.waitForEvent('download'), click('export')]);
    const win = JSON.parse(fs.readFileSync(await winFile.path(),'utf8'));
    assert.equal(win.result,'黑方胜'); assert.equal(win.computerColor,'black');
    assert.equal(win.winningPoints.length,5);
    await click('undo'); await waitMoves(7); assert.equal(await page.textContent('#turn'),'轮到你执白');
    await page.locator('[data-board="mobius"]').click();
    await page.locator('[data-band-mode="mobius-single"]').click();
    await page.locator('[data-game="go"]').click(); await waitMoves(1);
    assert.deepEqual(errors, []);
    console.log('Offline Edge passed: real workers, all six boards, both colors, undo, reload, counting, resume, export, cancellation and game switching.');
    const {boards} = await import('../src/practice-boards.mjs');
    const {chooseGoMove} = await import('../src/go-ai.mjs');
    const samples = [];
    for (const b of Object.values(boards)) {
      const history = [b.rules.fresh()];
      let seed = 911;
      const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32);
      for (const fraction of [0.25, 0.55]) {
        const count = 2 * Math.floor(b.points.length * fraction / 2);
        while (history.length <= count) {
          const j = chooseGoMove(b.neighbors, b.rules, history.slice(-24), random);
          const next = b.rules.advance(history, j);
          assert.equal(typeof next, 'object'); assert.notEqual(next.passes, 2);
          history.push(next);
        }
        const check = await context.newPage();
        await check.addInitScript(({key,moves}) => {
          localStorage.setItem('topology.practice.game','go');
          localStorage.setItem('topology.practice.computer','1');
          localStorage.setItem('topology.practice.go.time','1500');
          localStorage.setItem(key,JSON.stringify({moves,mode:'flat'}));
          window.Worker = class extends Worker {
            constructor(url) {
              const start = performance.now();
              super(url);
              this.addEventListener('message',() => { window.replyMs = performance.now() - start; });
            }
          };
        }, {key:b.storageKey + '.ai.black', moves:history.slice(1).map(s=>s.last)});
        await check.goto(pathToFileURL(resolve(__dirname, '../index.html')).href + '#' + b.id);
        await check.waitForFunction(() => Number.isFinite(window.replyMs));
        samples.push(await check.evaluate(() => Math.round(window.replyMs)));
        await check.close();
      }
    }
    console.log('Offline Go worker turn times (ms), two positions per board:', samples.join(', '));
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
