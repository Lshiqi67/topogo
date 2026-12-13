import {cubeModel,cubeR5B,matchesCubeAsset} from './cube-models.mjs';

// Check the exported data once per download, in addition to matching the source checkpoint.
const payloadHashes=new Map([
  [cubeModel.version,'8a685b2f3bbbc778e6ceb34248912c60445e92c6bf5a35db3a3032a40b1666a1'],
  [cubeR5B.version,'e9e1823f538f43f850266a12551ee10e93e2eac363a392c8c9a7fe0711d81200']
]);
async function verifyPayload(asset,model){
  if(!matchesCubeAsset(asset,model))throw Error('下载的模型版本不匹配');
  if(globalThis.crypto?.subtle){
    const {offsets,kernel,weights}=asset;
    const bytes=new TextEncoder().encode(JSON.stringify({offsets,kernel,weights}));
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    const hex=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(hex!==payloadHashes.get(model.version))throw Error('模型权重校验失败');
  }
  return asset;
}

const loading=new Map();
export function loadCubeWeights(model=cubeModel){
  if(loading.has(model.version))return loading.get(model.version);
  const script=document.createElement('script');
  const bundled=document.getElementById('cube-worker-source');
  script.src=(bundled?'./assets/':'../assets/')+model.asset;
  const download=new Promise((resolve,reject)=>{
    script.onload=()=>resolve(verifyPayload(globalThis.topogoCubeWeights,model));
    script.onerror=()=>reject(Error('未能读取模型权重文件'));
    document.head.append(script);
  }).catch(error=>{
    loading.delete(model.version);
    throw error;
  }).finally(()=>script.remove());
  loading.set(model.version,download);
  return download;
}
export function cubeWorker(){
  const inline=document.getElementById('cube-worker-source');
  if(!inline)return new Worker('./cube-worker.mjs',{type:'module'});
  const url=URL.createObjectURL(new Blob([inline.textContent],{type:'text/javascript'}));
  try{return new Worker(url);}finally{URL.revokeObjectURL(url);}
}
