'use strict';

// Runs inside the renderer's MhBV module. Use its own local project, RPC,
// conflict-checked workspace file service, and sidebar notification service.
function desktopBridgeMenu(scope, project) {
  const root = project.path;
  if (project.projectKind !== 'local' || project.isCodexWorktree ||
      (project.rootPaths && project.rootPaths[0] !== root) ||
      !root?.startsWith('/') || root === '/' || /\/\.{1,2}(?:\/|$)/.test(root)) return [];
  const directory = root.replace(/\/+$/, '') + '/.codex';
  const path = directory + '/desktop-bridge.toml';
  // Only edit scalar options in the project table. Keep the user's root
  // arrays, comments and formatting verbatim. Reject ambiguous documents.
  function edit(text, host, action, next) {
    const pair = 'hosts = ["local", "' + host + '"]';
    if (text === null) {
      if (action !== 'enable') throw Error('Configuration disappeared');
      return '[project]\nenabled = true\n' + pair + '\ndefault_host = "local"\n';
    }
    if (text.includes('"""') || text.includes("'''")) throw Error('Multiline string');
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(nl);
    const fields = new Map();
    let section;
    for (const [i,line] of lines.entries()) {
      const code = line.split('#',1)[0].trim();
      if (!code) continue;
      const table = /^\[(project|handoff|environment(?:\.[^\]]+)?)\]$/.exec(code);
      if (table) section = table[1];
      else if (section?.startsWith('environment.')) continue;
      const key = table ? section : section + '.' + code.split('=',1)[0].trim();
      if (fields.has(key)) throw Error('Duplicate bridge field');
      if (!table && !['project.enabled','project.hosts','project.default_host',
                       'handoff.enabled','handoff.strategy','environment.hosts'].includes(key))
        throw Error('Unsupported field');
      fields.set(key, {i,code});
    }
    const read = field => fields.get(field)?.code;
    const old = fields.has('handoff');
    if (old === fields.has('project')) throw Error('Missing or ambiguous bridge configuration');
    const sectionName = old ? 'handoff' : 'project';
    const flag = fields.get(sectionName + '.enabled');
    const enabled = /^enabled\s*=\s*(true|false)$/.exec(flag?.code ?? 'enabled=true')?.[1];
    const names = /^hosts\s*=\s*\[\s*(["'])([\w.:-]+)\1\s*,\s*(["'])([\w.:-]+)\3\s*,?\s*\]$/.exec(
      read(old ? 'environment.hosts' : 'project.hosts'));
    const current = /^default_host\s*=\s*(["'])([\w.:-]+)\1$/.exec(read('project.default_host') ?? 'default_host="local"');
    if (!names || !enabled || !current || !['local',host].includes(current[2]) ||
        ![names[2],names[4]].includes(host) || ![names[2],names[4]].includes('local')) throw Error('Invalid project');
    const header = fields.get(sectionName).i;
    if (old) {
      if (action !== 'enable' || !flag || !/^strategy\s*=\s*(["'])same-path\1$/.test(read('handoff.strategy')))
        throw Error('Unsupported legacy configuration');
      lines[header] = lines[header].replace('[handoff]','[project]') + nl + pair + nl + 'default_host = "local"';
      for (const key of ['handoff.strategy','environment','environment.hosts']) {
        const i = fields.get(key).i;
        lines[i] = lines[i].includes('#') ? lines[i].replace(/^[^#]*/, '') : null;
      }
    } else if ((action === 'enable') !== (enabled === 'false')) throw Error('Stale project settings');
    if (action === 'default') {
      const entry = fields.get('project.default_host');
      if (entry) lines[entry.i] = lines[entry.i].replace(/(["'])[\w.:-]+\1/, '$1' + next + '$1');
      else lines[header] += nl + 'default_host = "' + next + '"';
    } else {
      const value = String(action === 'enable');
      if (flag) lines[flag.i] = lines[flag.i].replace(/(enabled\s*=\s*)(?:true|false)/, '$1' + value);
      else lines[header] += nl + 'enabled = ' + value;
    }
    return lines.filter(line=>line!==null).join(nl);
  }

  const policy = scope.get(n('MnrL').bridgeProjects);
  const host = policy?.host;
  if (!/^[\w][\w.:-]*$/.test(host ?? '') || host === 'local') return [];
  const active = policy.projects?.find(p => p.root === root);
  const next = active?.defaultHost === host ? 'local' : host;
  const label = next === 'local' ? '本机' : next;
  const toggle = active ? '关闭多环境' : policy.handoff?.includes(root) ? '升级为多环境' : '开启多环境';
  function item(action, title) {
    return {
      id: 'desktop-bridge-' + action, icon: tU.aY, selectAfterClose: true,
      message: {id:'desktopBridge.' + action, defaultMessage:title},
      onSelect: () => apply(action),
    };
  }
  return [item(active ? 'disable' : 'enable', toggle),
          ...(active ? [item('default','新聊天默认切换到 ' + label)] : [])];

  async function apply(action) {
    const toast = scope.get(rg.I);
    try {
      const fresh = await globalThis.desktopBridgeProjects();
      if (fresh?.host !== host || fresh.projects?.find(p=>p.root===root)?.defaultHost !== active?.defaultHost)
        throw Error('Host or policy changed');
      const rpc = n('tR6j').V(scope, 'local');
      const files = tI.appServices.workspaceFiles;
      const metadata = p => rpc.sendRequest('fs/getMetadata', {path: p}).catch(err => {
        const code = err?.errorCode ?? err?.code;
        if (code === 'ENOENT' || ((code == null || typeof code === 'number') &&
            /(?:^|:\s*)ENOENT\b|No such file or directory(?: \(os error 2\))?$|\(os error 2\)$/.test(err?.message))) return null;
        throw err;
      });
      const dir = await metadata(directory);
      if (!dir) await rpc.sendRequest('fs/createDirectory', {path: directory, recursive: false});
      else if (!dir.isDirectory || dir.isSymlink) throw Error('Unsafe directory');
      const stat = await metadata(path);
      let etag = 'missing', text = null;
      if (stat) {
        if (!stat.isFile || stat.isSymlink) throw Error('Unsafe file');
        const saved = await files.read({hostId: 'local', path, representation: 'blob', maxBytes: 65536});
        if (!saved.etag || saved.etag === 'missing' || typeof saved.blob !== 'string') throw Error('No revision');
        etag = saved.etag;
        text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(Uint8Array.from(atob(saved.blob), c => c.charCodeAt(0)));
      } else {
        const {entries} = await rpc.sendRequest('fs/readDirectory', {path: directory});
        if (entries.some(x => x.fileName === 'desktop-bridge.toml')) throw Error('Unresolved file');
      }
      const result = await files.write({hostId: 'local', path, bytes: new TextEncoder().encode(edit(text, host, action, next)), ifMatch: etag});
      if (result.outcome !== 'saved') throw Error('Write conflict');
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('desktop-bridge-changed'));
      if (action !== 'disable') {
        const applied = await globalThis.desktopBridgeProjects().catch(()=>null);
        const saved = applied?.projects?.find(p=>p.root===root);
        if (!saved || (action === 'default' && saved.defaultHost !== next)) {
          toast.danger('设置已保存但未生效，请确认目录已获信任，并检查各环境的根目录。',
            {errorAnalytics: {toastId: 'desktopBridge.notTrusted'}});
          return;
        }
      }
      const status = action === 'default' ? '新聊天默认使用 ' + label : action === 'enable' ? '已开启多环境' : '已关闭多环境';
      toast.success(status + ' · ' + (project.label || root));
    } catch {
      toast.danger('无法更新多环境设置，请检查此项目的 .codex/desktop-bridge.toml', {errorAnalytics: {toastId: 'desktopBridge.toggleFailed'}});
    }
  }
}

module.exports = function patch(src) {
  const menu = 'let h0=ta.Y({archive:{id:"sidebarElectron.archiveProjectThreads"';
  const items = 'projectKind:t.projectKind,sectionItems:h})})(b,m,_.prepare()';
  if (src.includes('function desktopBridgeMenu(') ||
      ![menu, items].every(k => src.split(k).length === 2) ||
      !['MhBV:(function(e,t,n){','tI=n("J3me")','rg=n("mQOG")','tU=n("zeOu")'].every(k => src.includes(k)))
    throw Error('Unsupported or already patched sidebar');
  return src.replace(menu, () => desktopBridgeMenu.toString() + '\n' + menu)
    .replace(items, items.replace('sectionItems:h', 'sectionItems:[...h,...desktopBridgeMenu(e,t)]'));
};
