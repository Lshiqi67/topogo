import {cubeModel} from './cube-model-version.mjs';

let loading;
export function loadCubeWeights(){
  if(loading)return loading;
  const script=document.createElement('script');
  const bundled=document.getElementById('cube-worker-source');
  script.src=(bundled?'./assets/':'../assets/')+cubeModel.asset;
  loading=new Promise((resolve,reject)=>{
    script.onload=()=>{
      const asset=globalThis.topogoCubeWeights;
      if(asset?.version===cubeModel.version&&asset.checkpointSha256===cubeModel.checkpointSha256&&asset.steps===cubeModel.steps)resolve(asset);
      else reject(Error('下载的模型版本不匹配'));
    };
    script.onerror=()=>reject(Error('未能读取模型权重文件'));
    document.head.append(script);
  }).catch(error=>{loading=null;throw error;}).finally(()=>script.remove());
  return loading;
}
export function cubeWorker(){
  const inline=document.getElementById('cube-worker-source');
  if(!inline)return new Worker('./cube-worker.mjs',{type:'module'});
  const url=URL.createObjectURL(new Blob([inline.textContent],{type:'text/javascript'}));
  try{return new Worker(url);}finally{URL.revokeObjectURL(url);}
}
