'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const {renderer} = require(process.argv[3] || './patch.cjs');
const original = fs.readFileSync(process.argv[2] || __dirname + '/509236.js', 'utf8');
const patched = renderer(original);

// Evaluate only the packaged handoff module. All host calls, including the
// worker, are recorded mocks, so no real chat, project or Git state is touched.
function load(source) {
  const start = source.indexOf('mQ8f:(function(');
  const end = source.indexOf('COxf:(function(', start);
  assert.ok(start >= 0 && end > start);
  return vm.runInNewContext('({' + source.slice(start,end) + '}).mQ8f', {
    crypto: {randomUUID: () => 'test-key'},
  });
}
const handoff = load(patched);
const baseline = load(original);
const local = {kind:'local', id:'local'};
const ssh = {kind:'ssh', id:'remote-ssh-discovered:example'};
const root = '/work/笔记';
const rollout = '/source/sessions/rollout.jsonl';
const staged = '/target/handoffs/uuid/rollout.jsonl';
const session = '/target/sessions/rollout.jsonl';
const plain = value => JSON.parse(JSON.stringify(value));

async function execute(opts = {}, module = handoff) {
  const [from,to] = opts.reverse ? [ssh,local] : [local,ssh];
  const events = [];
  const note = (op,...args) => events.push(plain([op,...args]));
  const worker = {async request({method,params}) {
    note(method, params);
    if (method === 'git-origins') return {origins: opts.origins ??
      [{dir:root, root, desktopBridgeRemote:ssh.id}]};
    if (method === 'cleanup-host-handoff-transfer') return {success:true};
    if (method !== 'move-thread-to-host-worktree') throw Error('Unknown Git call: ' + method);
    if (opts.deny) return {status:'error',message:'denied'};
    const path = params.desktopBridgeSamePath ? root : '/worktree';
    return {status:'success', rolloutPath:staged, session:params.desktopBridgePaged ? session : undefined,
      desktopBridgeSamePath:params.desktopBridgeSamePath, worktreeGitRoot:path, worktreeWorkspaceRoot:path};
  }};
  const deps = {
    YDmo:{V:key=>{assert.equal(key,'git');return worker;}},
    Kmuf:{K:async()=>{note('worktrees');return {worktreesSegment:'worktrees'};}}, zEAl:{i:()=>false},
    dRUo:{i:async()=>{note('reuse');return {worktreeGitRoot:'/worktree',worktreeWorkspaceRoot:'/worktree',hasUncommittedChanges:true};}},
    ETrG:{Z:async()=>note('branch')}, dqyi:{e:()=>({setOwnerThread:async()=>note('owner')})},
    D7q0:{F:x=>x}, mQdS:{W:t=>t.id}, zi5V:{d1:String}, Rhz8:{v:{warning:()=>{}}},
    OO8O:{s:()=>{}}, YCu5:{b:async(_,fn)=>fn()},
    n5hd:{o:async()=>note('title')}, b8l9:{d:async()=>note('comments')}, s4wi:{b:async()=>note('pins')},
    RJYQ:{f:async(_,host,params)=>{
      note('fork',host,params);
      if (opts.failure==='fork') throw Error('failed fork');
      return {conversationId:opts.failure==='same-id'?'source':'target',
        synchronization:{status:opts.failure==='sync'?'failed':'success'}};
    }},
    tR6j:{V:(_,host)=>({async sendRequest(method,params) {
      note(method,host,params);
      if (opts.failure===method) throw Error('failed ' + method);
      if (method==='project/list') return {data:[
        {id:'wrong',roots:[{path:'/other'},{path:root}]},
        ...opts.newProject ? [] : [{id:'match',roots:[{path:root}]}],
      ]};
      if (method==='project/create') return {project:{id:'created'}};
      if (['thread/metadata/update','thread/archive'].includes(method)) return {};
      throw Error('Unknown RPC: ' + method);
    }})},
  };
  const api = {};
  const take = key => {assert.ok(deps[key],key);return deps[key];};
  take.d = (out,_,entries) => Object.assign(out,entries);
  module({},api,take);
  const result = await api.g({
    scope:{},conversationId:'source',sourceBranch:opts.branch ?? '',cwd:root,
    destinationWorkspaceRoot:opts.destination ?? root,sourceHostConfig:from,destinationHostConfig:to,
    source:{hostId:from.id,conversation:{historyMode:opts.full?'full':'paginated',
      rolloutPath:opts.missing?'':rollout, forkedFromId:'previous',title:'Demo'}},
    intl:{formatMessage:msg=>msg.defaultMessage}, queryClient:{invalidateQueries(){}},
    transferBrowserState:async()=>note('browser'),onTargetConversationId:(...args)=>note('target',...args),
    onTargetCwd:path=>note('cwd',path),onSwitchingThreadFailed:()=>note('failed'),onSwitchingThreadDone:()=>note('done'),
  });
  return {events, result:plain(result), get:name=>events.find(([op])=>op===name),
    order:events.map(([op])=>op),from,to};
}

