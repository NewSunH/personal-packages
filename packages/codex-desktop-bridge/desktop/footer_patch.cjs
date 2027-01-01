'use strict';

// This function runs in xfuo, the same module as the permissions control.
// Read the thread's execution target even when the active sidebar project differs.
function DesktopBridgeFooter({id, compact}) {
  const React = n('PsLZ'), {jsx,jsxs} = n('Kkz8'), atoms = n('KQsa');
  const scope = atoms.g(n('acXn').P);
  const {cwd,hostId}=n('F9p5').K(id??null);
  const hosts=atoms.y(n('wEbs').x);
  // Subscribe to the same unkeyed family member that the sidebar reads.
  const policy=atoms._(n('MnrL').bridgeProjects,undefined);
  const status=n('udaI').U(id??'')?.status;
  const busy=status==='queued'||status==='running';
  const [open,setOpen] = React.useState(false);
  const [revision,refresh] = React.useState(0);
  const bridge=globalThis.desktopBridge;
  if (!bridge || !hostId || !policy?.handoff?.includes(cwd)) return null;
  const project=bridge.find(policy,hostId,cwd);
  const remote=bridge.id(policy.host);
  if ((!project && !id) || !['local',remote].includes(hostId)) return null;
  const core=id?bridge.alias(hostId):bridge.draft(project).core;
  const local=core==='local',other=local?policy.host:'local';
  const name=host=>host==='local'?'本机':host;
  const current=name(core),label=name(other);
  const connected=hosts.some(h=>h.hostId===remote);
  const menu=n('G6yb');
  const selected=project?bridge.selected(project,id,core):[core];
  const hint='运行 Core · '+current+' / 执行环境 · '+selected.map(name).join('、');
  const icon = jsx('svg',{width:15,height:15,viewBox:'0 0 24 24',fill:'none',
    stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,
    children:jsx('path',{d:local?'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4m-5 0h10':
      'M3 3h18v7H3zM3 14h18v7H3zM6.5 6.5h1m-1 11h1'})});
  const trigger = jsx(n('mIrB').$,{
    type:'button',color:'ghost',size:'composerSm','aria-label':hint,title:hint,
    'data-desktop-bridge':'handoff',className:'shrink-0',
    children:jsxs('span',{className:'inline-flex items-center gap-1 whitespace-nowrap',
      children:[icon,!compact&&current,jsx('svg',{width:10,height:10,viewBox:'0 0 10 10','aria-hidden':true,
        children:jsx('path',{d:'M2 3.5 5 6.5 8 3.5',stroke:'currentColor',strokeWidth:1.4,fill:'none'})})]})});
  function select() {
    setOpen(false);
    if ((!connected && other!=='local') || busy) return;
    if(!id) {
      bridge.choose(project,null,other);
      refresh(revision+1);
      return;
    }
    const root = n('zi5V').Ms(cwd);
    n('KQ0l').q(scope,n('YxuU').R,{
      conversationId:id, composerViewState:scope.get(n('XXLg').n),
      conversationTitle:scope.get(n('GJLY').N,id), currentBranch:'', desktopBridgeSamePath:true,
      cwd:root, destinationWorkspaceRoot:root, destinationHostId:bridge.id(other), destinationLabel:label,
    });
  }
  const items=[
    jsx(menu.m.Title,{children:'运行 Core'},'core'),
    jsx(menu.m.Item,{disabled:true,children:'●  '+current},'current'),
    jsx(menu.m.Item,{disabled:busy || (!connected && (id!=null||other!=='local')),onSelect:select,
      children:busy?'正在切换':!connected&&other!=='local'?label+' 未连接':'○  '+label},'other')];
  if(project) {
    items.push(jsx(menu.m.Title,{children:'执行环境 · 下一轮'},'env'));
    for (const host of project.hosts) {
      const active=selected.includes(host);
      items.push(jsx(menu.m.Item,{disabled:busy||(active&&selected.length===1)||(!active&&host!==core&&!connected),
        onSelect(){
          if(active&&selected.length===1)return;
          bridge.choose(project,id,core,active?selected.filter(x=>x!==host):[...selected,host]);
          refresh(revision+1);
        },children:(active?'✓  ':'　 ')+name(host)},'env-'+host));
    }
  }
  return jsxs(menu.A,{triggerButton:trigger,open,onOpenChange:setOpen,side:'top',align:'start',children:items});
}

module.exports = function patch(src) {
  function replace(before, after) {
    if (src.split(before).length!==2) throw Error('Unexpected composer anchor '+before);
    src=src.replace(before,()=>after);
  }
  // Select the host before Desktop binds the pending thread, prepares the
  // workspace, and records the URL to navigate to after first send.
  const choose='tu=ti?eu.f:th(v),{threadCreationHostId:tg,mode:tI}=eq(o,tu,to);';
  replace(choose,choose+`
    const selectedCore=ti||ta||tg!==tu?null:globalThis.desktopBridge?.prepare(e,tu,o,v,p);
    if(selectedCore) {
      tu=tg=selectedCore.host;
      o=selectedCore.input;
      if(v)v={...v,hostId:tu,workspaceRoots:selectedCore.roots};
    }
  `);
  const workspace='let h=(eC=tz,eS=tu,eM=tN,eC.cloudThreadPrototype';
  replace(workspace,`let h=selectedCore?{cwd:selectedCore.root,workspaceRoots:selectedCore.roots,
    projectlessOutputDirectory:null,projectAssignment:undefined}:(eC=tz,eS=tu,eM=tN,eC.cloudThreadPrototype`);
  const rb = 'function rb(e){let t,n,r,s,d,u=(0,a.c)(10);';
  const permission = '(0,o.jsx)(aQ.V,{...n,clientThreadId:s,open:p})';
  replace(rb,DesktopBridgeFooter.toString()+'\n'+rb);
  replace('d='+permission, 'd=(0,o.jsxs)(o.Fragment,{children:['+permission+
    ',(0,o.jsx)(DesktopBridgeFooter,{id:n.conversationId,compact:n.hideLabel},n.conversationId??"draft")]})');

  // Keep the standard dialog and its queue, attachment and running-turn checks.
  // The same-path request has no branch. It must never create a Git worktree.
  const forward = 'currentBranch:u,cwd:c,destinationHostId:m,destinationWorkspaceRoot:p,destinationLabel:g}),l[2]=i';
  replace(forward,'desktopBridgeSamePath:e.desktopBridgeSamePath,'+forward);
  replace('let eb=0===L.length,ex=eb?', 'let bridge=e.desktopBridgeSamePath===true,eb=!bridge&&0===L.length,ex=eb?');
  replace('let eS=en&&null!=eC;', 'let eS=!bridge&&en&&null!=eC;');
  replace('else if(0===ey.length){let e;et[22]', 'else if(bridge){eR=null}else if(0===ey.length){let e;et[22]');
  replace('children:eb?ek?(0,o.jsx)(c.s,{id:"localConversation.moveToHostWorktree.modal.detachedSubtitleExistingWorktree"',
    'children:bridge?"接力到 "+ec+" 的同路径项目。保留聊天 ID 和历史，切换后默认使用目标主机的执行环境。":eb?ek?(0,o.jsx)(c.s,{id:"localConversation.moveToHostWorktree.modal.detachedSubtitleExistingWorktree"');
  const steps = 'stepIds:["prepare-host-transfer","transfer-host-artifacts",ek?';
  replace(steps,'stepIds:bridge?["prepare-host-transfer","transfer-host-artifacts","switching-thread"]:["prepare-host-transfer","transfer-host-artifacts",ek?');
  return src;
};
module.exports.footer=DesktopBridgeFooter;
