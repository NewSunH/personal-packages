'use strict';

// This function is embedded in Desktop's Git worker. cZ, c0 and l$ are its
// existing handoff directory, cross-host file copy and result helpers.
async function transferRollout(params, from, to, source, target, uuid, signal, report) {
  const cwd = params.sourceCwd;
  const remote = from.isLocal ? to : from;
  const local = from.isLocal ? from : to;
  let step = 'prepare-host-transfer';
  const created = [];
  try {
    report?.(step, 'started');
    signal?.throwIfAborted();
    const path = await to.platformPath();
    if (!local.isLocal || local.id !== 'local' || remote.isLocal ||
        remote.hostConfig.kind !== 'ssh' || remote.id === local.id ||
        cwd !== params.destinationWorkspaceRoot || !path.isAbsolute(cwd) ||
        params.destinationWorktreeGitRoot != null || params.destinationWorktreeWorkspaceRoot != null ||
        params.stashDestinationWorktree ||
        [source, target].some(repo => repo.root !== cwd || repo.commonDir !== path.join(cwd, '.git')) ||
        await desktopBridgeEnabled(cwd, remote.id) !== true) {
      throw Error('Same-path handoff requires two enabled, matching primary checkouts.');
    }
    const name = path.basename(params.sourceRolloutPath);
    const uid = params.desktopBridgeThread;
    const run = async (host,mode,prior=null,total=null) => {
      const args = ['python3','-I','-c','@rollout@',mode,await host.codexHome(),
        name,uid,cwd,uuid,JSON.stringify(prior),JSON.stringify(total)];
      const result = await rV(await host.spawn({args,cwd,timeoutMs:30000}));
      if (result.code !== 0) throw Error('聊天记录校验失败 · '+mode+' · '+result.stderr.trim().split(String.fromCharCode(10)).at(-1));
      return JSON.parse(result.stdout);
    };
    report?.(step,'completed');
    step = 'transfer-host-artifacts';
    report?.(step,'started');
    const prior = await run(to,'probe');
    const paths = [];
    for(const host of [from,to]) {
      const dir = await cZ(host,uuid);
      await host.createDirectory(path.dirname(dir),{recursive:true});
      await host.createDirectory(dir,{recursive:false});
      created.push([host,dir]);
      paths.push(path.join(dir,'delta'));
    }
    const total = await run(from,'export',prior);
    if (total[0]!==prior[0]) await c0(paths[0],from,paths[1],to,signal);
    signal?.throwIfAborted();
    const result=await run(to,'publish',prior,total);
    report?.(step,'completed');
    return l$({status:'success',desktopBridgeSamePath:true,...result});
  } catch (error) {
    const message=String(error?.message??error);
    report?.(step, 'failed');
    return l$({status: 'error', error: 'same-path-handoff-failed', message});
  } finally {
    for (const [host,dir] of created) {
      try { await host.remove(dir,{recursive:true,force:true}); } catch { /* Don't retry a committed copy. */ }
    }
  }
}

module.exports = function patch(src) {
  // Keep the existing read-only Git metadata lookup. Return before even
  // entering the native try/finally, which deletes temporary refs on both hosts.
  const start = 'case"move-thread-to-host-worktree":';
  const args = 'async function(e,{gitManager:t,sourceHost:r,destinationHost:n,signal:i,onProgress:s})';
  const lookup = 'let o=crypto.randomUUID(),[l,u]=await Promise.all([cQ(t,e.sourceCwd,r),cQ(t,e.destinationWorkspaceRoot,n)])';
  const marker = 'let c=await cZ(r,o),d=await cZ(n,o),h=await r.platformPath(),p=await n.platformPath()';
  const at = src.indexOf(marker);
  const branch = src.slice(src.indexOf(start), at);
  if (at < 0 || at !== src.lastIndexOf(marker) || !branch.startsWith(start) ||
      !branch.includes(args) || !branch.includes(lookup) || branch.includes('desktopBridgeSamePath') ||
      !['function c0(e,t,r,n,i)', 'function cZ(e,t)', 'function l$(e)'].every(s => src.includes(s))) {
    throw Error('Unsupported or already patched Desktop handoff worker');
  }
  const script = require('node:fs').readFileSync(require('node:path').join(__dirname,'rollout.py'),'utf8');
  const transfer = transferRollout.toString().replace("'@rollout@'",()=>JSON.stringify(script));
  const insert = `
    if(e.desktopBridgeSamePath===true)return (${transfer})(e,r,n,l,u,o,i,s);
    if(e.sourceCwd===e.destinationWorkspaceRoot && r.isLocal!==n.isLocal &&
       (r.isLocal?n:r).hostConfig.kind==="ssh") {
      // A stale renderer must not send an enabled pair down the Git path.
      // An exception in the policy lookup also prevents entering that path.
      if(await desktopBridgeEnabled(e.sourceCwd,(r.isLocal?n:r).id))
        return l$({status:"error",error:"invalid-params",message:"Same-path handoff flag missing."});
    }
  `;
  const check = 'if(0===e.sourceBranch.trim().length)';
  if (!branch.includes(check)) throw Error('Unsupported branch validation');
  const validated = branch.replace(check, 'if(e.desktopBridgeSamePath!==true&&0===e.sourceBranch.trim().length)');
  return src.slice(0, src.indexOf(start)) + validated + insert + src.slice(at);
};

// Offline integration tests exercise the identical embedded program.
module.exports.transferRollout = transferRollout;
