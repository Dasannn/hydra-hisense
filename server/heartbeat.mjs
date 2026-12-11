// Adapted from the owner's previous VIDAA heartbeat; validate before replacing the session.
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createTransport} from './transport.mjs';

export async function maintainSession(path,{fetchImpl=fetch,activationPath}={}) {
  const raw=await readFile(path,'utf8'),config=JSON.parse(raw);
  const report={at:new Date().toISOString(),sessionSaved:false};
  let data;
  try {data=await createTransport(config,fetchImpl)('v5/heartbeat',{});}
  catch(error) {
    if(!activationPath||!['aaa100027','aaa100028'].includes(error.code))throw error;
    const input=JSON.parse(await readFile(activationPath,'utf8'));
    input.apkVersion=config.common.apkVersion;input.sysVersion=config.headers.spkgVer;
    data=await createTransport(config,fetchImpl)('v8/active',input);
    if(!['string','number'].includes(typeof data.userId)||!String(data.userId))throw Error('INVALID_ACTIVATION');
    config.common.userId=String(data.userId);
    if(data.portalCode)config.common.portalCode=String(data.portalCode);
    report.reactivated=true;
  }
  report.availableTime=data.availableTime;
  if(typeof data.userToken!=='string'||!data.userToken)throw Object.assign(Error('INVALID_HEARTBEAT'),{code:'INVALID_HEARTBEAT'});
  report.tokenChanged=data.userToken!==config.common.userToken;
  config.common.userToken=data.userToken;
  const result=await createTransport(config,fetchImpl)('v3/searchByName',{columnId:'-1',value:'Belfast',type:'1',pageSize:20,pageNum:1,filter:''});
  report.items=(result.searchItemList||[]).reduce((n,g)=>n+(g.itemList||[]).length,0);
  if(!report.items)throw Object.assign(Error('EMPTY_VALIDATION'),{code:'EMPTY_VALIDATION'});
  const candidate=path+'.candidate-'+process.pid;
  try {
    await writeFile(candidate,JSON.stringify(config),{mode:0o600});
    if(await readFile(path,'utf8')!==raw) {report.concurrentChange=true;return report;}
    await rename(candidate,path);report.sessionSaved=true;
  } finally {await unlink(candidate).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  return report;
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const path=process.env.HYDRA_SESSION_FILE||fileURLToPath(new URL('../.private/session.json',import.meta.url));
  let report;
  try {report=await maintainSession(path);}
  catch(error) {report={at:new Date().toISOString(),sessionSaved:false,error:/^[a-zA-Z0-9_]+$/.test(String(error.code))?String(error.code):'HEARTBEAT_FAILED'};process.exitCode=1;}
  await writeFile(new URL('../.private/heartbeat-status.json',import.meta.url),JSON.stringify(report),{mode:0o600});
  console.log(JSON.stringify(report));
}
