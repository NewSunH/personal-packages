'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const patch = require('./menu_patch.cjs');
const source = fs.readFileSync(process.argv[2] || __dirname + '/116919.js','utf8');
const built = patch(source);
assert.throws(() => patch(built));
assert.throws(() => patch(source.replace('sectionItems:h})})(b,m,_.prepare()', 'moved')));
assert.ok(built.includes('sectionItems:[...h,...desktopBridgeMenu(e,t)]'));
new vm.Script(built.replaceAll('export const __','const __'));
const hook = built.slice(built.indexOf('function desktopBridgeMenu('), built.indexOf('let h0=ta.Y({archive:{id:"sidebarElectron.archiveProjectThreads"'));
const root = '/test/项目';
const directory = root + '/.codex';
const path = directory + '/desktop-bridge.toml';
const project = {projectKind:'local', path:root, label:'小项目', rootPaths:[root]};
const initial = '[project]\nenabled = true\nhosts = ["local", "build-host"]\ndefault_host = "local"\n';

function arrange(text, opt={}) {
  let dir = text != null || !!opt.directory;
  const host = opt.host ?? 'build-host';
  const policy = {host,handoff:opt.legacy?[root]:[],projects:opt.active?[{root,defaultHost:opt.active}]:[]};
  const seen = {success:[], danger:[], writes:[], calls:[],events:[]};
  const scope = {get:key => key==='policy' ? policy : {success: s => seen.success.push(s), danger: s => seen.danger.push(s)}};
  const global = {desktopBridgeProjects:async()=>opt.changed ? {host:'changed'} : policy};
  const window = {dispatchEvent:event=>{assert.equal(event.type,'desktop-bridge-changed');seen.events.push(event.type);}};
  const rpc = {async sendRequest(method, args) {
    seen.calls.push([method,args.path]);
    if (method === 'fs/createDirectory' && args.path === directory && !args.recursive) {dir = true;return {};}
    if (method === 'fs/readDirectory') return {entries:opt.dangling ? [{fileName:'desktop-bridge.toml'}]:[]};
    if (method !== 'fs/getMetadata') throw Error('Unexpected method');
    if (opt.statError) throw opt.statError;
    if (args.path === directory && dir) return {isDirectory:true,isSymlink:opt.linkDir};
    if (args.path === path && text != null) return {isFile:true,isSymlink:opt.linkFile};
    throw opt.missing || Object.assign(Error('missing'),{code:'ENOENT'});
  }};
  const workspaceFiles = {
    async read(req) {
      assert.equal(req.hostId,'local');assert.equal(req.path,path);
      if (opt.readError) throw opt.readError;
      return {blob:Buffer.from(text).toString('base64'),etag:'version'};
    },
    async write(req) {
      assert.equal(req.hostId,'local');assert.equal(req.path,path);
      assert.equal(req.ifMatch,text==null ? 'missing' : 'version');
      if (opt.conflict) return {outcome:'conflict'};
      text=Buffer.from(req.bytes).toString('utf8');
      seen.writes.push(text);
      const {project:p}=JSON.parse(require('node:child_process').execFileSync('python3',['-c',
        'import json, sys, tomllib; print(json.dumps(tomllib.loads(sys.argv[1])))',text],{timeout:5000}));
      assert.deepEqual(new Set(p.hosts),new Set(['local',host]));
      policy.projects=p.enabled===false||opt.untrusted?[]:[{root,defaultHost:p.default_host??'local'}];
      policy.handoff=[];
      return {outcome:'saved'};
    }
  };
  const menu = new Function('n','tI','rg','tU','globalThis','window',hook+';return desktopBridgeMenu')(
    k=>k==='MnrL'?{bridgeProjects:'policy'}:{V:(s,h)=>{assert.equal(k,'tR6j');assert.equal(s,scope);assert.equal(h,'local');return rpc;}},
    {appServices:{workspaceFiles}}, {}, {}, global,window);
  return {...seen, items:(overrides={}) => menu(scope,{...project,...overrides})};
}

