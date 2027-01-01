'use strict';

// MnrL supplies the project switcher and the sidebar. Share one subscription
// with the composer and let the native signal teardown stop any pending read.
function watchBridgeProjects(_, {set}) {
  let version = 0;
  async function reload() {
    const current = ++version;
    let policy;
    try { policy = await globalThis.desktopBridgeProjects?.(); }
    catch { /* Keep ordinary Desktop grouping if the local worker is absent. */ }
    if (current === version) set(policy ?? null);
  }
  reload();
  window.addEventListener('desktop-bridge-changed', reload);
  return () => { ++version; window.removeEventListener('desktop-bridge-changed', reload); };
}

// Keep the existing local group as the stable sidebar ID. Use the original
// thread keys, whose host is selected by Desktop before it groups the rows.
// Never persist a synthetic local assignment (it would change host routing).
function bridgeGroups(groups, policy, tasks, enabled, projectless, assignments) {
  if (!policy?.projects?.length) return groups;
  const byRoot = new Map();
  function claim(key, target) {
    if (byRoot.has(key) && byRoot.get(key) !== target) byRoot.set(key, null);
    else byRoot.set(key, target);
  }
  for (const project of policy.projects) {
    const candidates = groups.filter(g => g.projectKind === 'local' &&
      (g.rootPaths ?? [g.path]).includes(project.root));
    if (candidates.length !== 1) continue;
    for (const host of project.hosts) {
      const id = host === 'local' ? host : 'remote-ssh-discovered:' + host;
      for (const dir of project.roots[host]) claim(id + '\0' + dir, candidates[0]);
    }
  }
  if (!byRoot.size) return groups;
  const merged = new Map();
  function add(group, keys) {
    if (!merged.has(group)) merged.set(group, new Set(group.threadKeys));
    for (const key of keys) merged.get(group).add(key);
  }
  const visible = groups.filter(group => {
    if (group.projectKind !== 'remote') return true;
    const target = byRoot.get(group.hostId + '\0' + group.path);
    if (!target) return true;
    if (group.threadKeys?.length) add(target, group.threadKeys);
    return false;
  });
  // The remote folder need not be pinned or even saved on this Desktop.
  // Respect existing placement, explicit projectless rows and disabled hosts.
  if (!tasks) return visible;
  const filed = new Set(groups.flatMap(g => g.threadKeys));
  for (const task of tasks) {
    const {key, conversationId:id, cwd, hostId = 'local'} = task;
    if (filed.has(key) || task.kind !== 'local' || !id || !cwd ||
        task.workspaceKind === 'projectless' || projectless.has(id) ||
        assignments?.[id]?.projectOrigin === 'chatgpt' ||
        (hostId !== 'local' && !enabled.has(hostId))) continue;
    const target = byRoot.get(hostId + '\0' + cwd);
    if (target) add(target, [key]);
  }
  if (!merged.size) return visible;
  return visible.map(g => merged.has(g) ? {...g, threadKeys:[...merged.get(g)]} : g);
}

module.exports = function projectPatch(src) {
  function replace(before, after) {
    if (src.split(before).length !== 2) throw Error('Unexpected sidebar anchor ' + before);
    src = src.replace(before, () => after);
  }
  const exports = 'MnrL:(function(e,t,n){n.d(t,{V:()=>J,';
  replace(exports, exports + 'bridgeProjects:()=>bridgeProjects,');
  const init = 'let j=["cwd","hostId","workspaceKind"],G=[],F=[],H=new Set,';
  replace(init, watchBridgeProjects.toString() + '\n' + bridgeGroups.toString() +
    '\nconst bridgeProjects=a.A(g.u,()=>null,watchBridgeProjects);\n' + init);
  const list = 'l([...T.k(e(_.C),t,n,e(_.l,void 0).data?.codexHome),...T.R(r,e(L.e))],h.F(e,o.h6.PROJECT_ORDER))';
  replace(list, 'bridgeGroups(' + list + ',e(bridgeProjects))');
  // X is also called by the archive browser. Only the live sidebar passes
  // policy. Use H, the rows remaining after native space and placement filters.
  replace('function X(e,t){"use owl ic1:12";let n=e(Q)',
          'function X(e,t,policy){"use owl ic1:12";let n=e(Q)');
  replace('groups:ee,discoveredThreadWorkspaceRootHints:J,',
          'groups:policy?bridgeGroups(ee,policy,H,e(w.o),G,c):ee,discoveredThreadWorkspaceRootHints:J,');
  replace('=>X(e,e(z)),{isEqual:', '=>X(e,e(z),e(bridgeProjects)),{isEqual:');
  return src;
};
