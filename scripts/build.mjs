import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const read = async name => (await readFile(new URL('../src/'+name,import.meta.url),'utf8')).replaceAll('\r\n','\n');

// Keep the downloadable board self-contained so it also works from file://.
export async function practicePage(training=false){
  const modules=[
    ['rules','points,faces,neighbors,createCubeGrid,createGoRules,fresh,advance,group,countArea'],['torus-game','points,neighbors,pointId,columns,rows,letters,rules,coordinate'],
    ['sphere-game','sphere'],['projective-game','projective'],['gomoku','createGomokuRules'],['practice-boards','boards,cubeBoard'],['practice-geometry','mesh,boardShape'],['torus-model','makeModel'],['projective-map','makeProjectiveMap'],['torus-map','makeMap']
  ];
  const workerModules=modules.slice(0,6);
  const cubeModels=[['cube-model-version','cubeModel'],['cube-models','cubeModel,cubeR5B,matchesCubeAsset']];
  const entry=training?'training-ui':'torus';
  modules.push(['training-referee','newRecord,replay,readFight,adjudicate,validateSetup']);
  if(training)modules.push(['training-problems','problems']);
  else{
    modules.splice(1,0,['go-ai','chooseGoMove,rankGoMoves'],['go-search','searchGoMove'],['gomoku-ai','chooseGomokuMove'],['ai-worker','createComputerWorker']);
    modules.push(...cubeModels,['cube-opponent','loadCubeWeights,cubeWorker']);
  }
  modules.push(['stone-sound','setupStoneSound'],[entry,'']);
  const script=await bundle(modules);
  const worker=training?'':await bundle([...workerModules,['training-referee','adjudicate'],['search','chainLiberties,searchPosition,pickMove'],
    ...cubeModels,['cube-network','createCubeNetwork'],['cube-worker','']]);
  const css=await read('torus.css');
  const trainingCss=training?await read('training.css'):'';
  return (await read(training?'training.html':'torus.html')).replace('<link rel="stylesheet" href="./torus.css">',()=>'<style>'+css+'</style>')
    .replace('<link rel="stylesheet" href="./training.css">',()=>'<style>'+trainingCss+'</style>')
    .replace('<!-- cube worker -->',()=>'<script type="text/plain" id="cube-worker-source">'+worker+'</script>')
    .replace('<script type="module" src="./'+entry+'.mjs"></script>',()=>'<script>\n(()=>{\n'+script+'\n})();\n</script>');
}
async function bundle(modules){
  const scripts=[];
  const symbol=name=>'module_'+name.replaceAll('-','_');
  for(const [name,exports] of modules){
    const source=(await read((name==='search'?'../training/':'')+name+'.mjs'))
      .replace(/^import \* as (\w+) from '\.\/([\w-]+)\.mjs';/gm,(_,name,dep)=>'const '+name+'='+symbol(dep)+';')
      .replace(/^import \{([^}]+)\} from '(?:\.\/|\.\.\/(?:src|training)\/)([\w-]+)\.mjs';/gm,(_,names,dep)=>'const {'+names+'}='+symbol(dep)+';')
      .replace(/^export \{.*\};$/gm,'').replace(/^export (?=(?:async function|function|const) )/gm,'');
    scripts.push('const '+symbol(name)+'=(()=>{\n'+source+'\nreturn {'+exports+'};\n})();');
  }
  return scripts.join('\n');
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  for(const file of ['index.html','training.html']){
    const output=new URL('../'+file,import.meta.url);
    const html=await practicePage(file==='training.html');
    if(process.argv.includes('--check')){
      const published=(await readFile(output,'utf8')).replaceAll('\r\n','\n');
      if(html!==published)throw Error(file+' differs from the sources. Run node scripts/build.mjs.');
      console.log(file+' matches src/');
    }else await writeFile(output,html);
  }
}
