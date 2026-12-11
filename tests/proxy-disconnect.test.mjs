import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import https from 'node:https';
const require=createRequire(import.meta.url);
test('Cerrar un rango para buscar otra posición no reintenta la conexión cancelada',async t=>{
  const proxy=require('../server/upstream/proxy.js'),dns=require('../server/upstream/dnsx.js');let calls=0;
  t.mock.method(dns,'cached',()=>({ips:['66.225.1.2']}));t.mock.method(dns,'resolve',(_,cb)=>cb(null,{ips:['66.225.1.2']}));t.mock.method(dns,'clearCache',()=>{});
  t.mock.method(https,'request',(options,cb)=>{
    calls++;assert.equal(options.rejectUnauthorized,true);const q=new EventEmitter();q.setTimeout=()=>{};
    q.abort=()=>setImmediate(()=>q.emit('error',Object.assign(Error('cancelled'),{code:'ECONNRESET'})));
    q.end=()=>{};return q;
  });
  await new Promise(r=>proxy.start(r));t.after(()=>new Promise(r=>proxy.close(r)));
  const token=proxy.add('https://fixture-cache.example/source.ts',{},100);
  const controller=new AbortController();
  const pending=fetch(proxy.baseUrl()+'/media/'+token+'/stream.ts',{headers:{'X-Hydra-Proxy-Key':proxy.key(),Range:'bytes=0-'},signal:controller.signal});
  while(!calls)await new Promise(r=>setTimeout(r,2));controller.abort();await assert.rejects(pending);
  await new Promise(r=>setTimeout(r,80));assert.equal(calls,1);
});
