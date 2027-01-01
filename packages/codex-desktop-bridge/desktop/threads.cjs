'use strict';

// Protocol policy. No bundle ids, React or Desktop internals in this file.
async function projectFor(rpc, roots) {
  const matches = [];
  let cursor;
  do {
    const page = await rpc('project/list', {limit:100,cursor});
    for (const p of page.data) if (p.roots[0]?.path === roots[0]) matches.push(p);
    cursor = page.nextCursor;
  } while (cursor);
  const exact = matches.filter(p=>p.roots.length===roots.length && roots.every((path,i)=>p.roots[i].path===path));
  if (exact.length===1) return exact[0].id;
  if (matches.length) throw Error('项目根目录与配置不一致，请先核对目标端项目。');
  return (await rpc('project/create', {name:roots[0].split('/').pop(),
    roots:roots.map(path=>({path})), idempotencyKey:crypto.randomUUID()})).project.id;
}

async function switchCore({source,target,threadId,cwd,roots,transfer,title,progress=()=>{}}) {
  const id = {threadId};
  const read = async rpc => (await rpc('thread/read',{threadId,includeTurns:false})).thread;
  const loaded = async rpc => {
    const result = [];
    let cursor;
    do {
      const page = await rpc('thread/loaded/list',{cursor});
      result.push(...page.data);
      cursor=page.nextCursor;
    } while (cursor);
    return result;
  };
  const checkUnloaded = async rpc => {
    if ((await loaded(rpc)).includes(threadId)) throw Error('聊天仍在运行，无法安全切换。');
  };
  progress('prepare-host-transfer','running');
  const src = await read(source);
  if (src.id!==threadId || src.cwd!==cwd || !src.path?.includes('/sessions/') || src.ephemeral ||
      src.parentThreadId || src.attachedToThreadId || !['idle','notLoaded'].includes(src.status?.type))
    throw Error('仅支持切换当前项目中已空闲的主聊天。');
  for (const op of ['queue','attachment',...(src.status.type==='idle'?['backgroundTerminals']:[])]) {
    const page = await source('thread/'+op+'/list',id);
    if (page.data.length || page.nextCursor) throw Error('请先处理队列、关联任务或后台终端。');
  }
  // Query only this family. Avoid reading unrelated chats on the same Core.
  let cursor;
  do {
    const children=await source('thread/list',{ancestorThreadId:threadId,cursor,modelProviders:[],
      sourceKinds:['subAgent','subAgentReview','subAgentCompact','subAgentThreadSpawn','subAgentOther']});
    if (children.data.some(t=>t.status?.type==='active')) throw Error('请等待子任务结束。');
    cursor=children.nextCursor;
  } while (cursor);
  const existing=await target('thread/list',{includedThreadIds:[threadId],archived:false,modelProviders:[]});
  if (existing.data.length) throw Error('目标主机已有未归档的同 ID 聊天，已停止切换。');
  await checkUnloaded(target);
  const projectId=await projectFor(target,roots);
  progress('prepare-host-transfer','done');
  progress('transfer-host-artifacts','running');
  let released=false, published=false, committed=false;
  try {
    await source('thread/archive',id);
    released=true;
    await checkUnloaded(source);
    const copy=await transfer(src.path);
    published=true;
    progress('transfer-host-artifacts','done');
    progress('switching-thread','running');
    if (copy.archived) await target('thread/unarchive',id);
    await checkUnloaded(target);
    const {thread}=await target('thread/resume',{...id,path:copy.session,cwd,
      runtimeWorkspaceRoots:roots,excludeTurns:true});
    if (thread.id!==threadId || thread.cwd!==cwd || thread.path!==copy.session)
      throw Error('目标端恢复了不匹配的聊天。');
    await target('thread/metadata/update',{...id,projectId});
    const name=src.name||title;
    if (name && name!==thread.name) await target('thread/name/set',{...id,name});
    const verified=await read(target);
    if (verified.projectId!==projectId || verified.id!==threadId) throw Error('目标项目校验失败。');
    committed=true;
    progress('switching-thread','done');
    return copy;
  } catch(error) {
    if (released && !committed) {
      try {
        if (published) {
          const current=await read(target);
          if (!current.path?.includes('/archived_sessions/')) {
            if (current.status?.type==='active') throw Error('target started');
            await target('thread/archive',id);
          }
          await checkUnloaded(target);
        }
        await source('thread/unarchive',id);
      } catch {
        throw Error('无法确认对端状态，已停止切换。请检查两端的归档聊天。'+error.message);
      }
    }
    throw error;
  }
}

module.exports={projectFor,switchCore};
