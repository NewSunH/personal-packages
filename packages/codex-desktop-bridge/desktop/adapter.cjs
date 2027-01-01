'use strict';
const {switchCore,projectFor} = require('./threads.cjs');
const environmentManager = require('./environments.cjs');

// Version-dependent bindings to Desktop's module loader. All request clients and
// navigation belong to the original app. The local worker alone reads policy.
function installBridge(load) {
  const manager = environmentManager();
  const request=(method,extra={})=>load('YDmo').V('git').request({method,params:{
    hostConfig:load('slS7').v('local',[]),operationSource:'local_remote_dropdown',...extra}});
  globalThis.desktopBridgeProjects=()=>request('desktop-bridge-projects');
  const rpc=(scope,host)=>(op,params)=>load('tR6j').V(scope,host).sendRequest(op,params);
  const credentials=(root,core)=>request('desktop-bridge-environment',{root,core});
  const policy=scope=>scope.get(load('MnrL').bridgeProjects);
  function prepare(scope,host,input,override,cwd) {
    if(input.cloudThreadPrototype || input.chatGptProject || input.cloudEnvironment || input.backgroundThread)
      return;
    const root=override?.workspaceRoots?.[0]??input.existingWorkspaceRoot??input.workspaceRoots?.[0]??cwd;
    const project=manager.find(policy(scope),host,root);
    if (!project) return;
    const {core}=manager.draft(project);
    const target=manager.id(core);
    const roots=project.roots[core];
    if (target!==host && (input.fileAttachments?.length || input.addedFiles?.length))
      throw Error('请先在目标主机新建聊天，再添加文件。');
    return {host:target,root,roots,input:{...input,workspaceRoots:roots,existingWorkspaceRoot:root,
      ...(host===target?{}:{localProjectId:undefined,remoteProjectId:undefined})}};
  }
  async function start(scope,host,input,options) {
    if ((input.turnTrigger??'composer')!=='composer'||input.sideConversation||input.workspaceKind==='projectless'||
        options.worktreeInit||options.chatGptProject||options.spaceProjectBinding||
        (input.mode??'default')!=='default'||(input.threadStartKind??'default')!=='default') return;
    const project=manager.find(policy(scope),host,input.cwd??input.workspaceRoots?.[0]);
    if (!project) return;
    const core=manager.alias(host);
    const target=host, roots=project.roots[core];
    const client=rpc(scope,target);
    const projectId=await projectFor(client,roots);
    const environments=await manager.resolve(project,null,core,client,credentials);
    const prepared={...options,prepareFirstTurnEnvironments:async()=>environments,
      afterConversationCreated:async(thread,...args)=>{
        manager.bind(project,thread,core);
        load('qFGj').Ky(scope,thread,target);
        await client('thread/metadata/update',{threadId:thread,projectId});
        await options.afterConversationCreated?.(thread,...args);
      }};
    const assignment=input.projectAssignment;
    const matches=assignment?.projectKind==='local'?target==='local':assignment?.hostId===target;
    return {host:target,projectId,options:prepared,input:{...input,cwd:project.root,
      workspaceRoots:roots,projectAssignment:matches?assignment:undefined}};
  }
  async function turn(scope,host,thread,cwd,context) {
    const project=manager.find(policy(scope),host,cwd);
    if (!project) return context;
    const env=await manager.resolve(project,thread,manager.alias(host),rpc(scope,host),credentials);
    return {...context,initialEnvironments:env};
  }
  return Object.assign(manager,{prepare,start,turn});
}

