import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import https from 'node:https';
const require=createRequire(import.meta.url);

for(const mode of ['reset','timeout'])test('CDN '+mode+': reintenta antes de renovar DNS, con límite absoluto',async t=>{
  delete require.cache[require.resolve('../server/upstream/proxy.js')];
  const proxy=require('../server/upstream/proxy.js'),dns=require('../server/upstream/dnsx.js');let calls=0,clears=0;
  t.mock.method(dns,'cached',()=>({ips:['66.225.1.2']}));t.mock.method(dns,'resolve',(_,cb)=>cb(null,{ips:['66.225.1.2']}));t.mock.method(dns,'clearCache',()=>{clears++;});
  t.mock.method(https,'request',(options,cb)=>{
    calls++;assert.equal(options.rejectUnauthorized,true);const q=new EventEmitter();q.setTimeout=()=>{};q.abort=()=>{};
    q.end=()=>setImmediate(()=>{if(calls===1){if(mode==='reset')q.emit('error',Object.assign(Error('reset'),{code:'ECONNRESET'}));return;}const r=Readable.from(['video']);r.statusCode=206;r.headers={'content-length':'5','content-type':'video/mp2t'};cb(r);});return q;
  });
  await new Promise(r=>proxy.start(r));t.after(()=>new Promise(r=>proxy.close(r)));
  const token=proxy.add('https://fixture-cache.example/source.ts',{},100);
  const response=await fetch(proxy.baseUrl()+'/media/'+token+'/stream.ts',{headers:{'X-Hydra-Proxy-Key':proxy.key(),Range:'bytes=0-'},signal:AbortSignal.timeout(3000)});
  assert.equal(response.status,206);assert.equal(await response.text(),'video');assert.equal(calls,2);assert.equal(clears,0);
});