test('parsed bundle and anchor drift', () => {
  new vm.Script(patched.replaceAll('export const __','const __'));
  assert.throws(()=>renderer(patched));
  assert.throws(()=>renderer(original.replace('mQ8f:(function(','changed:(function(')));
});
for (const reverse of [false,true]) {
  test('paginated, no branch, existing project: ' + (reverse?'SSH to local':'local to SSH'), async () => {
    const {result,get,from,to,order} = await execute({reverse});
    assert.deepEqual(result,{status:'success',conversationId:'target'});
    assert.equal(get('git-origins')[1].hostConfig.id,ssh.id);
    const req = get('move-thread-to-host-worktree')[1];
    assert.equal(req.desktopBridgeSamePath,true);
    assert.equal(req.desktopBridgePaged,true);
    assert.equal(req.desktopBridgeThread,'source');
    assert.equal(req.sourceRolloutPath,rollout);
    assert.equal(req.sourceCwd,root);
    assert.equal(req.destinationWorkspaceRoot,root);
    assert.equal(req.destinationWorktreeGitRoot,null);
    assert.equal(req.destinationWorktreeWorkspaceRoot,null);
    assert.equal(req.stashDestinationWorktree,false);
    assert.deepEqual(get('fork'),['fork',to.id,{sourceConversationId:'source',sourceHostId:from.id,
      rolloutPath:session,cwd:root,workspaceRoots:[root],addForkedSyntheticItem:false}]);
    assert.deepEqual(get('thread/metadata/update'),['thread/metadata/update',to.id,{threadId:'target',projectId:'match'}]);
    assert.deepEqual(get('thread/archive'),['thread/archive',to.id,{threadId:'source'}]);
    assert.ok(order.indexOf('thread/metadata/update') < order.indexOf('thread/archive'));
    assert.deepEqual(get('target'),['target','target',{hostId:to.id,root,cwd:root}]);
    assert.equal(get('cleanup-host-handoff-transfer')[1].rolloutPath,staged);
    for(const op of ['worktrees','reuse','owner','branch','failed','project/create']) assert.ok(!get(op),op);
    for(const op of ['title','comments','pins','browser','done']) assert.ok(get(op),op);
  });
}
test('non-paged rollout uses staging path and creates missing target project', async () => {
  const {result,get,to} = await execute({full:true,newProject:true});
  assert.equal(result.status,'success');
  assert.equal(get('fork')[2].rolloutPath,staged);
  assert.deepEqual(get('project/create'),['project/create',to.id,{name:'笔记',roots:[{path:root}],idempotencyKey:'test-key'}]);
  assert.equal(get('thread/metadata/update')[2].projectId,'created');
  assert.equal(get('thread/archive'),undefined);
});
for(const [name,opts] of Object.entries({
  disabled:{origins:[]},otherPeer:{origins:[{dir:root,desktopBridgeRemote:'other'}]},
  wrongDir:{origins:[{dir:'/other',desktopBridgeRemote:ssh.id}]},differentRoot:{destination:'/other'},
  missing:{missing:true},denied:{deny:true},
})) test('refuse paginated ' + name,async()=>{
  const {result,get} = await execute(opts);
  assert.equal(result.status,'error');
  if (!opts.deny) assert.ok(!get('move-thread-to-host-worktree'));
  for(const op of ['fork','branch','owner','target','thread/archive','project/list']) assert.ok(!get(op),op);
});
for (const failure of ['fork','sync','same-id','project/list','project/create','thread/metadata/update','thread/archive']) {
  test('abort and clean staging on ' + failure,async()=>{
    const {result,get} = await execute({newProject:true,failure});
    assert.equal(result.status,'error');
    assert.ok(get('failed'));
    assert.equal(get('cleanup-host-handoff-transfer')[1].rolloutPath,staged);
    for (const op of ['branch','owner','target','done','pins']) assert.ok(!get(op),op);
    if(failure!=='thread/archive') assert.ok(!get('thread/archive'));
  });
}
for (const failure of [undefined,'fork']) test('native behavior unchanged: ' + (failure||'success'), async()=>{
  const opts = {full:true,branch:'topic',destination:'/different',failure};
  const before = await execute(opts,baseline);
  const after = await execute(opts);
  assert.deepEqual(after.events,before.events);
  assert.deepEqual(after.result,before.result);
  assert.ok(after.get('reuse') && after.get('owner'));
});
test('ordinary unconfigured checkout retains its native behavior', async()=>{
  const opts = {full:true,branch:'topic',origins:[]};
  const before = await execute(opts,baseline);
  const after = await execute(opts);
  assert.deepEqual(after.events.filter(([op])=>op!=='git-origins'),before.events);
  assert.deepEqual(after.result,before.result);
});

