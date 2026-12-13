const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {parseArgs}=require('node:util');
const {createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||require.resolve('playwright-core',{paths:[process.env.CODEX_MCP_NODE_PATH||process.cwd()]}));

(async()=>{
  const {values}=parseArgs({options:{screenshot:{type:'boolean'},record:{type:'string',multiple:true,default:[]}}});
  const {cubeBoard}=await import('../src/practice-boards.mjs');
  const {problems}=await import('../src/training-problems.mjs');
  const {replay,adjudicate}=await import('../src/training-referee.mjs');
  const browser=await chromium.launch(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{channel:'msedge'});
  try{
    const ctx=await browser.newContext({offline:true,viewport:{width:1280,height:800}});
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href+'#cube');
    await page.getByRole('link',{name:'六面训练棋盘'}).click();
    // Compare the generated download bytes without writing a file for every ply.
    // The final import/export test below still performs a real browser download.
    await page.evaluate(()=>{
      const click=HTMLAnchorElement.prototype.click;
      window.inspectExport=true;
      HTMLAnchorElement.prototype.click=function(){
        if(window.inspectExport&&this.download&&this.href.startsWith('blob:')){
          window.exported=fetch(this.href).then(r=>r.json());
        }else click.call(this);
      };
    });
    async function download(){
      const [file]=await Promise.all([page.waitForEvent('download',{timeout:5000}),page.click('#export')]).catch(async e=>{
        throw Error([e.message,await page.textContent('#position-title'),await page.textContent('#step'),
          await page.textContent('#notice'),...errors].join('\n'));
      });
      return JSON.parse(await readFile(await file.path(),'utf8'));
    }
    let frames=0;
    for(const size of [5,7,9]){
      await page.click('[data-size="'+size+'"]');
      const g=cubeBoard(size), examples=problems(g);
      assert.match(await page.textContent('#summary'),new RegExp(g.points.length+' 个交点'));
      for(const id of ['eye-6-2','ko','snap','seki','prisoner','fence']){
        const p=examples.find(p=>p.id===id);
        await page.selectOption('#problem',id);await page.click('#reference');
        const {history}=replay({...p.record,moves:p.line});
        for(const [ply,s] of history.entries()){
          if(ply)await page.click('#next');
          await page.click('#export');
          const exported=await page.evaluate(()=>window.exported);
          assert.deepEqual(exported.frame,{ply,turn:s.turn,passes:s.passes,last:s.last,taken:s.taken,board:[...s.board]});
          assert.deepEqual(exported.end,adjudicate(g,history));
          if(id==='prisoner'&&s.passes===2){
            assert.deepEqual(exported.end.dead,[p.target]);
            assert.match(await page.textContent('#count-text'),/1 颗已证死子/);
          }
          frames++;
        }
      }
      await page.selectOption('#line','alt');assert.match(await page.textContent('#step'),/0 \/ 5/);
      await page.selectOption('#problem','ko');await page.click('#reference');await page.click('#next');
      const ko=examples.find(p=>p.id==='ko');
      await page.locator('#file').setInputFiles({name:'illegal.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({...ko.record,moves:[ko.line[0],ko.target]}))});
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('立即回提'));
      assert.match(await page.textContent('#step'),/1 \/ 4/);
      const eye=examples.find(p=>p.id==='eye-0-1');
      const state=replay({...eye.record,moves:eye.line}).history.at(-1);
      const suicide=g.neighbors[eye.answers[0]].find(n=>!state.board[n]);
      await page.locator('#file').setInputFiles({name:'suicide.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({...eye.record,moves:[...eye.line,suicide]}))});
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('无气'));
    }
    await page.click('[data-size="5"]');await page.selectOption('#problem','eye-6-1');await page.click('#reference');
    await page.click('#next');await page.click('#solid');
    if(values.screenshot){
      await page.evaluate(()=>scrollTo(0,0));
      await page.screenshot({path:resolve(__dirname,'../assets/cube-training.png'),fullPage:true});
    }
    await page.setViewportSize({width:390,height:844});
    await page.click('#blank');await page.selectOption('#tool','1');
    const board=page.locator('#board');
    await board.press('ArrowRight');await board.press('Enter');
    await page.selectOption('#side','2');await page.selectOption('#tool','play');
    await page.click('#pass');await page.click('#pass');
    assert.match(await page.textContent('#count-text'),/不生成终局标签/);
    await page.evaluate(()=>window.inspectExport=false);
    const saved=await download();assert.equal(saved.setup.length,1);assert.equal(saved.end.labels,null);
    await page.click('#resume');await page.reload();
    assert.match(await page.textContent('#step'),/3 \/ 3/);
    await page.locator('#file').setInputFiles({name:'record.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已导入'));
    assert.match(await page.textContent('#step'),/0 \/ 2/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const input of values.record){
      const path=resolve(input),record=JSON.parse(await readFile(path,'utf8'));
      const {graph,history}=replay(record),last=history.at(-1),ply=record.moves.length;
      await page.locator('#file').setInputFiles(path);
      await page.waitForFunction(p=>document.querySelector('#notice').textContent.startsWith('已导入 '+p+' 手'),ply);
      await page.locator('#scrub').press('End');
      const actual=await download();
      assert.deepEqual(actual.moves,record.moves);
      assert.deepEqual(actual.frame,{ply,turn:last.turn,last:last.last,passes:last.passes,taken:last.taken,board:[...last.board]});
      assert.deepEqual(actual.end,adjudicate(graph,history));
      assert.deepEqual(record.end.labels,adjudicate(graph,history,record.refereeVersion??1).labels);
      const digest=createHash('sha256').update(Buffer.from(actual.frame.board)).digest('hex');
      console.log(record.gameId,record.source,'ply',ply,'boardBytes',last.board.length,'sha256',digest,actual.end.status);
    }
    // Reach the same cross-seam fixture through the ordinary practice page's
    // legal-move save format. Verify its editable marks survive a reload.
    const cube=cubeBoard(9),prisoner=problems(cube).find(p=>p.id==='prisoner');
    const moves=[],practiceHistory=[cube.rules.fresh()];
    function playSetup(move){
      const next=cube.rules.advance(practiceHistory,move);
      assert.equal(typeof next,'object');
      practiceHistory.push(next);moves.push(move);
    }
    for(const [point,color] of prisoner.record.setup){
      if(practiceHistory.at(-1).turn!==color)playSetup(-1);
      playSetup(point);
    }
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href+'#cube');
    await page.evaluate(([key,moves])=>localStorage.setItem(key,JSON.stringify({moves})),[cube.storageKey,moves]);
    await page.reload();
    await page.click('#pass');await page.click('#pass');
    assert.match(await page.textContent('#score'),/已标死子 1 颗/);
    await page.reload();assert.match(await page.textContent('#score'),/已标死子 1 颗/);
    await page.click('#finish');
    const game=await download();
    assert.deepEqual(game.dead,[cube.points[prisoner.target]]);
    assert.equal(game.result,cube.rules.countArea(practiceHistory.at(-1).board,[prisoner.target]).result);

    // Open the actual room record offline, try a different first move, and
    // restore both the original game and the separate training draft.
    const [review]=await Promise.all([ctx.waitForEvent('page'),page.click('#review')]);
    review.on('pageerror',e=>errors.push(e.message));
    await review.waitForURL('**/training.html#review-9');
    const total=game.moves.length;
    assert.match(await review.textContent('#step'),new RegExp(total+' / '+total));
    assert.ok((await review.textContent('#record-info')).includes(game.result));
    const draft=()=>review.evaluate(()=>localStorage.getItem('topogo.training.v1.9'));
    const previous=await draft();
    assert.ok(previous);
    await review.locator('#scrub').press('Home');
    assert.notEqual(game.moves[0],'pass');
    await review.click('#pass');
    assert.equal(await review.textContent('#return-record'),'回到原谱');
    await review.reload();
    assert.match(await review.textContent('#step'),/1 \/ 1/);
    assert.ok(await review.isHidden('#record-info'));
    await review.click('#return-record');
    assert.match(await review.textContent('#step'),new RegExp('0 / '+total));
    await review.click('#return-record');
    assert.equal(await draft(),previous);
    const position=JSON.parse(previous);
    assert.match(await review.textContent('#step'),new RegExp(position.cursor+' / '+position.record.moves.length));
    review.on('dialog',d=>d.accept());
    await review.locator('#file').setInputFiles({name:'game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(game))});
    await review.waitForFunction(()=>document.querySelector('#notice').textContent.startsWith('已导入'));
    await review.locator('#scrub').press('End');
    const [file]=await Promise.all([review.waitForEvent('download'),review.click('#export')]);
    const exported=JSON.parse(await readFile(await file.path(),'utf8'));
    assert.deepEqual(exported.moves,[...moves,-1,-1]);
    assert.deepEqual(exported.originalGame.dead,[prisoner.target]);
    assert.equal(exported.originalGame.result,game.result);
    assert.equal(exported.originalGame.scoreSource,game.scoreSource);
    assert.equal(exported.originalGame.scoreSource,'referee');
    assert.deepEqual(errors,[]);
    console.log(frames+' browser/Node frames match; offline navigation, editing, scoring, import, export and restoration passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
