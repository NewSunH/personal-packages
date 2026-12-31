'use strict';
const fs = require('node:fs');
const path = require('node:path');

function replace(s, before, after) {
  if (s.split(before).length !== 2) throw Error('Desktop patch anchor changed: ' + before);
  return s.replace(before, () => after);
}

// The worker runs locally, even for SSH Git requests. Only local policy can opt in.
async function desktopBridgeEnabled(root, hostId) {
  const fs = require('node:fs');
  if (!root || !fs.existsSync(root + '/.codex/desktop-bridge.toml')) return false;
  const policy = await new Promise((ok, fail) =>
    require('node:child_process').execFile('@codexBridge@', ['projects'], {timeout: 4000},
      (err, out) => err ? fail(err) : ok(out)));
  const {host, handoff} = JSON.parse(policy);
  if (!host || !handoff.includes(root)) return false;
  const remote = 'remote-ssh-discovered:' + host;
  return hostId == null ? remote : hostId === remote;
}

function worker(s, binary) {
  const before = '}(e.params.dirs,this.gitManager,p);d9().info("[git-origins] worker-complete"';
  const after = '}(e.params.dirs,this.gitManager,p);' + String.raw`
    for (const repo of r) {
      if (repo.dir !== repo.root) continue;
      const enabled = await desktopBridgeEnabled(repo.dir, p.isLocal ? null : p.id);
      if (enabled) repo.desktopBridgeRemote = p.isLocal ? enabled : p.id;
    }
    d9().info("[git-origins] worker-complete"`;
  const helper = desktopBridgeEnabled.toString().replace("'@codexBridge@'", JSON.stringify(binary));
  return helper + '\n' + replace(require('./worker_patch.cjs')(s), before, after);
}

function matches(s) {
  // Prefer the declared pair even if neither repository has an origin.
  const match = 'function m({sourceWorkspaceRoot:e,sourceGitRoot:t,sourceGitOrigins:n,destinationWorkspaceRoots:r,destinationGitOrigins:i}){';
  s = replace(s, match, match + `
    const link=n?.find(row=>row.dir===e)?.desktopBridgeRemote;
    if(link&&e===t&&r.includes(e)&&i?.some(row=>row.dir===e&&row.desktopBridgeRemote===link))return e;
  `);
  // A configured SSH peer is a candidate even before it is pinned in the sidebar.
  const saved = 'let s=[];for(let{hostDisplayName:e,hostId:i,projects:u}of l.values())';
  s = replace(s, saved, `
    const peer=a?.data?.origins?.find(row=>row.dir===n)?.desktopBridgeRemote;
    if(peer&&n===t&&i.some(host=>host.hostId===peer)){
      const pair=l.get(peer)??{hostId:peer,hostDisplayName:d.v(peer,i).display_name,projects:[]};
      if(!pair.projects.some(proj=>proj.remotePath===n))
        pair.projects.push({hostId:peer,remotePath:n,id:'desktop-bridge:'+peer+':'+n});
      l.set(peer,pair);
    }
  ` + saved);
  const tool = '{origins:a}=await v.o({hostId:t.id,dirs:r},G),o=P.Q({sourceWorkspaceRoot:e.cwd';
  s = replace(s, tool, `bridgePeer=i.find(row=>row.dir===e.cwd)?.desktopBridgeRemote,
    bridgeRoots=(bridgePeer&&(t.id===bridgePeer||t.id==="local")&&!r.includes(e.cwd))?[...r,e.cwd]:r,
    {origins:a}=await v.o({hostId:t.id,dirs:bridgeRoots},G),o=P.Q({sourceWorkspaceRoot:e.cwd`);
  return replace(s, 'sourceGitOrigins:i,destinationWorkspaceRoots:r,destinationGitOrigins:a',
                    'sourceGitOrigins:i,destinationWorkspaceRoots:bridgeRoots,destinationGitOrigins:a');
}

