'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const patch = require('./footer_patch.cjs');
const source=fs.readFileSync(process.argv[2],'utf8');
const s=patch(source);
const id='chat', remote='remote-ssh-discovered:lab', cwd='/workspace/demo';
const jsx=(type,props)=>({type,props});
const js={jsx,jsxs:jsx,Fragment:'fragment'};
const cache={c:()=>Array(400).fill(Symbol.for('react.memo_cache_sentinel'))};
const scope={value:{},get:()=>({pastedTextAttachments:[]})};
const local={id:'local',kind:'local'};
const parts=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const code=parts('function DesktopBridgeFooter','function rx(e)');
const dialog=parts('YxuU(e,t,n){',',rftr(e,t,n)');
test('composer and dialog anchors are unique',()=>{
  assert.throws(()=>patch(s));
  assert.equal(source.split('jsx)(rb,{ownerId:').length,3);
  assert.ok(code.includes('clientThreadId:s,open:p'));
  assert.ok(dialog.includes('desktopBridgeSamePath:e.desktopBridgeSamePath'));
});
async function render({host='local',compact=false,enabled=true,connected=true,status=null,thread=id}={}) {
  let called=null, index=0, first=true;
  const states=[];
  const project={root:cwd,hosts:['local','lab'],defaultHost:'local'};
  const policy={host:'lab',handoff:[cwd],projects:[project]};
  const react={useState(value){
    const key=index++;
    if(first) states[key]=value;
    return [states[key],x=>{states[key]=x;}];
  }};
  const deps={
    Kkz8:js, PsLZ:react, acXn:{}, MnrL:{bridgeProjects:'policy'},KQsa:{g:()=>scope,y:key=>key==='policy'?(enabled?policy:null):(connected?[{hostId:remote}]:[])},
    F9p5:{K:()=>({hostId:host,hostConfig:{...local,id:host},cwd})},wEbs:{},udaI:{U:()=>status?{status}:null},
    slS7:{v:()=>local},YDmo:{V:()=>({request:async({params})=>{
      assert.equal(params.hostConfig.id,'local');
      return {origins:[{dir:cwd,root:cwd,desktopBridgeRemote:enabled?remote:undefined}]};
    }})},G6yb:{A:'menu',m:{Item:'item',Title:'title'}},mIrB:{$:'button'},zi5V:{Ms:x=>x},
    KQ0l:{q:(_,modal,props)=>{called=props;}},YxuU:{R:'modal'},XXLg:{},GJLY:{},
  };
  const ctx={desktopBridge:require('./environments.cjs')(),n:key=>deps[key],o:js,a:cache,l:{g:()=>scope,W:()=>null},eR:{},i:{L:()=>false},
    rf:{m:()=>thread},eU:{},aQ:{V:'permissions'},
    window:{addEventListener:(k,f)=>{listeners[k]=f;},removeEventListener:k=>{delete listeners[k];}}};
  const rb=vm.runInNewContext(code+'\nrb',ctx);
  const {props:{children:[approval,control]}}=rb({conversationId:thread,hideLabel:compact});
  assert.equal(approval.type,'permissions');
  const draw=()=>{index=0;const r=control.type(control.props);first=false;return r;};
  const menu=draw();
  if(!enabled)return menu;
  assert.equal(menu.type,'menu');
  assert.equal(menu.props.triggerButton.type,'button');
  assert.equal(menu.props.triggerButton.props.children.props.children[1],compact?false:host==='local'?'本机':'lab');
  menu.props.onOpenChange(true);
  const opened=draw();
  assert.ok(opened.props.open);
  const items=opened.props.children;
  const select=i=>{if(!items[i].props.disabled)items[i].props.onSelect();};
  assert.equal(items.length,6);
  assert.equal(items[1].props.disabled,true);
  if(connected&&!status){
    select(host==='local'?5:4);
    const selected=draw().props.children.slice(4);
    assert.ok(selected.every(i=>i.props.children.startsWith('✓')));
    assert.ok(selected.every(i=>!i.props.disabled));
  }
  select(2);
  if(!thread) {
    assert.match(draw().props.children[1].props.children,/lab/);
    assert.equal(ctx.desktopBridge.draft(project).core,'lab');
  }
  enabled=false;
  assert.equal(draw(),null);
  return called;
}
test('draft, disabled, busy, offline',async()=>{
  for(const opts of [{thread:null},{enabled:false},{status:'running'},{status:'queued'},{connected:false}])
    assert.equal(await render(opts),null);
});
for (const host of ['local',remote]) for(const compact of [true,false]) {
  test('confirm '+host+' compact='+compact,async()=>{
    const args=await render({host,compact,status:'success'});
    assert.equal(args.destinationHostId,host==='local'?remote:'local');
    assert.equal(args.destinationWorkspaceRoot,cwd);
    assert.equal(args.conversationId,id);
    assert.equal(args.desktopBridgeSamePath,true);
    let operation;
    const api={};
    const deps={Kkz8:js,tB0X:cache,fsOb:{W:()=>null},blRf:{L:()=>null},Wm8S:{w:()=>({})},vxNO:{O:()=>null},
      PsLZ:{useState:()=>[null,()=>{}]},U8qn:{i:()=>''},zi5V:{BE:{}},cK1J:{Z:()=>''},slS7:{Q:()=>local},
      Pyol:{I:({enabled})=>{assert.equal(enabled,false);return{};}},a73v:{M:()=>({})},LVc8:{D:{}},
      udaI:{t:()=>({addOperation:x=>{operation=x;}})},NesZ:{Z:()=>true},xqfF:{R:'form'}};
    const req=k=>deps[k]??{};
    req.d=(out,defs)=>{out.R=defs.R();};
    vm.runInNewContext('({'+dialog+'}).YxuU')({},api,req);
    const entry=api.R({...args,onClose(){}});
    const modal=entry.type(entry.props);
    const form=modal.props.children;
    assert.equal(form.type,'form');
    assert.equal(form.props.children[1].props.disabled,false);
    assert.match(JSON.stringify(form),/同路径项目/);
    assert.equal(operation,undefined);
    form.props.onSubmit({preventDefault(){}});
    assert.equal(operation.sourceBranch,'');
    assert.equal(operation.request.destinationHostId,args.destinationHostId);
    assert.equal(operation.request.destinationWorkspaceRoot,cwd);
    assert.equal(operation.direction,'to-host-worktree');
    assert.ok(operation.stepIds.every(step=>!step.includes('worktree')));
  });
}
