'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const patch = require('./projects.cjs');
const source = fs.readFileSync(process.argv[2], 'utf8');
const patched = patch(source);
const root = '/work/demo';
const ssh = 'remote-ssh-discovered:example';
const policy = {host:'example', projects:[{
  root, hosts:['local','example'], roots:{local:[root,'/extra'], example:[root,'/extra']},
}]};
const plain = value => JSON.parse(JSON.stringify(value));
function thread(key, cwd=root, hostId=ssh) {
  return Object.freeze({kind:'local', key, conversationId:key, hostId, cwd});
}
const locals = {demo:{id:'demo',name:'Demo',rootPaths:[root]}};
const remote = {id:'peer',hostId:ssh,remotePath:root,label:'Demo on peer'};

// Run the shipped sidebar, native membership matcher and project constructors
// together. Only the data sources, signal runtime and utility imports are fake.
function sidebar(src, {projects=locals, remotes=[], rows=[], assignments={}, projectless=[],
                        enabled=true, read=async()=>policy} = {}) {
  const events = new EventTarget();
  const context = vm.createContext({window:events,desktopBridgeProjects:read});
  function load(id) {
    const start = src.indexOf(id + ':(function(');
    const end = src.slice(start).search(/\}\),"?[\w+/]{4}"?:\(function\(/);
    assert.ok(start >= 0 && end > 0, id);
    const fn = vm.runInContext('({' + src.slice(start,start+end+2) + '}).' + id, context);
    const api = {};
    fn({},api,req);
    return api;
  }
  function req(id) { return deps[id] ?? {}; }
  req.n = x=>()=>x;
  req.d = (api,getters,direct)=>{
    for (const [key,get] of Object.entries(getters)) Object.defineProperty(api,key,{get});
    Object.assign(api,direct);
  };
  const groupBy = (rows,key) => Object.groupBy(rows, typeof key === 'function' ? key : row=>row[key]);
  const keys = rows.map(row=>row.key);
  const deps = {
    ewAR:groupBy,DsQj:fn=>fn,ut4I:fn=>fn,X6Gf:()=>({}),UR9c:{e:()=>[],F:()=>[]},
    qDMZ:{v:(a,b)=>a.length===b.length && a.every((x,i)=>x===b[i])},
    slS7:{f:'local'},LAOr:{J:v=>v,Q:v=>v},zi5V:{
      h6:{REMOTE_PROJECTS:'remote'},fq:roots=>roots[0],nv:v=>v,qP:()=>false,AD:()=>false,nq:()=>false,
    },
    KQsa:{A:(_,init,subscribe)=>({value:init(),subscribe}),
      u:(_,read)=>({read}),i:()=>null,O:()=>null},
    Khxn:{x:()=>false,R:()=>[]}, M4uK:{gitOriginsQuery$: {data:{origins:[]}}},
    UDwz:{F:(_,id)=>id==='remote'?remotes:undefined}, bHDy:{o:enabled?new Set([ssh]):new Set()},
    wEbs:{C:projects,G:projects,h:[root],l:{},z:{isFetched:true,data:{}},F:{}},
    OLp1:{A:keys,K:()=>rows,e:[{hostId:ssh,displayName:'Example'}]},
    ACfZ:{O:()=>({threadProjectAssignments:assignments,projectlessThreadIds:projectless})},
    cSGu:{N:{local:new Set()}},a2Cc:{j:{}},qFGj:{y:'connected'},
  };
  deps.YZED = load('YZED');
  deps.jZmj = load('jZmj');
  const api = load('MnrL');
  const get = atom=>atom?.read ? atom.read({get}) : atom?.subscribe ? atom.value : atom;
  const signal = api.bridgeProjects;
  return {
    list:()=>plain(get(api.b)),
    groups:()=>plain(get(api.V).groups),
    archive:()=>plain(api.I(get,rows).groups),
    set:value=>{signal.value=value;},
    start:()=>signal.subscribe(undefined,{set:value=>{signal.value=value;}}),
    reload:()=>events.dispatchEvent(new Event('desktop-bridge-changed')),
  };
}

test('sidebar anchor drift fails the build',()=>{
  assert.throws(()=>patch(patched));
  assert.throws(()=>patch(source.replace('MnrL:(function(','moved:(function(')));
});
test('an unsaved SSH folder is projected into the existing local project',()=>{
  const opts = {rows:[thread('peer'),thread('local',root,'local'),thread('writer','/extra')]};
  const app = sidebar(patched,opts), stock = sidebar(source,opts);
  assert.deepEqual(app.groups(),stock.groups());
  app.set(policy);
  assert.deepEqual(app.list(),stock.list());
  assert.deepEqual(app.groups()[0].threadKeys,['peer','local','writer']);
  assert.deepEqual(app.archive(),stock.archive());
  app.set(null);
  assert.deepEqual(app.groups(),stock.groups());
});
test('saved aliases merge and the same active key survives either Core',()=>{
  for (const host of ['local',ssh]) {
    const app = sidebar(patched,{rows:[thread('same-id',root,host),thread('other','/sub')],
      remotes:[remote],assignments:{other:{projectKind:'remote',projectId:'peer',hostId:ssh}}});
    app.set(policy);
    assert.deepEqual(app.list().map(g=>g.projectId),['demo']);
    assert.deepEqual(app.groups().map(g=>[g.projectId,g.threadKeys]),[['demo',['same-id','other']]]);
  }
});
test('host, cwd, projectless and explicit group boundaries remain intact',()=>{
  const opts = {rows:[thread('wrong-host',root,'remote-ssh-discovered:other'),
    thread('subdir',root+'/child'),thread('projectless'),thread('filed'),thread('cloud')],
    assignments:{filed:{projectKind:'local',projectId:'elsewhere'},
      cloud:{projectKind:'local',projectId:'cloud',projectOrigin:'chatgpt'}},
    projects:{...locals,elsewhere:{id:'elsewhere',name:'Elsewhere',rootPaths:['/other']}},
    projectless:['projectless']};
  for (const config of [opts,{rows:[thread('off')],enabled:false},
    {rows:[thread('no-local')],projects:{},remotes:[remote]},
    {rows:[thread('ambiguous')],projects:{...locals,copy:{...locals.demo,id:'copy'}}}]) {
    const app = sidebar(patched,config), stock = sidebar(source,config);
    app.set(policy);
    assert.deepEqual(app.list(),stock.list());
    assert.deepEqual(app.groups(),stock.groups());
  }
});
test('a late config read cannot override a reload or teardown',async()=>{
  const reads = [];
  const app = sidebar(patched,{rows:[thread('peer')],read:()=>new Promise(resolve=>reads.push(resolve))});
  const stop = app.start();
  app.reload();
  reads[1](policy); await new Promise(setImmediate);
  reads[0](null); await new Promise(setImmediate);
  assert.deepEqual(app.groups()[0].threadKeys,['peer']);
  app.reload();
  stop(); app.reload();
  reads[2](null); await new Promise(setImmediate);
  assert.equal(reads.length,3);
  assert.deepEqual(app.groups()[0].threadKeys,['peer']);
});
