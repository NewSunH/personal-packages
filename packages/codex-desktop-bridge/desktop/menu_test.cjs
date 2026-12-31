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
const initial = '[handoff]\nenabled = true\nstrategy = "same-path"\n\n[environment]\nhosts = ["local", "clab"]\n';

function arrange(text, opt={}) {
  let dir = text != null || !!opt.directory;
  const seen = {success:[], danger:[], writes:[], calls:[]};
  const scope = {get:() => ({success: s => seen.success.push(s), danger: s => seen.danger.push(s)})};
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
      text=Buffer.from(req.bytes).toString('utf8');seen.writes.push(text);return {outcome:'saved'};
    }
  };
  const menu = new Function('n','tI','rg','tU',hook+';return desktopBridgeMenu')(
    k=>({V:(s,h)=>{assert.equal(k,'tR6j');assert.equal(s,scope);assert.equal(h,'local');return rpc;}}),
    {appServices:{workspaceFiles}}, {}, {});
  return {...seen, items:(overrides={}) => menu(scope,{...project,...overrides})};
}

(async function() {
  const setup=arrange(null);
  for (const o of [{projectKind:'remote'},{rootPaths:['/a','/b']},{rootPaths:['/b']},{isCodexWorktree:true},{path:null},{path:'/'},{path:'/root/../bad'}]) assert.equal(setup.items(o).length,0);
  assert.equal(setup.calls.length,0);
  for(let i=0;i<3;i++) await setup.items()[0].onSelect();
  assert.deepEqual(setup.writes,[initial,initial.replace('true','false'),initial]);
  assert.deepEqual(setup.success,['已开启同路径接力 · 小项目','已关闭同路径接力 · 小项目','已开启同路径接力 · 小项目']);
  assert.equal(setup.danger.length,0);
  const existing='# 注释 enabled=true\r\n[environment]\r\nhosts = ["local", "other-host", "clab"] # x\r\n[handoff]\r\nstrategy="same-path"\r\n  enabled = false  # 注释';
  const preserve=arrange(existing);
  await preserve.items()[0].onSelect();
  assert.deepEqual(preserve.writes,[existing.replace('false','true')]);
  const absent=arrange(null,{missing:new Error('No such file or directory (os error 2)')});
  await absent.items()[0].onSelect();
  assert.deepEqual(absent.writes,[initial]);
  const denied=Object.assign(new Error('access denied'),{code:'EACCES'});
  const cases=[
    ...['','[environment]\nenabled=false',initial+'enabled=false',initial.replace('true','123'),initial.replace('same-path','unknown'),initial.replace('[handoff]','[unknown]'),initial.replace('true','true\nenabled=false'),initial.replace('hosts =','hosts =='),initial+'[handoff]',Buffer.from([0xff])].map(t=>[t,{}]),
    [initial,{statError:denied}], [initial,{readError:denied}], [initial,{conflict:true}],
    [initial,{linkDir:true}], [initial,{linkFile:true}], [null,{directory:true,dangling:true}],
    [initial,{readError:Object.assign(new Error('vanished'),{code:'ENOENT'})}],
    [initial,{statError:new Error('connection lost')}],
  ];
  for (const [doc,opts] of cases) {
    const x=arrange(doc,opts);await x.items()[0].onSelect();
    assert.equal(x.writes.length,0);assert.equal(x.success.length,0);assert.equal(x.danger.length,1);
  }
  console.log('PASS: actual renderer patched and parsed; local single-root menu; create, toggle, preserve, reject',cases.length,'unsafe cases');
})().catch(e=>{console.error(e);process.exitCode=1});
