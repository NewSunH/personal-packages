'use strict';

// Per-window choices only. Never store bearer tokens or Electron objects here.
function environmentManager() {
  const drafts = new Map(), choices = new Map();
  const alias = id=>id.replace(/^remote-ssh-discovered:/,'');
  const id = name=>name==='local'?'local':'remote-ssh-discovered:'+name;
  const find = (policy,host,cwd)=>policy?.projects?.find(p=>p.root===cwd && p.hosts.includes(alias(host)));
  const draft = project => drafts.get(project.root)??{core:project.defaultHost};
  const selected = (project,thread,core) => {
    const state = thread ? choices.get(thread) : draft(project);
    return state?.core===core && state.environments ? state.environments : [core];
  };
  function choose(project,thread,core,environments) {
    if (!project.hosts.includes(core) || environments?.some(h=>!project.hosts.includes(h)) ||
        environments?.length===0) throw Error('请选择一个可用环境。');
    (thread?choices:drafts).set(thread||project.root,{core,environments});
  }
  function bind(project,thread,core) {
    choose(project,thread,core,selected(project,null,core));
    drafts.delete(project.root);
  }
  async function resolve(project,thread,core,rpc,credentials) {
    const enabled = selected(project,thread,core);
    const result = [];
    for(const name of [core,...project.hosts.filter(x=>x!==core)]) {
      if(!enabled.includes(name)) continue;
      let environmentId='local';
      if (name!==core) {
        const params=await credentials(project.root,id(core));
        environmentId=params.environmentId;
        const ready=async()=> (await rpc('environment/status',{environmentId})).status==='ready';
        if (!await ready().catch(()=>false)) {
          await rpc('environment/add',params);
          for(let i=0;!await ready();++i) {
            if (i>=40) throw Error('执行环境未连接，请检查连接或取消勾选。');
            await new Promise(r=>setTimeout(r,100));
          }
        }
      }
      result.push({environmentId,cwd:project.root,runtimeWorkspaceRoots:project.roots[name]});
    }
    return result;
  }
  return {alias,id,find,draft,selected,choose,bind,resolve};
}
module.exports = environmentManager;
