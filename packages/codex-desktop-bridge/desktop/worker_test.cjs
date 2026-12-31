'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path').posix;
const vm = require('node:vm');
const test = require('node:test');
const patch = require('./worker_patch.cjs');
const original = fs.readFileSync(process.argv[2] || path.join(__dirname, 'worker.js'), 'utf8');
const src = patch(original);
const cwd = '/workspace/repo';
const remoteId = 'remote-ssh-discovered:example';
const directory = '/codex/handoffs/mock-id';
const copy = directory + '/rollout.jsonl';
const data = Buffer.from('{"type":"message","value":"测试"}\n');

// Exercise the actual worker cases and copy helpers. No Desktop, SSH or Git
// process is started. The host filesystem and policy are in-memory fakes.
function part(start, end) {
  const at = src.indexOf(start);
  const until = src.indexOf(end, at + start.length);
  assert.ok(at >= 0 && until > at);
  return src.slice(at, until);
}
const script = new vm.Script([
  part('function l$(e)', 'function lG('),
  part('async function cZ(', 'async function cJ('),
  part('async function c0(', 'function c1('),
  '(async function(e,p,d){ let c; switch(e.method){',
  part('case"move-thread-to-host-worktree":', 'case"apply-changes":'),
  '} return c.value; })',
].join('\n'));

function fixture(opts = {}) {
  const files = new Map(), events = [], calls = [], removed = [];
  const controller = new AbortController();
  const local = {isLocal:true, id:'local', hostConfig:{kind:'local'}};
  const ssh = {isLocal:false, id:remoteId, hostConfig:{kind:'ssh'}};
  const [from, to] = opts.reverse ? [ssh, local] : [local, ssh];
  const params = {
    sourceCwd:cwd, destinationWorkspaceRoot:cwd, sourceRolloutPath:'/codex/sessions/source.jsonl',
    sourceBranch:'topic', desktopBridgeSamePath:true, ...opts.params,
  };
  for (const h of [from, to]) {
    h.platformPath = () => path;
    h.codexHome = () => '/codex';
  }
  Object.assign(from, {
    async readFile(file) {assert.equal(file, params.sourceRolloutPath); return data;},
  });
  Object.assign(to, {
    async createDirectory(dir, {recursive}) {
      if (recursive) return assert.ok(dir===path.dirname(directory)||dir==='/codex/sessions/2026/12/31');
      assert.equal(dir, directory);
      if (opts.collision) throw Error('directory exists');
    },
    async writeFile(file, bytes) {
      files.set(file, bytes);
      if (opts.abort) controller.abort();
      if (opts.ioError) throw Error('write failed');
    },
    async remove(dir) {
      removed.push(dir);
      files.delete(copy);
    },
    ...opts.host,
  });
  const fn = script.runInNewContext({
    rV:async x=>x, crypto:{randomUUID:()=>'mock-id'},
    async desktopBridgeEnabled(root, id) {
      calls.push([root,id]);
      if (opts.policyError) throw Error('policy unavailable');
      return opts.enabled ?? true;
    },
  });
  const worker = {
    createHandoffReporter:()=>(...event)=>events.push(event),
    dependencies:{createExecutionHost:()=>to},
    gitManager:{
      async getStableMetadata(root, host) {
        if (opts.noRepo && host === to) return null;
        return {root, commonDir:path.join(root, '.git'), ...(host===to ? opts.repo : {})};
      },
      invalidateUntrackedPathsCache(){}, invalidateShortLivedGitReadCaches(){},
    },
  };
  const run = () => fn.call(worker, {method:'move-thread-to-host-worktree', params}, from, controller);
  const cleanup = () => fn.call(worker, {method:'cleanup-host-handoff-transfer', params:{rolloutPath:copy}}, to);
  return {run, cleanup, calls, files, removed, events};
}

