'use strict';

// Runs inside the renderer's MhBV module. Use its own local project, RPC,
// conflict-checked workspace file service, and sidebar notification service.
function desktopBridgeMenu(scope, project) {
  const root = project.path;
  if (project.projectKind !== 'local' || project.isCodexWorktree ||
      (project.rootPaths && (project.rootPaths.length !== 1 || project.rootPaths[0] !== root)) ||
      !root?.startsWith('/') || root === '/' || /\/\.{1,2}(?:\/|$)/.test(root)) return [];
  const directory = root.replace(/\/+$/, '') + '/.codex';
  const path = directory + '/desktop-bridge.toml';
  return [{
    id: 'desktop-bridge-same-path',
    icon: tU.aY,
    message: {id: 'desktopBridge.toggleSamePath', defaultMessage: '切换同路径接力'},
    selectAfterClose: true,
    async onSelect() {
      const toast = scope.get(rg.I);
      try {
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
        let etag = 'missing', enabled = true;
        let text = '[handoff]\nenabled = true\nstrategy = "same-path"\n\n[environment]\nhosts = ["local", "clab"]\n';
        if (stat) {
          if (!stat.isFile || stat.isSymlink) throw Error('Unsafe file');
          const saved = await files.read({hostId: 'local', path, representation: 'blob', maxBytes: 65536});
          if (!saved.etag || saved.etag === 'missing' || typeof saved.blob !== 'string') throw Error('No revision');
          etag = saved.etag;
          text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(Uint8Array.from(atob(saved.blob), c => c.charCodeAt(0)));
          // Accept only simple bridge TOML. Preserve comments, spacing, CRLF and hosts.
          const seen = new Set();
          let table = '';
          for (const line of text.split(/\r?\n/)) {
            const s = line.split('#', 1)[0].trim();
            if (!s) continue;
            const section = /^\[(handoff|environment)\]$/.exec(s);
            if (section) table = section[1];
            const key = section ? table : table + '.' + s.split('=', 1)[0].trim();
            if (seen.has(key)) throw Error('Duplicate field');
            seen.add(key);
            if (section) continue;
            if (key === 'handoff.enabled' && /^enabled\s*=\s*(true|false)$/.test(s)) enabled = s.endsWith('false');
            else if (key === 'handoff.strategy' && /^strategy\s*=\s*(["'])same-path\1$/.test(s)) continue;
            else if (key === 'environment.hosts' && /^hosts\s*=\s*\[\s*(?:(?:"[\w.:-]+"|'[\w.:-]+')\s*,\s*)*(?:"[\w.:-]+"|'[\w.:-]+')?\s*\]$/.test(s)) continue;
            else throw Error('Unrecognized bridge configuration');
          }
          if (!seen.has('handoff.enabled')) throw Error('Missing flag');
          text = text.replace(/^([ \t]*enabled[ \t]*=[ \t]*)(?:true|false)/m, '$1' + enabled);
        } else {
          const {entries} = await rpc.sendRequest('fs/readDirectory', {path: directory});
          if (entries.some(x => x.fileName === 'desktop-bridge.toml')) throw Error('Unresolved file');
        }
        const result = await files.write({hostId: 'local', path, bytes: new TextEncoder().encode(text), ifMatch: etag});
        if (result.outcome !== 'saved') throw Error('Write conflict');
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('desktop-bridge-changed'));
        toast.success((enabled ? '已开启' : '已关闭') + '同路径接力 · ' + (project.label || root));
      } catch {
        toast.danger('无法切换同路径接力，请检查此项目的 .codex/desktop-bridge.toml', {errorAnalytics: {toastId: 'desktopBridge.toggleFailed'}});
      }
    }
  }];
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