// The native operation driver still owns the dialog and progress model.
async function route({scope,threadId,cwd,from,to,operationId,conversation,worker,load,progress}) {
  const host=to.id.replace(/^remote-ssh-discovered:/,'');
  const policy=await globalThis.desktopBridgeProjects();
  const project=policy.projects.find(p=>p.root===cwd);
  const remote=from.id==='local'?to:from;
  if (remote.id!=='remote-ssh-discovered:'+policy.host || !policy.handoff.includes(cwd))
    throw Error('项目配置已变更，请重新打开菜单。');
  const roots=project?.roots[host]??[cwd];
  const client=cfg=>load('tR6j').V(scope,cfg.id);
  const rpc=cfg=>(method,params)=>client(cfg).sendRequest(method,params);
  const transfer=async sourceRolloutPath=>{
    const result=await worker.request({method:'move-thread-to-host-worktree',params:{
      operationId,hostConfig:from,destinationHostConfig:to,operationSource:'move_to_host_worktree',
      sourceCwd:cwd,sourceBranch:'',sourceRolloutPath,destinationWorkspaceRoot:cwd,
      destinationWorktreeGitRoot:null,destinationWorktreeWorkspaceRoot:null,stashDestinationWorktree:false,
      desktopBridgeSamePath:true,desktopBridgeThread:threadId}});
    if (result.status!=='success'||!result.desktopBridgeSamePath) throw Error(result.message||'传输失败。');
    return result;
  };
  await switchCore({source:rpc(from),target:rpc(to),threadId,cwd,roots,transfer,
    title:conversation?.title,progress});
  // Once committed, never turn a view refresh error into another migration.
  load('qFGj').Ky(scope,threadId,to.id);
  if (project) globalThis.desktopBridge.choose(project,threadId,host);
  try { await client(to).ensureConversationFirstPage(threadId,load('RjUI').D); } catch {}
  return {status:'success',conversationId:threadId,desktopBridgeHost:to.id};
}

function patch(src,replace) {
  const start='MnrL:(function(e,t,n){';
  // Native UI components subscribe to MnrL. Install synchronously before
  // the first subscription, with lazy imports to avoid module cycles.
  src=replace(src,start,start+`
    ${environmentManager}
    ${projectFor}
    ${installBridge}
    globalThis.desktopBridge=installBridge(n);
  `);
  const create='async function D(e,t,i,L={}){let G,F,{resolvedConfig:H,';
  src=replace(src,create,`async function D(e,t,i,L={}){
    const bridge=await globalThis.desktopBridge?.start(e,t,i,L);
    if (bridge) { t=bridge.host; i=bridge.input; L=bridge.options; }
    let G,F,{resolvedConfig:H,`);
  const inputs='let o=i.readEnvironments;return null!=o&&';
  src=replace(src,inputs,'if(bridge)i.projectId=bridge.projectId;'+inputs);
  // Ordinary composer sends and queued replays share the same preparation.
  const follow='ei.request.additionalContext=I.A(i.additionalContext,';
  src=replace(src,follow,`if(globalThis.desktopBridge&&!b)
    ei.context=await globalThis.desktopBridge.turn(e,n,a,x,ei.context);
    `+follow);
  return src;
}

function operation(src,replace) {
  const before='await pk.C({scope:e,conversationId:c,hostId:I,sourceThreadRunning:null!=w&&px.B(w)})';
  src=replace(src,before,`const bridgeSelected=b(l);
    if(f==="to-host-worktree" && w && px.B(w) && (d==="" ||
        p.cwd===p.destinationWorkspaceRoot && globalThis.desktopBridge?.find((await globalThis.desktopBridgeProjects()),I,p.cwd)))
    return void h(u,e=>{e.status="error";e.errorMessage="请等待当前轮次完成再切换 Core。"});
    `+before);
  const branch='if(m.conversationId===c)return void h(u,e=>{e.status="warning"';
  src=replace(src,branch,`if(m.desktopBridgeHost){
    h(u,e=>{e.status="success";e.desktopBridgeHost=m.desktopBridgeHost;e.targetConversationId=c});
    if(bridgeSelected)a(c,m.desktopBridgeHost,{replace:true});
    return;
  }`+branch);
  return replace(src,'i.has(r)||b(n)||(i.add(r),g(n))','n.desktopBridgeHost||i.has(r)||b(n)||(i.add(r),g(n))');
}

module.exports={patch,operation,installBridge,route,
  routerSource:()=>[projectFor,switchCore,route].join('\n')};
