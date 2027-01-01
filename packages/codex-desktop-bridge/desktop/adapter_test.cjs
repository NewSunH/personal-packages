'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),vm=require('node:vm'),fs=require('node:fs');
const {renderer,sidebar}=require('./patch.cjs');
const source=renderer(fs.readFileSync(process.argv[2],'utf8')), ui=sidebar(fs.readFileSync(process.argv[3],'utf8'));
const root='/work/demo', remote='remote-ssh-discovered:lab';
const project={root,hosts:['local','lab'],defaultHost:'lab',roots:{local:[root],lab:[root,'/work/extra']}};
const policy={host:'lab',projects:[project],handoff:[root]};
const serialize=x=>JSON.parse(JSON.stringify(x));
function fixture(){
  const requests=[];
  let ready=false;
  const modules={
    MnrL:{bridgeProjects:'policy'},
    slS7:{v:()=>({id:'local'})},
    YDmo:{V:()=>({async request({method,params}){
      if(method==='desktop-bridge-projects')return policy;
      assert.equal(method,'desktop-bridge-environment');
      assert.equal(params.root,root);
      return {environmentId:'peer',authBearerToken:'temporary'};
    }})},
    qFGj:{Ky:(_,id,host)=>requests.push([host,'prefer',id])},
    tR6j:{V:(_,host)=>({async sendRequest(op,arg){
      requests.push([host,op,arg]);
      if(op==='project/list')return {data:[{id:'physical',roots:project.roots[host==='local'?'local':'lab'].map(path=>({path}))}]};
      if(op==='environment/status')return {status:ready?'ready':'absent'};
      if(op==='environment/add')ready=true;
      return {};
    }})},
  };
  const start=source.indexOf('function environmentManager()');
  const end=source.indexOf('globalThis.desktopBridge=installBridge(n);',start);
  assert.ok(start>=0&&end>start);
  const ctx={n:k=>modules[k]};
  const bridge=vm.runInNewContext(source.slice(start,end)+'installBridge(n)',ctx);
  return {bridge,requests,scope:{get:()=>policy}};
}
test('actual adapter installs inside MnrL, routes new chats before native start and follows up',async()=>{
  const {bridge,requests,scope}=fixture();
  const input={turnTrigger:'composer',cwd:root,projectAssignment:{projectKind:'local'}};
  bridge.choose(project,null,'lab',['local','lab']);
  const draft=bridge.prepare(scope,'local',input,null,root);
  assert.equal(draft.host,remote);
  const plan=await bridge.start(scope,draft.host,draft.input,{});
  assert.equal(plan.host,remote);
  assert.equal(plan.projectId,'physical');
  assert.equal(plan.input.projectAssignment,undefined);
  assert.deepEqual(serialize(plan.input.workspaceRoots),project.roots.lab);
  const first=await plan.options.prepareFirstTurnEnvironments();
  assert.deepEqual(serialize(first).map(e=>e.environmentId),['local','peer']);
  await plan.options.afterConversationCreated('id');
  const c=await bridge.turn(scope,remote,'id',root,{other:1});
  assert.equal(c.other,1);
  assert.deepEqual(c.initialEnvironments,first);
  assert.equal(requests.filter(([_,op])=>op==='environment/add').length,1);
  assert.deepEqual(serialize(requests.find(([_,op])=>op==='thread/metadata/update')),[remote,'thread/metadata/update',{threadId:'id',projectId:'physical'}]);
  assert.ok(!JSON.stringify(c).includes('temporary'));
  bridge.choose(project,'id','lab',['lab']);
  assert.deepEqual(serialize((await bridge.turn(scope,remote,'id',root)).initialEnvironments).map(e=>e.environmentId),['local']);
  assert.throws(()=>bridge.choose(project,'id','lab',[]));
});
test('disabled paths, worktrees, side chats, cloud requests keep their original settings',async()=>{
  const {bridge,scope,requests}=fixture();
  for(const extra of [{cwd:'/other'},{sideConversation:true},{mode:'durable'},{workspaceKind:'projectless'}])
    assert.equal(await bridge.start(scope,'local',{turnTrigger:'composer',cwd:root,...extra},{}),undefined);
  assert.equal(await bridge.start(scope,'local',{turnTrigger:'composer',cwd:root},{worktreeInit:{}}),undefined);
  const context={original:true};
  assert.equal(await bridge.turn(scope,'local','id','/other',context),context);
  assert.equal(requests.length,0);
});
test('same id success skips native warning and native source auto-archive',()=>{
  const a=ui.indexOf('if(m.desktopBridgeHost){'),b=ui.indexOf('if(m.conversationId===c)',a);
  assert.ok(a>=0&&b>a&&ui.includes('n.desktopBridgeHost||i.has(r)||b(n)||(i.add(r),g(n))'));
  const state={},calls=[];
  vm.runInNewContext('(function(){'+ui.slice(a,b)+'})()',{
    m:{desktopBridgeHost:remote},c:'id',u:'op',l:{},h:(_,fn)=>fn(state),bridgeSelected:true,a:(...args)=>calls.push(args),
  });
  assert.equal(state.status,'success');
  assert.deepEqual(serialize(calls),[['id',remote,{replace:true}]]);
});
