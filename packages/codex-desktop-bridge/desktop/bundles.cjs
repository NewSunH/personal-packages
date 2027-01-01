'use strict';
// Build time only. Use the parser shipped with the build's Node, never load
// upstream code into Node. Pin the export/call shapes; chunk numbers may vary.
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const fs = require('node:fs');
const path = require('node:path');
const signatures={
  signals:['KQsa:(function(','Pv0t:(function('],
  renderer:['localConversation.moveToHostWorktree.error.rolloutMissing'],
  sidebar:['sidebarElectron.archiveProjectThreads','localConversation.moveToLocal.warning.threadSwitchFailed'],
  footer:['localConversation.moveToHostWorktree.modal.detachedSubtitleExistingWorktree'],
  dropdown:['local_remote_dropdown','finishCurrentHandoffTooltip'],
};
function modules(source) {
  const tree=acorn.parse(source,{sourceType:'module',ecmaVersion:'latest'});
  const tables=tree.body.flatMap(s=>s.declaration?.declarations??[])
    .filter(v=>v.id.name==='__webpack_modules__' && v.init?.type==='ObjectExpression');
  if (tables.length!==1) throw Error('Unexpected Webpack exports');
  return tables[0].init.properties;
}
function findModules(folder) {
  const hits={};
  for(const name of fs.readdirSync(folder)) {
    if(!name.endsWith('.js'))continue;
    const file=path.join(folder,name),src=fs.readFileSync(file,'utf8');
    for(const [key,words] of Object.entries(signatures)) {
      if(!src.includes("__webpack_modules__")||!words.every(w=>src.includes(w))) continue;
      const matches=modules(src).filter(p=>p.value?.type==='FunctionExpression'&&
        p.value.params.length===3 && src.slice(p.start,p.end).includes(words.at(-1)));
      if (!matches.length) continue;
      if(matches.length!==1 || hits[key]) throw Error('Ambiguous Desktop module: '+key);
      const factory=matches[0].value;
      if(!factory.body.body.some(n=>n.type==='VariableDeclaration'))
        throw Error('Unsupported factory: '+key);
      hits[key]=file;
    }
  }
  for(const k of Object.keys(signatures)) if(!hits[k]) throw Error('Missing Desktop module: '+k);
  if(new Set(Object.values(hits)).size!==Object.keys(signatures).length)throw Error('Desktop module layout changed');
  return hits;
}
module.exports={findModules,modules};
if(require.main===module) {
  const paths=findModules(process.argv[2]);
  process.stdout.write(JSON.stringify(paths));
}