function dropdown(s) {
  const before = 'let O=k._(tf.n,t);x[4]!==b';
  return replace(s, before, `let O=k._(tf.n,t);
    const pair=k._(e9.gitOriginsQuery$,{params:{hostId:S,dirs:L?[L]:[]},source:"local_remote_dropdown"})
        ?.data?.origins?.find(row=>row.dir===L)?.desktopBridgeRemote;
    if(A==="paginated"&&pair&&L===N){
      O=O.filter(item=>item.project?.hostId===pair&&item.project?.remotePath===L);
      if(S===pair&&P===L||O.length) A=null;
    }
    x[4]!==b`);
}

function renderer(src) {
  const begin = src.indexOf('mQ8f:(function(');
  const end = src.indexOf('COxf:(function(', begin);
  if (begin < 0 || end < 0) throw Error('Missing handoff module');
  let s = src.slice(begin, end);
  s = replace(s, 'if(L?.historyMode==="paginated")', `
    const peer=C.id==="local"?T:C;
    const same=y===b&&peer.kind==="ssh"&&(C.id==="local"||T.id==="local")&&
      (await p.V("git").request({method:"git-origins",params:{
        hostConfig:peer,dirs:[y],operationSource:"local_remote_dropdown"
      }})).origins.some(row=>row.dir===y&&row.desktopBridgeRemote===peer.id);
    if(n===""&&!same)return{status:"error",message:"请核对同路径接力设置和对端的项目目录。"};
    const paged=L?.historyMode==="paginated";
    if(paged&&!same)`);
  s = replace(s, 'let{worktreesSegment:j}=await s.K(T.id)', 'let{worktreesSegment:j}=same?{}:await s.K(T.id)');
  s = replace(s, 'if(L?.forkedFromId!=null)', 'if(!same&&L?.forkedFromId!=null)');
  s = replace(s, 'sourceRolloutPath:U,', 'sourceRolloutPath:U,...(same?{desktopBridgeSamePath:true,desktopBridgePaged:paged,desktopBridgeThread:t}:{}),');
  s = replace(s, 'rolloutPath:q.rolloutPath,cwd:', 'rolloutPath:q.session??q.rolloutPath,cwd:');
  s = replace(s, 'D=n.conversationId,i.s(e,n)', `
    D=n.conversationId;i.s(e,n);
    if(same){
      if(!D||D===t||n.synchronization?.status==="failed")throw Error("Target fork did not finish");
      const rpc=(method,params)=>__rpc.V(e,T.id).sendRequest(method,params);
      const projects=await rpc("project/list",{limit:100});
      const project=projects.data.find(row=>row.roots[0]?.path===b) ??
        (await rpc("project/create",{name:b.split("/").pop(),roots:[{path:b}],idempotencyKey:crypto.randomUUID()})).project;
      await rpc("thread/metadata/update",{threadId:D,projectId:project.id});
      if(q.session) await rpc("thread/archive",{threadId:t});
    }`);
  s = replace(s, 'var r=n("zi5V")', 'var __rpc=n("tR6j"),r=n("zi5V")');
  s = replace(s, 'catch(e){try{await u.e().setOwnerThread', 'catch(e){if(same){P?.();return{status:"error",message:String(e?.message??e)}}try{await u.e().setOwnerThread');
  s = replace(s, 'await a.Z(e,T.id,D,n,q.worktreeGitRoot),await g.b(', 'same||await a.Z(e,T.id,D,n,q.worktreeGitRoot),same||await g.b(');
  return matches(src.slice(0,begin) + s + src.slice(end));
}

module.exports={worker,renderer,dropdown};
if (require.main===module) {
  const [workerPath, web, binary] = process.argv.slice(2);
  function chunk(id) {
    const names = fs.readdirSync(web).filter(x=>x.startsWith(id+'.') && x.endsWith('.js'));
    if(names.length!==1) throw Error('Unexpected Desktop bundle '+id);
    return path.join(web,names[0]);
  }
  for (const [file, fn] of [[workerPath, s=>worker(s,binary)], [chunk('509236'),renderer],
             [chunk('206043'),dropdown], [chunk('647747'),require('./footer_patch.cjs')], [chunk('116919'),require('./menu_patch.cjs')]]) {
    fs.writeFileSync(file, fn(fs.readFileSync(file,'utf8')));
  }
}
