import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const read = async name => (await readFile(new URL('../src/'+name,import.meta.url),'utf8')).replaceAll('\r\n','\n');

// Keep the downloadable board self-contained so it also works from file://.
export async function practicePage(){
  const modules=[
    ['rules','points,faces,neighbors,createGoRules,fresh,advance,group,countArea'],['go-ai','chooseGoMove,rankGoMoves'],['go-search','searchGoMove'],['gomoku-ai','chooseGomokuMove'],['ai-worker','createComputerWorker'],['torus-game','points,neighbors,pointId,columns,rows,letters,rules,coordinate'],
    ['sphere-game','sphere'],['projective-game','projective'],['gomoku','createGomokuRules'],['practice-boards','boards'],['practice-geometry','mesh,boardShape'],['torus-model','makeModel'],['projective-map','makeProjectiveMap'],['torus-map','makeMap'],['torus','']
  ];
  const scripts=[];
  const symbol=name=>'module_'+name.replaceAll('-','_');
  for(const [name,exports] of modules){
    const source=(await read(name+'.mjs'))
      .replace(/^import \* as (\w+) from '\.\/([\w-]+)\.mjs';/gm,(_,name,dep)=>'const '+name+'='+symbol(dep)+';')
      .replace(/^import \{([^}]+)\} from '\.\/([\w-]+)\.mjs';/gm,(_,names,dep)=>'const {'+names+'}='+symbol(dep)+';')
      .replace(/^export \{.*\};$/gm,'').replace(/^export (?=(?:function|const) )/gm,'');
    scripts.push('const '+symbol(name)+'=(()=>{\n'+source+'\nreturn {'+exports+'};\n})();');
  }
  const css=await read('torus.css');
  return (await read('torus.html')).replace('<link rel="stylesheet" href="./torus.css">',()=>'<style>'+css+'</style>')
    .replace('<script type="module" src="./torus.mjs"></script>',()=>'<script>\n(()=>{\n'+scripts.join('\n')+'\n})();\n</script>');
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const output=new URL('../index.html',import.meta.url);
  const html=await practicePage();
  if(process.argv.includes('--check')){
    const published=(await readFile(output,'utf8')).replaceAll('\r\n','\n');
    if(html!==published)throw Error('index.html differs from the sources. Run node scripts/build.mjs.');
    console.log('index.html matches src/');
  }else await writeFile(output,html);
}
