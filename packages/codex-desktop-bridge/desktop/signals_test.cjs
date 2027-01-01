'use strict';
// Resolve the actual Desktop signal family and both React read hooks. Stub
// React scheduling and the lowest-level signal store, not the hook contract.
const fs=require('node:fs'), assert=require('node:assert/strict'), vm=require('node:vm');
const [rendererPath,composerPath,commonPath]=process.argv.slice(2);
const src=fs.readFileSync(rendererPath,'utf8');
const composer=fs.readFileSync(composerPath,'utf8');
const common=fs.readFileSync(commonPath,'utf8');
const scope={id:'app'}, chain=new Map([[scope.id,{token:scope,familyBindings:new Map()}]]);
const jsx=(type,props)=>({type,props});
const mocks={
  PsLZ:{useMemo:f=>f(),useLayoutEffect:()=>{},useSyncExternalStore:(_,get)=>get(),use:()=>null,useState:value=>[value,()=>{}]},
  Kkz8:{jsx,jsxs:jsx},tB0X:{c:n=>Array(n).fill(Symbol.for('react.memo_cache_sentinel'))},
  Ne9G:{f:()=>chain},VcGF:{g:()=>({})},Tipu:{G:()=>({})},VsII:{S:()=>{},T:()=>{}},
  blRf:{f:()=>()=>{}}, DUEI:{n:{createSubscriberStore:(_,getSnapshot)=>({getSnapshot})}},
  mwjS:{C:(_,node,chain,initial,subscribe)=>{
    let value=initial({});
    subscribe({set:next=>{value=next;}});
    return {[load('QfSG')._]:true,get:()=>value};
  }},
  wEbs:{x:[{hostId:'remote-ssh-discovered:clab'}]},udaI:{U:()=>null},
  G6yb:{A:'menu',m:{Title:'title',Item:'item'}},mIrB:{$:'button'},
};
const ids=new Set('KQsa qGAT Ljmg Pv0t NfLf VhEz h31I n72N u2yK Hfkn Ilxk XHfn weLS zYXy fUEb QfSG'.split(' '));
function load(id) {
  if(!ids.has(id)||mocks[id])return mocks[id]??{};
  const text=common.includes(id+':(function(')?common:src;
  const begin=text.indexOf(id+':(function(');
  assert.ok(begin>=0,'missing '+id);
  const end=text.slice(begin).search(/\}\),[a-zA-Z0-9$_"]+:\(function\(/);
  assert.ok(end>=0,'missing boundary for '+id);
  const mod=vm.runInNewContext('({'+text.slice(begin,begin+end+2)+'})')[id];
  const result=mocks[id]={};
  mod({},result,load);
  return result;
}
load.d=(out,getters,values)=>{for(const [key,get] of Object.entries(getters))Object.defineProperty(out,key,{get});Object.assign(out,values);};
const atoms=load('KQsa');
const root='/demo',project={root,hosts:['local','clab'],defaultHost:'local'};
const policy={projects:[project],host:'clab',handoff:[root]};
const envSrc=src.slice(src.indexOf('function environmentManager()'),src.indexOf('async function projectFor(',src.indexOf('function environmentManager()')));
const desktopBridge=vm.runInNewContext(envSrc+'\nenvironmentManager()');
const def=src.match(/const bridgeProjects=[^;]+;/)[0];
let publish;
const family=vm.runInNewContext(def+'bridgeProjects',{
  a:atoms,g:{u:scope},watchBridgeProjects:(_,ctx)=>{publish=ctx.set;},
});
assert.equal(family.kind,'readable-family');
assert.equal(atoms._(family,undefined),null);
publish(policy);
assert.equal(atoms._(family,undefined),policy);
mocks.MnrL={bridgeProjects:family};
const ui=composer.slice(composer.indexOf('function DesktopBridgeFooter('),composer.indexOf('function rb(e)',composer.indexOf('function DesktopBridgeFooter(')));
const footer=vm.runInNewContext(ui+'\nDesktopBridgeFooter',{n:load,desktopBridge});
for(const hostId of ['local','remote-ssh-discovered:clab']){
  mocks.F9p5={K:()=>({cwd:root,hostId})};
  for(const id of ['chat',undefined])assert.equal(footer({id})?.type,'menu','missing Core selector: '+hostId+' '+id);
  mocks.F9p5={K:()=>({cwd:'/other',hostId})};
  assert.equal(footer({id:'chat'}),null);
}
mocks.F9p5={K:()=>({cwd:root,hostId:'local'})};
publish(null);
assert.equal(footer({id:'chat'}),null);
console.log('PASS: native signal family, draft and both local and remote chat selectors');
