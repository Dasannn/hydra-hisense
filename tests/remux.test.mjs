import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createRemux} from '../server/remux.mjs';

test('Remux conserva duración y audios, busca en origen y detiene FFmpeg al desconectar',async t=>{
  const calls=[],children=[],origin='http://127.0.0.1:9876',url=origin+'/media/abcdef/stream.ts';
  const remux=createRemux(origin,'internal-secret',{spawnImpl(command,args){
    calls.push({command,args});const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
    child.kill=()=>{child.killed=true;child.stdout.end();child.emit('close',null);};children.push(child);
    if(command==='ffprobe')setImmediate(()=>{child.stdout.end(JSON.stringify({format:{duration:'3489.5'},streams:[{codec_type:'video',codec_name:'hevc'},{codec_type:'audio',codec_name:'aac',tags:{language:'spa'}},{codec_type:'audio',codec_name:'aac',tags:{language:'eng'}}]}));child.emit('close',0);});
    else setImmediate(()=>child.stdout.write('fragmented-mp4-test'));
    return child;
  }});
  t.after(()=>remux.close());
  await assert.rejects(remux.inspect('http://example.com/private','bad'),{code:'INVALID_MEDIA_TARGET'});
  const info=await remux.inspect(url,'asset');assert.equal(info.duration,3489.5);assert.deepEqual(info.audio.map(a=>a.label),['Español','Inglés']);
  assert.strictEqual(await remux.inspect(url,'asset'),info);assert.equal(calls.length,1);
  assert.throws(()=>remux.register({url,info,offset:4000}),{code:'INVALID_POSITION'});
  assert.throws(()=>remux.register({url,info,audio:2}),{code:'INVALID_AUDIO'});
  const path=remux.register({url,info,offset:600,audio:1});assert.match(path,/^\/relay\/[a-f0-9]{36}$/);
  const server=http.createServer((req,res)=>remux.serve(req,res,req.url.slice(7)));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  const response=await fetch('http://127.0.0.1:'+server.address().port+path);
  assert.equal(response.status,200);assert.equal(response.headers.get('accept-ranges'),'none');
  const reader=response.body.getReader();assert((await reader.read()).value.length>0);await reader.cancel();
  for(let i=0;i<20&&!children.at(-1).killed;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(children.at(-1).killed,true);
  const args=calls.at(-1).args;assert(args.indexOf('-ss')<args.indexOf('-i'));assert.equal(args[args.indexOf('-ss')+1],'600');assert(args.includes('0:a:1?'));assert(args.includes('copy'));assert(!args.includes('-tls_verify'));
  assert.equal((await fetch('http://127.0.0.1:'+server.address().port+'/relay/missing')).status,404);
});

test('FFmpeg sin salida devuelve 502, no un vídeo vacío con estado 200',async t=>{
  const remux=createRemux('http://127.0.0.1:9876','key',{spawnImpl(){
    const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    setImmediate(()=>{child.stdout.end();setImmediate(()=>child.emit('close',1));});return child;
  }});
  const path=remux.register({url:'http://127.0.0.1:9876/media/abcdef/stream.ts',info:{duration:100,audio:[]}});
  const server=http.createServer((req,res)=>remux.serve(req,res,req.url.slice(7)));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{remux.close();server.closeAllConnections();server.close();});
  const response=await fetch('http://127.0.0.1:'+server.address().port+path);assert.equal(response.status,502);
});
