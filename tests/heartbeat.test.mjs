import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {maintainSession} from '../server/heartbeat.mjs';
import {decode,createTransport} from '../server/transport.mjs';

test('Heartbeat valida el token antes de guardar y conserva cambios concurrentes y sesiones rechazadas',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hydra-heartbeat-')),path=join(dir,'session.json');t.after(()=>rm(dir,{recursive:true,force:true}));
  const key=Buffer.alloc(24,7),original={origin:'https://provider.example',transportKeyBase64:key.toString('base64'),common:{userId:'owner',userToken:'old',sn:'own-device',portalCode:'portal',appId:'app',apkVersion:'49920'},headers:{apk:'app',apkVer:'49920'}};
  for(const scenario of ['success','rejected','empty','concurrent']) {
    await writeFile(path,JSON.stringify(original));let calls=0;
    const fetchImpl=async(url,opts)=>{
      calls++;const payload=decode(opts.body,key);assert.equal(payload.sn,'own-device');assert.equal(payload.userId,'owner');
      if(url.endsWith('/v5/heartbeat'))return Response.json({returnCode:'0',data:{userToken:'new',availableTime:28800}});
      assert.equal(payload.userToken,'new');
      if(scenario==='rejected')return Response.json({returnCode:'aaa100028'});
      if(scenario==='concurrent')await writeFile(path,JSON.stringify({...original,common:{...original.common,userToken:'concurrent'}}));
      return Response.json({returnCode:'0',data:{searchItemList:[{itemList:scenario==='empty'?[]:[{contentId:'test'}]}]}});
    };
    if(['rejected','empty'].includes(scenario))await assert.rejects(maintainSession(path,{fetchImpl}));
    else {const report=await maintainSession(path,{fetchImpl});assert.equal(report.sessionSaved,scenario==='success');}
    const saved=JSON.parse(await readFile(path,'utf8'));assert.equal(saved.common.userToken,scenario==='success'?'new':scenario==='concurrent'?'concurrent':'old');
    assert.equal(calls,2);assert.deepEqual(await readdir(dir),['session.json']);
  }
});

test('Owner renewal only reactivates the same expired installation, validates and preserves failures',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hydra-renew-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'session.json'),activationPath=join(dir,'own-activation.json'),key=Buffer.alloc(24,7);
  const original={origin:'https://provider.example',transportKeyBase64:key.toString('base64'),common:{userId:'owner',userToken:'old',sn:'own-device',portalCode:'portal',appId:'app',apkVersion:'49920'},headers:{apk:'app',apkVer:'49920',spkgVer:'system'}};
  for(const scenario of ['success','valid','foreign','blocked','network','rejected','invalid','empty','concurrent']) {
    await writeFile(path,JSON.stringify(original));
    await writeFile(activationPath,JSON.stringify({sn:scenario==='foreign'?'other-device':'own-device',apkVersion:'old'}));
    let activations=0;
    const fetchImpl=async(url,opts)=>{
      const payload=decode(opts.body,key);
      if(url.endsWith('/v5/heartbeat')) {
        if(scenario==='network')throw Error('network');
        return Response.json(scenario==='valid'?{returnCode:'0',data:{userToken:'new'}}:{returnCode:scenario==='blocked'?'portal200001':'aaa100028'});
      }
      if(url.endsWith('/v8/active')) {
        activations++;assert.equal(payload.sn,'own-device');assert.equal(payload.apkVersion,'49920');assert.equal(payload.sysVersion,'system');
        assert(!Object.hasOwn(payload,'userToken'));assert(!Object.hasOwn(payload,'userId'));
        return Response.json({returnCode:scenario==='rejected'?'aaa100028':'0',data:scenario==='invalid'?{}:{userId:'renewed-owner',userToken:'new'}});
      }
      assert.equal(payload.userToken,'new');assert.equal(payload.userId,scenario==='valid'?'owner':'renewed-owner');
      if(scenario==='concurrent')await writeFile(path,JSON.stringify({...original,common:{...original.common,userToken:'concurrent'}}));
      return Response.json({returnCode:'0',data:{searchItemList:[{itemList:scenario==='empty'?[]:[{}]}]}});
    };
    if(['success','valid','concurrent'].includes(scenario)) {
      const report=await maintainSession(path,{activationPath,fetchImpl});assert.equal(report.sessionSaved,scenario!=='concurrent');assert.equal(Boolean(report.reactivated),scenario!=='valid');
    } else await assert.rejects(maintainSession(path,{activationPath,fetchImpl}));
    assert.equal(activations,['valid','foreign','blocked','network'].includes(scenario)?0:1);
    const saved=JSON.parse(await readFile(path,'utf8'));assert.equal(saved.common.userToken,['success','valid'].includes(scenario)?'new':scenario==='concurrent'?'concurrent':'old');
    assert.deepEqual((await readdir(dir)).sort(),['own-activation.json','session.json']);
  }
  const request=createTransport(original,()=>assert.fail('must not send foreign identity or credentials'));
  for(const input of [{sn:'foreign'},{sn:'own-device',userToken:''},{sn:'own-device',userId:'owner'}])await assert.rejects(request('v8/active',input));
});
