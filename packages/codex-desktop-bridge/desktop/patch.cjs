'use strict';
const fs = require('node:fs');
const path = require('node:path');

function replace(s, before, after) {
  if (s.split(before).length !== 2) throw Error('Desktop patch anchor changed: ' + before);
  return s.replace(before, () => after);
}

// The worker runs locally, even for SSH Git requests. Only local policy can opt in.
async function bridgeCall(...args) {
  const data = await new Promise((ok,fail)=>
    require('node:child_process').execFile('@codexBridge@',args,{timeout:5000},
      (err,out)=>err?fail(Error('无法读取本机项目或连接执行环境。')):ok(out)));
  return JSON.parse(data);
}
async function desktopBridgeEnabled(root, hostId) {
  const fs = require('node:fs');
  if (!root || !fs.existsSync(root + '/.codex/desktop-bridge.toml')) return false;
  const {host,handoff} = await bridgeCall('projects');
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
  const hooks = `
    case "desktop-bridge-projects":
      c=l$(await bridgeCall("projects"));break;
    case "desktop-bridge-environment":
      if(!p.isLocal || typeof e.params.root!=="string" || typeof e.params.core!=="string")
        throw Error("Expected a local environment request");
      c=l$(await bridgeCall("environment",e.params.root,e.params.core));break;
  `;
  const origin='case"git-origins":';
  s=replace(s,origin,hooks+origin);
  const helper = desktopBridgeEnabled.toString()+'\n'+bridgeCall.toString().replace("'@codexBridge@'", JSON.stringify(binary));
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
    if(same) {
      try {
        return await route({scope:e,threadId:t,cwd:y,from:C,to:T,operationId:S,conversation:L,
          worker:p.V("git"),load:desktopLoad,progress:M});
      } catch(error){
        P?.();return {status:"error",message:String(error?.message??error)};
      }
    }
    if(L?.historyMode==="paginated")`);
  s = replace(s,'var r=n("zi5V")',require('./adapter.cjs').routerSource()+'\nconst desktopLoad=n;var r=n("zi5V")');
  const joined=matches(src.slice(0,begin)+s+src.slice(end));
  return require('./adapter.cjs').patch(require('./projects.cjs')(joined),replace);
}

function sidebar(src) {
  return require('./adapter.cjs').operation(require('./menu_patch.cjs')(src),replace);
}

module.exports={worker,renderer,dropdown,sidebar};
if (require.main===module) {
  const [workerPath, web, binary] = process.argv.slice(2);
  const chunks=require('./bundles.cjs').findModules(web);
  const run=(file,...args)=>require('node:child_process').execFileSync(process.execPath,
    [path.join(__dirname,file),...args],{stdio:'inherit'});
  run('worker_test.cjs',workerPath);
  run('renderer_test.cjs',chunks.renderer);
  run('projects_test.cjs',chunks.renderer);
  run('menu_test.cjs',chunks.sidebar);
  run('footer_test.cjs',chunks.footer);
  run('adapter_test.cjs',chunks.renderer,chunks.sidebar);
  for (const [file, fn] of [[workerPath, s=>worker(s,binary)], [chunks.renderer,renderer],
             [chunks.dropdown,dropdown], [chunks.footer,require('./footer_patch.cjs')], [chunks.sidebar,sidebar]]) {
    const content=fn(fs.readFileSync(file,'utf8'));
    require('node:child_process').execFileSync(process.execPath,
      ['--input-type='+ (file===workerPath?'commonjs':'module'),'--check'],{input:content});
    fs.writeFileSync(file,content);
  }
  run('signals_test.cjs',chunks.renderer,chunks.footer,chunks.signals);
}
