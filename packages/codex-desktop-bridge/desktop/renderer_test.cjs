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
    desktopBridgeProjects: async()=>({host:'example',handoff:[root],projects:[]}),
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
    return {status:'success', rolloutPath:staged, session,archived:opts.archived,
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
    qFGj:{Ky:(_,id,host)=>note('host',id,host)},RjUI:{D:1},
    tR6j:{V:(_,host)=>({ensureConversationFirstPage:async id=>note('load',id,host),async sendRequest(method,params) {
      note(method,host,params);
      if (opts.failure===method) throw Error('failed ' + method);
      if (method==='thread/read') return {thread:{id:'source',status:{type:opts.active?'active':'idle'},
        cwd:root,path:opts.missing?'':rollout,projectId:opts.newProject?'created':'match'}};
      if (method.endsWith('/list')&&method!=='project/list') return {data:opts.pending&&method==='thread/queue/list'?['job']:[]};
      if (method==='thread/resume') return {thread:{id:'source',path:session,cwd:root}};
      if (method==='project/list') return {data:[
        {id:'wrong',roots:[{path:'/other'},{path:root}]},
        ...opts.newProject ? [] : [{id:'match',roots:[{path:root}]}],
      ]};
      if (method==='project/create') return {project:{id:'created'}};
      if (['thread/metadata/update','thread/archive','thread/unarchive','thread/name/set'].includes(method)) return {};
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
for (const reverse of [false,true]) for (const archived of [false,true]) {
  test('same id '+(reverse?'SSH to local':'local to SSH')+(archived?' returning':' first'), async()=>{
    const {result,get,from,to,order}=await execute({reverse,archived});
    assert.deepEqual(result,{status:'success',conversationId:'source',desktopBridgeHost:to.id});
    const req=get('move-thread-to-host-worktree')[1];
    assert.equal(req.desktopBridgeSamePath,true);
    assert.equal(req.desktopBridgeThread,'source');
    assert.equal(req.sourceRolloutPath,rollout);
    assert.equal(get('thread/archive')[1],from.id);
    assert.equal(!!get('thread/unarchive'),archived);
    assert.equal(get('thread/resume')[2].path,session);
    assert.deepEqual(get('thread/metadata/update'),['thread/metadata/update',to.id,{threadId:'source',projectId:'match'}]);
    assert.ok(order.indexOf('thread/archive')<order.indexOf('move-thread-to-host-worktree'));
    assert.ok(order.indexOf('thread/metadata/update')<order.indexOf('host'));
    assert.deepEqual(get('host'),['host','source',to.id]);
    assert.deepEqual(get('load'),['load','source',to.id]);
    for(const op of ['fork','worktrees','reuse','owner','branch','failed','project/create']) assert.ok(!get(op),op);
  });
}
test('full history and first create use the same ID',async()=>{
  const {result,get}=await execute({full:true,newProject:true});
  assert.equal(result.status,'success');
  assert.equal(get('thread/metadata/update')[2].projectId,'created');
  assert.ok(!get('fork'));
});
for(const [name,opts] of Object.entries({
  disabled:{origins:[]},otherPeer:{origins:[{dir:root,desktopBridgeRemote:'other'}]},
  wrongDir:{origins:[{dir:'/other',desktopBridgeRemote:ssh.id}]},differentRoot:{destination:'/other'},
  missing:{missing:true},pending:{pending:true},active:{active:true},
})) test('refuse '+name,async()=>{
  const {result,get}=await execute(opts);
  assert.equal(result.status,'error');
  for(const op of ['fork','branch','owner','target','thread/archive','move-thread-to-host-worktree']) assert.ok(!get(op),op);
});
for(const failure of ['project/list','project/create','thread/archive','thread/resume','thread/metadata/update','thread/name/set','copy']) {
  test('abort and roll back on '+failure,async()=>{
    const {result,get,from}=await execute({newProject:true,failure,deny:failure==='copy'});
    assert.equal(result.status,'error');
    assert.ok(get('failed'));
    for (const op of ['fork','branch','owner','host','done','pins']) assert.ok(!get(op),op);
    if(get('thread/archive')&&failure!=='thread/archive') assert.equal(get('thread/unarchive')[1],from.id);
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