(async function() {
  const setup=arrange(null);
  for (const o of [{projectKind:'remote'},{rootPaths:['/a','/b']},{rootPaths:['/b']},{isCodexWorktree:true},{path:null},{path:'/'},{path:'/root/../bad'}]) assert.equal(setup.items(o).length,0);
  assert.equal(setup.items({rootPaths:[root, '/test/extra']}).length, 1);
  assert.equal(setup.calls.length,0);
  const toggle=app=>app.items()[0].onSelect();
  const change=app=>app.items()[1].onSelect();
  const labels=app=>app.items().map(i=>i.message.defaultMessage);
  assert.deepEqual(labels(setup),['开启多环境']);
  await toggle(setup);
  assert.deepEqual(labels(setup),['关闭多环境','新聊天默认切换到 build-host']);
  await change(setup);
  assert.deepEqual(labels(setup),['关闭多环境','新聊天默认切换到 本机']);
  await toggle(setup);
  assert.deepEqual(labels(setup),['开启多环境']);
  await toggle(setup);
  await change(setup);
  const remote=initial.replace('default_host = "local"','default_host = "build-host"');
  assert.deepEqual(setup.writes,[initial,remote,remote.replace('true','false'),remote,initial]);
  assert.equal(setup.success.length,5);
  assert.equal(setup.events.length,5);
  assert.equal(setup.danger.length,0);

  const extra = "\r\n[environment.local]\r\nroots = [\r\n  '~/work/a#b',  # 不动\r\n]\r\n[environment.build-host]\r\nroots = ['~/server']";
  const header = "# enabled=true\r\n[project] # 项目\r\nhosts = ['build-host', 'local',]  # 说明\r\n";
  const existing = header + "  default_host = 'local' # 本机\r\n" + extra;
  const preserve=arrange(existing,{active:'local'});
  await change(preserve);
  await change(preserve);
  await toggle(preserve);
  assert.deepEqual(preserve.writes,[existing.replace(" = 'local'"," = 'build-host'"),existing,
    existing.replace('# 项目','# 项目\r\nenabled = false')]);
  const implicit=arrange(header + extra,{active:'local'});
  await change(implicit);
  assert.deepEqual(implicit.writes,[(header+extra).replace('# 项目','# 项目\r\ndefault_host = "build-host"')]);

  const legacy = '# v1\r\n[environment]\r\nhosts = ["local", "build-host"] # hosts\r\n[handoff] # 开关\r\nstrategy="same-path" # 旧\r\n  enabled = true  # 注释\r\n' + extra;
  const upgrade=arrange(legacy,{legacy:true});
  assert.deepEqual(labels(upgrade),['升级为多环境']);
  await toggle(upgrade);
  assert.deepEqual(upgrade.writes,['# v1\r\n# hosts\r\n[project] # 开关\r\nhosts = ["local", "build-host"]\r\ndefault_host = "local"\r\n# 旧\r\n  enabled = true  # 注释\r\n'+extra]);
  assert.equal(upgrade.items().length,2);
  const absent=arrange(null,{missing:new Error('No such file or directory (os error 2)')});
  await toggle(absent);
  assert.deepEqual(absent.writes,[initial]);
  for (const host of ['-oProxyCommand','local','name"','']) assert.equal(arrange(null,{host}).items().length,0);
  const untrusted=arrange(null,{untrusted:true});
  await toggle(untrusted);
  assert.deepEqual(untrusted.writes,[initial]);
  assert.equal(untrusted.success.length,0);
  assert.match(untrusted.danger[0],/已保存但未生效/);
  const denied=Object.assign(new Error('access denied'),{code:'EACCES'});
  const cases=[
    ...['','[environment]\nenabled=false',initial+'enabled=false',initial.replace('true','123'),
      legacy.replace('same-path','unknown'),legacy.replace('build-host','different'),legacy.replace('[handoff]','[unknown]'),
      initial.replace('true','true\nenabled=false'),initial.replace('hosts =','hosts =='),initial+'[handoff]',
      initial.replace('build-host','other'),initial+'[project]',initial.replace('"local"','"build-host"'),
      initial.replace('default_host = "local"','default_host = "other"'),Buffer.from([0xff])].map(t=>[t,{}]),
    [initial,{statError:denied}], [initial,{readError:denied}], [initial,{conflict:true}],
    [initial,{linkDir:true}], [initial,{linkFile:true}], [null,{directory:true,dangling:true}],
    [initial,{readError:Object.assign(new Error('vanished'),{code:'ENOENT'})}],
    [initial,{statError:new Error('connection lost')}],[initial,{changed:true}],
    [initial,{active:null}], [null,{active:'local'}],
  ];
  for (const [doc,opts] of cases) {
    const x=arrange(doc,{active:'local',...opts});await toggle(x);
    assert.equal(x.writes.length,0);assert.equal(x.success.length,0);assert.equal(x.danger.length,1);assert.equal(x.events.length,0);
  }
  console.log('PASS: packaged project menu, enable, disable, default Core, upgrade, preserved roots and comments, rejected',cases.length,'unsafe cases');
})().catch(e=>{console.error(e);process.exitCode=1});