test('no-origin repo is paired only with its configured connected peer',()=>{
  const first = patched.indexOf('Khxn:(function(');
  const last = patched.indexOf(',DBYH:(function(', first);
  assert.ok(first>=0&&last>first);
  const fn = vm.runInNewContext('({'+patched.slice(first,last)+'}).Khxn');
  const deps = {slS7:{f:'local',v:id=>({display_name:id})},KQsa:{i:(_,f)=>f},zi5V:{},
    wEbs:{x:'hosts',n:'saved'}, M4uK:{gitOriginsQuery$:'origins'}, YZED:{V:()=>null}};
  const req=key=>deps[key]??{};
  req.d=(t,d)=>Object.assign(t,d);
  const api={};
  fn({},api,req);
  for (const connected of [false,true]) for (const allowed of [false,true]) {
    const get=(id,query)=>{
      if(id==='hosts') return connected?[{hostId:ssh.id}]:[];
      if(id==='saved') return [];
      assert.equal(id,'origins');
      onlyRoot(query.params.dirs);
      return {data:{origins:[{dir:root,root,originUrl:null,desktopBridgeRemote:allowed?ssh.id:null}]}};
    };
    function onlyRoot(dirs){assert.deepEqual(plain(dirs),[root]);}
    const pairs=api.n()({sourceHostId:'local',sourceGitRoot:root,sourceWorkspaceRoot:root},{get});
    assert.equal(pairs.length,+(allowed&&connected));
    if(pairs.length) {
      assert.equal(pairs[0].project.hostId,ssh.id);
      assert.equal(pairs[0].project.remotePath,root);
      assert.equal(pairs[0].status,'ready');
    }
  }
});

test('a disabled branchless transfer cannot fall back to native Git', async()=>{
  const {result,get}=await execute({full:true,origins:[]});
  assert.equal(result.status,'error');
  for(const op of ['worktrees','reuse','move-thread-to-host-worktree','fork','owner']) assert.ok(!get(op),op);
});
