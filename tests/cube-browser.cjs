const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},offline:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const atMoves=n=>page.waitForFunction(n=>document.querySelector('#move').textContent.startsWith('已行 '+n+' 手'),n,{timeout:45000});
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href+'#cube');
    assert.equal(await page.locator('#mini-coord').textContent(),'386 点');
    await page.click('#cube-challenge');
    assert.equal(await page.locator('#mini-coord').textContent(),'98 点');
    assert.equal(await page.locator('#cube-version').textContent(),'cube 4.2');
    assert.equal(await page.locator('[data-side="2"]').getAttribute('aria-pressed'),'true');
    await page.locator('#board').press('ArrowRight');
    await page.locator('#board').press('Enter');
    await atMoves(2);
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
    const game=JSON.parse(await fs.readFile(await download.path(),'utf8'));
    assert.equal(game.computerModel.version,'cube 4.2');
    assert.equal(game.computerModel.visits,96);
    assert.equal(game.computerColor,'white');
    assert.equal(game.size,5);
    await page.click('[data-side="1"]');await atMoves(1);
    await page.click('[data-side="2"]');await atMoves(2);
    await page.reload();await atMoves(2);
    await page.click('#undo');await atMoves(0);
    await page.click('#pass');await page.click('[data-size="cube"]');
    await atMoves(0);
    await page.click('[data-size="cube5"]');await atMoves(2);
    assert.deepEqual(errors,[]);
    console.log('Offline 5x5: both colours, legal moves, export, undo, reload and size switch passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
