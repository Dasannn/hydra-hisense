import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
const require=createRequire(import.meta.url);

test('TS usa el nombre TLS de CacheFly sin desactivar certificados ni aplicarlo a otro CDN',async t=>{
  const proxy=require('../server/upstream/proxy.js'),dns=require('../server/upstream/dnsx.js');
  const bytes=Buffer.concat(await Promise.all([0,1,2].map(i=>readFile(new URL(`./fixtures/segment-0${i}.ts`,import.meta.url))))),requests=[];
  t.mock.method(dns,'cached',()=>null);
  t.mock.method(dns,'resolve',(host,cb)=>cb(null,{ips:[host.endsWith('-cache.example')?'66.225.1.2':'203.0.113.7']}));
  t.mock.method(https,'request',(options,cb)=>{
    requests.push(options);assert.equal(options.rejectUnauthorized,true);
    const q=new EventEmitter();q.setTimeout=()=>q;q.abort=()=>{};
    q.end=()=>setImmediate(()=>{
      if(options.servername!=='cachefly.net')return q.emit('error',Object.assign(Error('TLS handshake reset'),{code:'ECONNRESET'}));
      if(options.headers.Host==='denied-cache.example') {
        const r=Readable.from(['denied']);r.statusCode=403;r.headers={'content-length':'6'};return cb(r);
      }
      const range=/bytes=(\d+)-(\d+)/.exec(options.headers.Range),start=Number(range[1]),end=Math.min(bytes.length-1,Number(range[2]));
      const r=Readable.from([bytes.subarray(start,end+1)]);r.statusCode=206;r.headers={'content-range':`bytes ${start}-${end}/${bytes.length}`,'content-length':String(end-start+1)};cb(r);
    });return q;
  });
  await new Promise((ok,no)=>proxy.start(e=>e?no(e):ok()));t.after(()=>new Promise(r=>proxy.close(r)));
  const request=token=>fetch(proxy.baseUrl()+'/media/'+token+'/stream.m3u8',{headers:{'X-Hydra-Proxy-Key':proxy.key()},signal:AbortSignal.timeout(3000)});
  const token=proxy.add('https://fixture-cache.example/video.ts',{},12);
  const response=await request(token);assert.equal(response.status,200);assert.match(await response.text(),/#EXTM3U/);
  assert(requests.every(r=>r.servername==='cachefly.net'));
  const other=proxy.add('https://unrelated.example/video.ts',{},12);
  assert.equal((await request(other)).status,502);
  const otherRequests=requests.filter(r=>r.headers.Host==='unrelated.example');assert.equal(otherRequests.length,1);assert.equal(otherRequests[0].servername,'unrelated.example');
  const denied=proxy.add('https://denied-cache.example/video.ts',{},12);
  assert.equal((await request(denied)).status,502);
  assert.equal(requests.filter(r=>r.headers.Host==='denied-cache.example').length,1);
});
