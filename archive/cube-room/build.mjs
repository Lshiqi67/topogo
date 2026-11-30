import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const files={'/':'index.html','/style.css':'style.css','/client.mjs':'client.mjs','/rules.mjs':'rules.mjs','/board.mjs':'board.mjs','/practice':'practice.html'};
const assets={};
for(const [route,file] of Object.entries(files)){
  const type=file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript';
  assets[route]=[type,await readFile(file,'utf8')];
}
const core=assets['/rules.mjs'][1].replace(/^export \{.*\};$/m,'');
const rooms=(await readFile('room.mjs','utf8')).replace(/^import .+?;\s*/,'');
const handler=`
const assets=JSON.parse(${JSON.stringify(JSON.stringify(assets))});
export default {async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(path.startsWith('/api/rooms/'))return roomApi(request,env.DB);
  const asset=Object.hasOwn(assets,path)&&assets[path];
  if(!asset || !['GET','HEAD'].includes(request.method))return new Response('Not found',{status:404});
  return new Response(request.method==='HEAD'?null:asset[1],{headers:{'content-type':asset[0]+'; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'same-origin','cache-control':'no-cache'}});
}};`;
await mkdir('dist/server',{recursive:true});
await writeFile('dist/server/index.js',[core,rooms,handler].join('\n'));
