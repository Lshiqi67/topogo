const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const url=process.env.TOPOGO_URL||pathToFileURL(resolve(__dirname,'../index.html')).href;

async function answer(page,button,accept=true){
  const dialog=page.waitForEvent('dialog').then(async d=>{
    assert.equal(d.type(),'confirm');
    if(accept)await d.accept();else await d.dismiss();
  });
  await Promise.all([dialog,page.click(button)]);
}
async function exported(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  return JSON.parse(await readFile(await file.path(),'utf8'));
}
async function checkEnded(page){
  assert.equal(await page.textContent('#turn'),'对局已结束');
  assert.equal(await page.textContent('#board-turn'),'对局已结束');
  assert.ok(!await page.isVisible('#end-game'));
  assert.ok(await page.isEnabled('#export'));
}

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({offline:!process.env.TOPOGO_URL});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));

    // Exercise the actual control on each topology and on each supported game.
    for(const key of ['cube5','cube','torus','mobius','mobius-single','klein','projective','sphere']){
      await page.goto(url+'#'+key);
      if(key==='cube5')await page.click('[data-side="0"]');
      const games=await page.isVisible('#game-switch')?['go','gomoku']:['go'];
      for(const game of games){
        if(games.length>1)await page.click('[data-game="'+game+'"]');
        await answer(page,'#end-game');
        await checkEnded(page);
      }
    }

    await page.goto(url+'#torus');
    await page.click('[data-game="go"]');
    await page.click('#new');
    await page.click('#pass');
    await answer(page,'#end-game',false);
    assert.ok(await page.isVisible('#end-game'));
    await page.click('#pass');
    assert.equal(await page.textContent('#turn'),'死活确认');
    await answer(page,'#end-game');
    await page.reload();
    await checkEnded(page);
    const stopped=await exported(page);
    assert.deepEqual(stopped.moves,['pass','pass']);
    assert.equal(stopped.endReason,'manual');
    assert.equal(stopped.result,null);
    assert.equal(stopped.confirmed,0);
    assert.ok(!await page.isVisible('#finish'));
    await page.locator('#board').press('ArrowRight');
    await page.locator('#board').press('Enter');
    assert.match(await page.textContent('#move'),/^已行 2 手/);

    await answer(page,'#new');
    await page.click('#pass');await page.click('#pass');await page.click('#finish');
    await page.reload();
    const scored=await exported(page);
    assert.ok(scored.result);
    assert.equal(scored.confirmed,3);
    assert.equal(scored.endReason,undefined);
    assert.ok(!await page.isVisible('#end-game'));

    // Restore a legacy finished Gomoku game; its winning line takes precedence.
    await page.click('[data-game="gomoku"]');
    await page.evaluate(()=>localStorage.setItem('torus.practice.24x10.v1.gomoku.v1',
      JSON.stringify({moves:[0,24,1,48,2,72,3,96,4]})));
    await page.reload();
    assert.ok(!await page.isVisible('#end-game'));
    const win=await exported(page);
    assert.equal(win.result,'黑方胜');
    assert.equal(win.winningPoints.length,5);
    assert.equal(win.endReason,undefined);
    await page.selectOption('#opponent','2');
    await answer(page,'#end-game');
    const stoppedGomoku=await exported(page);
    assert.equal(stoppedGomoku.endReason,'manual');
    assert.equal(stoppedGomoku.result,null);
    assert.equal(stoppedGomoku.computerColor,'white');
    assert.deepEqual(stoppedGomoku.moves,[]);

    // Deliver a late worker reply deterministically, even after terminate().
    const ai=await browser.newPage({offline:!process.env.TOPOGO_URL});
    ai.on('pageerror',e=>errors.push(e.message));
    await ai.addInitScript(()=>{
      localStorage.setItem('topology.practice.cube5.side','1');
      window.Worker=class{
        postMessage(){window.pendingReply=this;}
        terminate(){this.terminated=true;}
      };
    });
    await ai.goto(url+'#cube5');
    await ai.waitForFunction(()=>Boolean(window.pendingReply));
    await answer(ai,'#end-game');
    assert.ok(await ai.evaluate(()=>window.pendingReply.terminated));
    await ai.evaluate(()=>window.pendingReply.onmessage({data:{move:0}}));
    await checkEnded(ai);
    const stoppedAi=await exported(ai);
    assert.deepEqual(stoppedAi.moves,[]);
    assert.equal(stoppedAi.computerColor,'black');
    assert.equal(stoppedAi.computerModel.version,'cube 4.2');
    assert.equal(stoppedAi.endReason,'manual');
    await ai.reload();await checkEnded(ai);
    await ai.click('[data-side="2"]');
    assert.equal(await ai.textContent('#turn'),'轮到你执黑');
    await ai.click('[data-side="1"]');await checkEnded(ai);
    assert.deepEqual(errors,[]);
    console.log('Manual ending, cancellation, restore/export, new game, AI interruption and normal results passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