test('syntax, patch drift, repeated patch', () => {
  new vm.Script(src);
  assert.throws(()=>patch(src), /already patched/);
  assert.throws(()=>patch(original.replace('cQ(t,e.sourceCwd,r)', 'changed()')), /Unsupported/);
});
for (const reverse of [false, true]) {
  test(reverse ? 'SSH to local' : 'local to SSH', async () => {
    const f = fixture({reverse});
    const result = await f.run();
    assert.equal(result.status, 'success', result.message);
    assert.equal(result.desktopBridgeSamePath, true);
    assert.equal(result.worktreeGitRoot, cwd);
    assert.equal(result.worktreeWorkspaceRoot, cwd);
    assert.equal(result.rolloutPath, copy);
    assert.deepEqual(f.calls, [[cwd, remoteId]]);
    assert.deepEqual([...f.files], [[copy,data]]);
    assert.deepEqual(f.events.at(-1), ['apply-changes-to-worktree','skipped']);
    assert.equal((await f.cleanup()).success, true);
    assert.deepEqual(f.removed, [directory]);
    assert.equal(f.files.size, 0);
  });
}
for (const [label, opts] of Object.entries({
  disabled:{enabled:false}, missingFlag:{params:{desktopBridgeSamePath:undefined}},
  falseFlag:{params:{desktopBridgeSamePath:false}}, malformed:{params:{desktopBridgeSamePath:'true'}},
  notEqual:{params:{destinationWorkspaceRoot:'/workspace/other'}}, policyError:{policyError:true},
  nonRepo:{noRepo:true}, subdirectory:{repo:{root:'/workspace'}},
  linkedWorktree:{repo:{commonDir:'/workspace/other/.git'}},
  reuse:{params:{destinationWorktreeGitRoot:cwd, destinationWorktreeWorkspaceRoot:cwd}},
  stash:{params:{stashDestinationWorktree:true}}, sameHost:{host:{id:'local', isLocal:true}},
  notSSH:{host:{hostConfig:{kind:'wsl'}}}, collision:{collision:true},
  ioError:{ioError:true}, abort:{abort:true},
})) {
  test(label, async () => {
    const f = fixture(opts);
    assert.equal((await f.run()).status, 'error');
    assert.equal(f.files.size, 0);
    assert.deepEqual(f.removed, opts.ioError || opts.abort ? [directory] : []);
  });
}
test('policy lookup failure blocks a stale renderer', async () => {
  await assert.rejects(fixture({params:{desktopBridgeSamePath:undefined},policyError:true}).run(), /policy unavailable/);
});
test('unconfigured native handoff reaches original code without performing Git', async () => {
  const f=fixture({params:{desktopBridgeSamePath:undefined},enabled:false});
  // First git snapshot call will encounter the intentionally absent mock method.
  await assert.rejects(f.run(), /nb is not defined/);
  assert.deepEqual(f.events[0], ['prepare-host-transfer','started']);
});
const thread = '00000000-0000-4000-8000-000000000000';
const filename = 'rollout-2026-12-31T16-42-20-' + thread + '.jsonl';
const paged = {desktopBridgePaged:true, desktopBridgeThread:thread, sourceBranch:'',
               sourceRolloutPath:'/other/sessions/2026/12/31/'+filename};
test('branchless paginated transfer and identical retry, never overwrite', async () => {
  const {spawnSync} = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bridge-test-'));
  const src = dir+'/copy', dst=dir+'/parent';
  const payload = id=>JSON.stringify({payload:{id,cwd}})+'\n';
  fs.writeFileSync(src,payload(thread));
  const host={async spawn({args}) {
    assert.equal(args[4],copy);
    assert.equal(args[5],'/codex/sessions/2026/12/31/'+filename);
    const p=spawnSync(args[0],[...args.slice(1,4),src,dst,...args.slice(6)],{encoding:'utf8'});
    assert.ifError(p.error);
    return {code:p.status};
  }};
  try {
    for (const reverse of [true,false]) {
      const result=await fixture({params:paged,host,reverse}).run();
      assert.equal(result.status,'success',result.message);
      assert.equal(result.session,'/codex/sessions/2026/12/31/'+filename);
    }
    fs.unlinkSync(src);
    for (const content of [payload(thread)+'other',payload('wrong')]) {
      fs.writeFileSync(src,content);
      const result=await fixture({params:paged,host}).run();
      assert.equal(result.status,'error');
      assert.equal(fs.readFileSync(dst,'utf8'), payload(thread));
    }
  } finally { fs.rmSync(dir,{recursive:true}); }
});
test('unrelated parent rejected before publishing',async()=>{
  const f=fixture({params:{...paged,desktopBridgeThread:'not-the-same'}});
  assert.equal((await f.run()).status,'error');
  assert.deepEqual(f.removed,[directory]);
});
