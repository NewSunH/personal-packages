'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {switchCore}=require('./threads.cjs');
const [cwd,threadId,...homes]=process.argv.slice(2);
const lines = require('node:readline').createInterface({input:process.stdin})[Symbol.asyncIterator]();
function rpc(host) {
  return async (method,params)=>{
    process.stdout.write(JSON.stringify([host,method,params])+'\n');
    const data = JSON.parse((await lines.next()).value);
    if(data.error) throw Error(data.error);
    return data.result;
  };
}
function host(home,id) {
  return {id,isLocal:id==='local',hostConfig:{kind:id==='local'?'local':'ssh'},
    platformPath:()=>path,codexHome:()=>home,
    createDirectory:fs.promises.mkdir,remove:fs.promises.rm,
    spawn({args}) {
      const p=spawnSync(args[0],args.slice(1),{cwd,encoding:'utf8'});
      assert.ifError(p.error);
      return {code:p.status,stderr:p.stderr,stdout:p.stdout};
    }};
}
const compiled = require('./worker_patch.cjs').transferRollout.toString()
  .replace("'@rollout@'",()=>JSON.stringify(fs.readFileSync(path.join(__dirname,'rollout.py'),'utf8')));
const transfer=Function('cZ','c0','l$','rV','desktopBridgeEnabled','return ('+compiled+')')(
  (host,uuid)=>path.join(host.codexHome(),'handoffs',uuid),
  (src,_,dest)=>fs.promises.copyFile(src,dest),x=>x,x=>x,()=>true);
const hosts=[host(homes[0],'local'),host(homes[1],'remote-ssh-discovered:test')];
const repo={root:cwd,commonDir:path.join(cwd,'.git')};
async function main() {
  for(let i=0;i<26;++i) {
    const from=i%2,to=1-from;
    const info=await switchCore({source:rpc(from),target:rpc(to),threadId,cwd,roots:[cwd],
      async transfer(sourceRolloutPath) {
        const r=await transfer({sourceCwd:cwd,destinationWorkspaceRoot:cwd,sourceRolloutPath,
          desktopBridgeThread:threadId},hosts[from],hosts[to],repo,repo,crypto.randomUUID());
        assert.equal(r.status,'success',r.message);
        return r;
      }});
    if(i<6) assert.equal(await rpc(to)('test/turn',{number:i+1}),i+2);
    if(i>6) assert.equal(info.bytes,0);
  }
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
