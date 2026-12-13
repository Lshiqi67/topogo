const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const url=process.env.TOPOGO_URL||pathToFileURL(resolve(__dirname,'../index.html')).href;
const offline=!process.env.TOPOGO_URL;

async function exportGame(page){
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  return JSON.parse(await fs.readFile(await download.path(),'utf8'));
}

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},offline});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      // Check the request sent to the real search worker as well as the saved record.
      window.Worker=class extends Worker {
        postMessage(request,...rest){
          window.lastSearch={version:request.asset?.version,visits:request.visits};
          super.postMessage(request,...rest);
        }
      };
      const key='cube.practice.5.ai.white.cube-4.2';
      if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({
        moves:[],mode:'solid',camera:{yaw:Math.PI/4,tilt:0,roll:0,zoom:1}
      }));
    });
    const atMoves=n=>page.waitForFunction(n=>document.querySelector('#move').textContent.startsWith('已行 '+n+' 手'),n,{timeout:45000});
    await page.goto(url+'#cube');
    assert.equal(await page.locator('#mini-coord').textContent(),'386 点');
    await page.click('#cube-challenge');
    assert.equal(await page.locator('#mini-coord').textContent(),'98 点');
    assert.equal(await page.locator('#cube-version').textContent(),'cube 4.2');
    assert.equal(await page.locator('[data-side="2"]').getAttribute('aria-pressed'),'true');
    // With two faces squarely in view the left face's centre lies just
    // inside 30% of the canvas width. Click after its hover preview paints.
    const board=page.locator('#board');
    await board.scrollIntoViewIfNeeded();
    const box=await board.boundingBox(),x=box.x+box.width*.285,y=box.y+box.height/2;
    await page.mouse.move(x,y);
    await page.waitForFunction(()=>document.querySelector('#cursor-label').textContent==='(0, 0, 2)');
    await page.mouse.click(x,y);
    await atMoves(2);
    const game=await exportGame(page);
    assert.equal(game.computerModel.version,'cube 4.2');
    assert.equal(game.computerModel.visits,96);
    assert.equal(game.computerColor,'white');
    assert.equal(game.size,5);
    assert.deepEqual(game.moves[0],[0,0,2]);
    assert.deepEqual(await page.evaluate(()=>window.lastSearch),{version:'cube 4.2',visits:96});
    const games=new Map([['standard',game]]);
    for(const [level,version,visits,direction] of [
      ['easy','cube 4.2',24,'ArrowRight'],
      ['challenge','R5B',96,'ArrowDown']
    ]){
      await page.selectOption('#difficulty',level);
      await atMoves(0);
      assert.equal(await page.textContent('#cube-version'),version);
      await board.press(direction);
      await board.press('Enter');
      await atMoves(2);
      assert.deepEqual(await page.evaluate(()=>window.lastSearch),{version,visits});
      const saved=await exportGame(page);
      assert.equal(saved.computerModel.version,version);
      assert.equal(saved.computerModel.visits,visits);
      assert.equal(saved.computerColor,'white');
      assert.equal(saved.moves.length,2);
      games.set(level,saved);
    }
    assert.notDeepEqual(games.get('easy').moves[0],games.get('challenge').moves[0]);
    await page.reload();await atMoves(2);
    assert.equal(await page.inputValue('#difficulty'),'challenge');
    for(const level of ['challenge','easy','standard']){
      await page.selectOption('#difficulty',level);
      await atMoves(2);
      assert.deepEqual(await exportGame(page),games.get(level));
    }
    await page.click('[data-side="1"]');await atMoves(1);
    await page.click('[data-side="2"]');await atMoves(2);
    await page.reload();await atMoves(2);
    await page.click('#undo');await atMoves(0);
    await page.click('#pass');await page.click('[data-size="cube"]');
    await atMoves(0);
    await page.click('[data-size="cube5"]');await atMoves(2);
    assert.deepEqual(errors,[]);
    // Touch browsers deliver a tap without a preceding mouse hover.
    const touch=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,offline});
    touch.on('pageerror',e=>errors.push(e.message));
    await touch.addInitScript(()=>{
      localStorage.setItem('topology.practice.cube5.side','0');
      localStorage.setItem('cube.practice.5',JSON.stringify({moves:[],camera:{yaw:0,tilt:0,roll:0,zoom:1}}));
    });
    await touch.goto(url+'#cube5');
    const surface=touch.locator('#board');
    await surface.scrollIntoViewIfNeeded();
    const bounds=await surface.boundingBox();
    await touch.touchscreen.tap(bounds.x+bounds.width/2+5,bounds.y+bounds.height/2+3);
    assert.match(await touch.textContent('#move'),/已行 1 手.*\(0, 0, 2\)/);
    // Hold the black stone until its liberties appear. Releasing must not play.
    const session=await touch.context().newCDPSession(touch);
    const center={x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[center]});
    await touch.waitForFunction(()=>document.querySelector('#cursor-label').textContent.includes('1 子 4 气'));
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await session.detach();
    assert.match(await touch.textContent('#move'),/^已行 1 手/);
    assert.equal(await touch.textContent('#message'),'');
    await touch.tap('#help');
    await touch.check('#confirm-move');
    await touch.tap('#rules-dialog button');
    const target=await surface.boundingBox();
    const nextX=target.x+target.width/2+Math.min(target.width,target.height)*.18;
    const nextY=target.y+target.height/2;
    await touch.touchscreen.tap(nextX,nextY);
    await touch.waitForFunction(()=>document.querySelector('#cursor-label').textContent.includes('再点确认'));
    assert.match(await touch.textContent('#move'),/^已行 1 手/);
    await touch.touchscreen.tap(nextX,nextY);
    assert.match(await touch.textContent('#move'),/已行 2 手.*\(1, 0, 2\)/);
    assert.deepEqual(errors,[]);
    console.log(offline?'Offline':'Hosted','5x5: real AI at all three levels, saved games, both colours, undo, size switch, touch confirmation and liberty inspection passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
