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
  let called=null, index=0, effect, first=true;
  const states=[],listeners={};
  const react={useState(value){
    const key=index++;
    if(first) states[key]=value;
    return [states[key],x=>{states[key]=x;}];
  },useEffect(fn){effect=fn;}};
  const deps={
    Kkz8:js, PsLZ:react, acXn:{}, KQsa:{g:()=>scope,y:()=>connected?[{hostId:remote}]:[]},
    F9p5:{K:()=>({hostId:host,hostConfig:{...local,id:host},cwd})},wEbs:{},udaI:{U:()=>status?{status}:null},
    slS7:{v:()=>local},YDmo:{V:()=>({request:async({params})=>{
      assert.equal(params.hostConfig.id,'local');
      return {origins:[{dir:cwd,root:cwd,desktopBridgeRemote:enabled?remote:undefined}]};
    }})},G6yb:{A:'menu',m:{Item:'item',Title:'title'}},mIrB:{$:'button'},zi5V:{Ms:x=>x},
    KQ0l:{q:(_,modal,props)=>{called=props;}},YxuU:{R:'modal'},XXLg:{},GJLY:{},
  };
  const ctx={n:key=>deps[key],o:js,a:cache,l:{g:()=>scope,W:()=>null},eR:{},i:{L:()=>false},
    rf:{m:()=>thread},eU:{},aQ:{V:'permissions'},
    window:{addEventListener:(k,f)=>{listeners[k]=f;},removeEventListener:k=>{delete listeners[k];}}};
  const rb=vm.runInNewContext(code+'\nrb',ctx);
  const {props:{children:[approval,control]}}=rb({conversationId:thread,hideLabel:compact});
  assert.equal(approval.type,'permissions');
  if(!thread)return control;
  const draw=()=>{index=0;return control.type(control.props);};
  assert.equal(draw(),null);
  const dispose=effect(); first=false;
  await new Promise(resolve=>setImmediate(resolve));
  const menu=draw();
  if(!enabled){dispose();return menu;}
  assert.equal(menu.type,'menu');
  assert.equal(menu.props.triggerButton.type,'button');
  assert.equal(menu.props.triggerButton.props.children.props.children[1],compact?false:host==='local'?'本机':'lab');
  menu.props.onOpenChange(true);
  const opened=draw();
  assert.ok(opened.props.open);
  opened.props.children[1].props.onSelect();
  enabled=false;
  await listeners['desktop-bridge-changed']();
  assert.equal(draw(),null);
  dispose();
  assert.deepEqual(listeners,{});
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
