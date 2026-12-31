'use strict';

// This function runs in xfuo, the same module as the permissions control.
// Read the thread's execution target even when the active sidebar project differs.
function DesktopBridgeFooter({id, compact}) {
  const React = n('PsLZ'), {jsx,jsxs} = n('Kkz8'), atoms = n('KQsa');
  const scope = atoms.g(n('acXn').P);
  const {cwd, hostId, hostConfig} = n('F9p5').K(id);
  const hosts = atoms.y(n('wEbs').x);
  const status = n('udaI').U(id)?.status;
  const busy = status==='queued' || status==='running';
  const [pair,setPair] = React.useState(null);
  const [open,setOpen] = React.useState(false);
  React.useEffect(() => {
    let revision = 0;
    if (!cwd?.startsWith('/') || !hostId) return;
    // Look up local policy even for an SSH chat. No peer connection on mount.
    async function refresh() {
      const req = ++revision;
      let remote;
      try {
        const local = hostId === 'local' ? hostConfig : n('slS7').v('local', []);
        const {origins} = await n('YDmo').V('git').request({
          method:'git-origins', params:{hostConfig:local, dirs:[cwd], operationSource:'local_remote_dropdown'},
        });
        remote = origins.find(row=>row.dir===cwd && row.root===cwd)?.desktopBridgeRemote;
      } catch { /* Missing local metadata leaves the control hidden. */ }
      if (req===revision) setPair(remote ? {cwd,remote} : null);
    }
    refresh();
    window.addEventListener('desktop-bridge-changed',refresh);
    return () => { ++revision; window.removeEventListener('desktop-bridge-changed',refresh); };
  }, [cwd,hostId,hostConfig]);
  if (!pair || pair.cwd!==cwd || (hostId!=='local' && hostId!==pair.remote)) return null;
  const local = hostId==='local', alias = pair.remote.replace(/^remote-ssh-discovered:/,'');
  const current = local ? '本机' : alias, label = local ? alias : '本机';
  const connected = !local || hosts.some(h=>h.hostId===pair.remote);
  const menu = n('G6yb');
  const hint = '聊天接力 · 当前在'+current;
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
    if (!connected || busy) return;
    const root = n('zi5V').Ms(cwd);
    n('KQ0l').q(scope,n('YxuU').R,{
      conversationId:id, composerViewState:scope.get(n('XXLg').n),
      conversationTitle:scope.get(n('GJLY').N,id), currentBranch:'', desktopBridgeSamePath:true,
      cwd:root, destinationWorkspaceRoot:root, destinationHostId:local?pair.remote:'local', destinationLabel:label,
    });
  }
  return jsxs(menu.A,{triggerButton:trigger,open,onOpenChange:setOpen,side:'top',align:'start',
    children:[jsx(menu.m.Title,{children:'聊天接力 · '+current}),
      jsx(menu.m.Item,{disabled:busy||!connected,onSelect:select,
        children:busy?'正在接力':!connected?label+' 未连接':'在'+(local?' '+label+' ':label)+'继续'})]});
}

module.exports = function patch(src) {
  function replace(before, after) {
    if (src.split(before).length!==2) throw Error('Unexpected composer anchor '+before);
    src=src.replace(before,()=>after);
  }
  const rb = 'function rb(e){let t,n,r,s,d,u=(0,a.c)(10);';
  const permission = '(0,o.jsx)(aQ.V,{...n,clientThreadId:s,open:p})';
  replace(rb,DesktopBridgeFooter.toString()+'\n'+rb);
  replace('d='+permission, 'd=(0,o.jsxs)(o.Fragment,{children:['+permission+
    ',n.conversationId?(0,o.jsx)(DesktopBridgeFooter,{id:n.conversationId,compact:n.hideLabel},n.conversationId):null]})');

  // Keep the standard dialog and its queue, attachment and running-turn checks.
  // The same-path request has no branch. It must never create a Git worktree.
  const forward = 'currentBranch:u,cwd:c,destinationHostId:m,destinationWorkspaceRoot:p,destinationLabel:g}),l[2]=i';
  replace(forward,'desktopBridgeSamePath:e.desktopBridgeSamePath,'+forward);
  replace('let eb=0===L.length,ex=eb?', 'let bridge=e.desktopBridgeSamePath===true,eb=!bridge&&0===L.length,ex=eb?');
  replace('let eS=en&&null!=eC;', 'let eS=!bridge&&en&&null!=eC;');
  replace('else if(0===ey.length){let e;et[22]', 'else if(bridge){eR=null}else if(0===ey.length){let e;et[22]');
  replace('children:eb?ek?(0,o.jsx)(c.s,{id:"localConversation.moveToHostWorktree.modal.detachedSubtitleExistingWorktree"',
    'children:bridge?"接力到 "+ec+" 的同路径项目。保留聊天历史，不切换 Git 分支，也不复制项目文件。":eb?ek?(0,o.jsx)(c.s,{id:"localConversation.moveToHostWorktree.modal.detachedSubtitleExistingWorktree"');
  const steps = 'stepIds:["prepare-host-transfer","transfer-host-artifacts",ek?';
  replace(steps,'stepIds:bridge?["prepare-host-transfer","transfer-host-artifacts","switching-thread"]:["prepare-host-transfer","transfer-host-artifacts",ek?');
  return src;
};
module.exports.footer=DesktopBridgeFooter;
