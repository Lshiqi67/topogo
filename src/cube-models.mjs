import {cubeModel} from './cube-model-version.mjs';

export {cubeModel};
export const cubeR5B={
  version:'R5B',steps:1504,asset:'cube-r5b.js',
  checkpointSha256:'9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce'
};

export function matchesCubeAsset(asset,model){
  return asset?.version===model.version && asset.steps===model.steps &&
    asset.checkpointSha256===model.checkpointSha256;
}
