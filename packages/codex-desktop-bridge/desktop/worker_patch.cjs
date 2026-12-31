'use strict';

// This function is embedded in Desktop's Git worker. cZ, c0 and l$ are its
// existing handoff directory, cross-host file copy and result helpers.
async function transferRollout(params, from, to, source, target, uuid, signal, report) {
  const cwd = params.sourceCwd;
  const remote = from.isLocal ? to : from;
  const local = from.isLocal ? from : to;
  let step = 'prepare-host-transfer';
  let created;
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
    const directory = await cZ(to, uuid);
    const rolloutPath = path.join(directory, 'rollout.jsonl');
    report?.(step, 'completed');
    step = 'transfer-host-artifacts';
    report?.(step, 'started');
    signal?.throwIfAborted();
    await to.createDirectory(path.dirname(directory), {recursive: true});
    await to.createDirectory(directory, {recursive: false});
    created = directory;
    await c0(params.sourceRolloutPath, from, rolloutPath, to, signal);
    signal?.throwIfAborted();
    let session;
    if (params.desktopBridgePaged) {
      // Paginated forks resolve their parent by id, not by the staging path.
      // Publish a complete, never-overwritten parent with its original basename.
      const home = await to.codexHome();
      const name = path.basename(params.sourceRolloutPath);
      const match = /^rollout-(\d{4})-(\d{2})-(\d{2})T[0-9-]+-([a-f0-9-]{36})\.jsonl$/.exec(name);
      if (!match || match[4] !== params.desktopBridgeThread) throw Error('Invalid source rollout name');
      session = path.join(home, 'sessions', ...match.slice(1, 4), name);
      await to.createDirectory(path.dirname(session), {recursive:true});
      const script = [
        'import os, sys, json, filecmp',
        'src, dst, uid, cwd = sys.argv[1:]',
        'with open(src, "rb") as f: meta = json.loads(f.readline())["payload"]',
        'if meta.get("id") != uid or meta.get("cwd") != cwd: sys.exit(2)',
        'try: os.link(src, dst)',
        'except FileExistsError:',
        '    if os.path.islink(dst) or not os.path.isfile(dst) or not filecmp.cmp(src, dst, shallow=False): sys.exit(3)',
      ].join('\n');
      const saved = await rV(await to.spawn({args: ['python3','-I','-c',script,rolloutPath,session,match[4],cwd],
                                             cwd, timeoutMs:10000}));
      if (saved.code !== 0) throw Error('Could not publish session. Check for an existing target copy.');
    }
    report?.(step, 'completed');
    report?.('apply-changes-to-worktree', 'skipped');
    // After the fork, Desktop's cleanup-host-handoff-transfer removes our copy.
    return l$({status: 'success', desktopBridgeSamePath: true, rolloutPath, session,
               worktreeGitRoot: target.root, worktreeWorkspaceRoot: cwd});
  } catch (error) {
    let message = String(error?.message ?? error);
    if (created) {
      try {
        await to.remove(created, {recursive: true, force: true});
      } catch (cleanupError) {
        message += ' (handoff cleanup failed: ' + String(cleanupError) + ')';
      }
    }
    report?.(step, 'failed');
    return l$({status: 'error', error: 'same-path-handoff-failed', message});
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
  const insert = `
    if(e.desktopBridgeSamePath===true)return (${transferRollout})(e,r,n,l,u,o,i,s);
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
