import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Run the original room UI against an isolated local server and an empty database.
const here=name=>fileURLToPath(new URL(name,import.meta.url));
const db=await mkdtemp(join(tmpdir(),'topogo-archive-'));
const server=spawn(process.execPath,[here('../cube-room/server.mjs')],{
  env:{...process.env,HOST:'127.0.0.1',PORT:'0',CUBE_DATA:db},windowsHide:true,stdio:['ignore','pipe','inherit']
});
const stopped=once(server,'exit');
try{
  let banner='',port;
  for await(const chunk of server.stdout){
    banner+=chunk.toString();
    port=banner.match(/http:\/\/localhost:(\d+)/)?.[1];
    if(port)break;
  }
  if(!port)throw Error('The cube room did not start.');
  for(const name of ['ui-check','solo-check','hotspot-probe-check','peer-game-check']){
    const child=spawn(process.execPath,[here('./'+name+'.mjs')],{windowsHide:true,stdio:'inherit',
      env:{...process.env,CUBE_TEST_ORIGIN:'http://127.0.0.1:'+port+'/'}});
    const [code]=await once(child,'exit');
    if(code!==0)throw Error(name+' failed ('+code+')');
  }
}finally{
  server.kill();
  await stopped;
  await rm(db,{recursive:true,force:true,maxRetries:3});
}
