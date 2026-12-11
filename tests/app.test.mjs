import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {createMediaGateway} from '../server/media.mjs';
import {encode,decode,createTransport} from '../server/transport.mjs';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const require = createRequire(import.meta.url);

test('La resolución VOD consulta las CDN, usa el respaldo y termina sin quedarse esperando',async () => {
  const createCatalog=require('../server/upstream/catalog.cjs'), calls=[];
  const config={common:{userId:'owner',userToken:'private',apkVersion:'49920',appId:'app'}};
  const p=createCatalog(config,async method=>{
    calls.push(method);
    if(method==='v10/startPlayVOD')return {episodeList:[{duration:12,totalMovieList:[{movieList:[{contentId:'asset-1',videoFormat:'mp4',encodeFormat:'H264',quality:'1080p',licenseList:[{license:'fixture-license'}]}]}]}]};
    if(method==='v15/getSlbInfo')throw Object.assign(Error('unavailable'),{code:'HTTP_503'});
    assert.equal(method,'v14/getSlbInfo');
    return {cdn_list:[{tag:'vod',main_addr:'cdn.example',spared_addr:'backup.example',url_list:[{tag:'free',sign_type:'cfl',url:'https://auth.example?sign_type=cfl&tag=free'}]}]};
  });
  let timer;
  try {
    const result=await Promise.race([
      new Promise((resolve,reject)=>p.resolve('episode-1','series-1',{hevc:false},(e,d)=>e?reject(e):resolve(d))),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('RESOLVE_HUNG')),1000);})
    ]);
    assert.equal(result.url,'https://cdn.example/vod/asset-1_media.mp4');
    assert.equal(result.codec,'H264');assert.equal(result.backupUrls.length,1);
    assert.deepEqual(calls,['v10/startPlayVOD','v15/getSlbInfo','v14/getSlbInfo']);
  } finally {clearTimeout(timer);}
});

test('El adaptador heredado conserva títulos y episodios y no esconde un rechazo de sesión',async () => {
  const createCatalog = require('../server/upstream/catalog.cjs');
  const asset = {contentId:'series-1',name:'Serie de prueba',programType:'teleplay',simpleProgramList:[{contentId:'episode-1',seriesNumber:1,name:'Primero'}],sameSeasonSeriesList:[{contentId:'series-1',seasonNumber:1}]};
  const config = {common:{userId:'owner',userToken:'private',apkVersion:'49920',appId:'app'}};
  const p = createCatalog(config,async method => {
    if (method === 'v3/searchByName') return {searchItemList:[{itemList:[asset]}],totalSize:1};
    return {assetData:asset};
  });
  const found = await new Promise((resolve,reject) => p.search('Serie',1,(err,data) => err ? reject(err) : resolve(data)));
  assert.equal(found.items[0].title,'Serie de prueba');
  const detail = await new Promise((resolve,reject) => p.detail('series-1',(err,data) => err ? reject(err) : resolve(data)));
  assert.equal(detail.episodes[0].id,'episode-1'); assert.equal(detail.seasons[0].number,1);
  const rejected = createCatalog(config,async () => {throw Object.assign(Error('refused'),{portalCode:'portal200001'});});
  await assert.rejects(new Promise((resolve,reject) => rejected.detail('series-1',(err,data) => err ? reject(err) : resolve(data))),{portalCode:'portal200001'});
});

test('El indexador pausa la lectura adelantada y puede continuar al pedir más',async () => {
  const bytes = Buffer.concat(await Promise.all([0,1,2].map(i => readFile(new URL(`./fixtures/segment-0${i}.ts`,import.meta.url)))));
  const {create} = require('../server/upstream/ts-indexer.js');
  const index = create(bytes.length,(start,end,cb) => setImmediate(() => cb(null,bytes.subarray(start,end+1))));
  index.limit = 1; index.start();
  for (let i = 0; i < 100 && index.running; i++) await new Promise(resolve => setTimeout(resolve,10));
  assert.equal(index.running,false); assert.equal(index.complete,false); assert(index.offset < bytes.length); assert(index.segments.length > 0);
  index.start();
  for (let i = 0; i < 100 && !index.complete; i++) await new Promise(resolve => setTimeout(resolve,10));
  assert.equal(index.complete,true);
});

test('El transporte conserva la identidad propia y propaga rechazos sin sustituir cuentas',async () => {
  const key = Buffer.alloc(24,7);
  const config = {origin:'https://provider.example',transportKeyBase64:key.toString('base64'),common:{userId:'owner',userToken:'private-token',sn:'own-device',portalCode:'portal',appId:'app',apkVersion:'49920'},headers:{apk:'app',apkVer:'49920',spkgVer:'test'}};
  assert.deepEqual(decode(encode({value:'á'},key),key),{value:'á'});
  let calls = 0;
  const request = createTransport(config,async (url,opts) => {
    calls++; assert.equal(new URL(url).host,'provider.example'); assert.equal(opts.redirect,'error');
    const body = decode(opts.body,key); assert.equal(body.userId,'owner'); assert.equal(body.sn,'own-device');
    return Response.json({returnCode:'portal200001'});
  });
  await assert.rejects(request('v3/searchByName',{userId:'other',sn:'other'}),{code:'portal200001'});
  assert.equal(calls,1);
  assert.throws(() => createTransport({...config,origin:'http://provider.example'}));
});

test('Las URLs del reproductor no pueden elegir un destino externo',() => {
  const g = createMediaGateway('http://127.0.0.1:9000');
  assert.throws(() => g.register('http://example.com/media/a'));
  assert.throws(() => g.register('http://127.0.0.1:9000/img/arbitrary'));
  const result = g.rewrite('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\nsegment.ts\n','http://127.0.0.1:9000/media/a/index.m3u8');
  assert(!result.includes('127.0.0.1')); assert(!result.includes('segment.ts')); assert.match(result,/URI="\/media\/[a-f0-9]+"/);
  assert.throws(() => g.rewrite('#EXTM3U\nhttps://example.com/file.ts','http://127.0.0.1:9000/media/a/index.m3u8'));
});

test('API: acceso privado, HLS y remux con duración, calidad, audio y posición', {timeout:30000},async t => {
  const f = await fixture(); t.after(() => f.close());
  const request = (route,data) => fetch(f.origin + route,{method:data ? 'POST' : 'GET',headers:data ? {'Content-Type':'application/json'} : {},body:data ? JSON.stringify(data) : undefined});
  const status = await request('/api/status'); assert.equal(status.status,200); assert.equal(status.headers.get('set-cookie'),null);
  assert((await status.json()).freeBytes > 0);
  for (const route of ['/api/login','/api/access','/api/renew']) assert.equal((await request(route,{})).status,404);
  const font=await request('/vendor/source-sans-3-400.ttf');assert.equal(font.status,200);assert.equal(font.headers.get('content-type'),'font/ttf');
  for (const route of ['/.private/session.json','/server/main.mjs','/webos/fidelity/data/portal.js','/%2e%2e/.private/access-code']) assert.equal((await request(route)).status,404);
  assert.equal((await fetch(f.origin + '/api/home',{method:'POST',headers:{Origin:'https://evil.example','Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await request('/api/resolve',{id:'http://internal/'})).status,400);
  const catalog = await (await request('/api/home',{root:'movies',page:1})).json(); assert.equal(catalog.items.length,4);
  assert.equal(catalog.items[0].row,'Vídeos de prueba');
  const detail = await (await request('/api/detail',{id:'series'})).json(); assert.deepEqual(detail.episodes.map(e=>e.number),[1,2]);
  assert.deepEqual(detail.seasons.map(s=>s.number),[1,2]);
  const movie = await (await request('/api/resolve',{id:'mp4'})).json(); assert(!JSON.stringify(movie).includes('fixture-only')); assert(!JSON.stringify(movie).includes('127.0.0.1'));
  const partial = await fetch(f.origin + movie.url,{headers:{Range:'bytes=0-99'}});
  assert.equal(partial.status,206); assert.equal((await partial.arrayBuffer()).byteLength,100);
  const captions = await (await request(movie.subtitles[0].url)).text(); assert.match(captions,/^WEBVTT/); assert.match(captions,/00:00:00\.000/);
  for (const id of ['hls']) {
    const stream = await (await request('/api/resolve',{id})).json(); assert.equal(stream.hls,true);
    const response = await request(stream.url); assert.equal(response.status,200,id);
    const manifest = await response.text(); assert.match(manifest,/#EXTM3U/,id);
    assert.match(manifest,/\/media\/[a-f0-9]+/,id); assert(!manifest.includes('127.0.0.1'));
    const segmentUrl = manifest.split('\n').find(line => line.startsWith('/media/'));
    const segment = await request(segmentUrl); assert.equal(segment.status,200); assert((await segment.arrayBuffer()).byteLength > 188);
  }
  const ts=await (await request('/api/resolve',{id:'ts',offset:60,audio:1,trackIndex:1})).json();
  assert.equal(ts.hls,false);assert.equal(ts.remux,true);assert.equal(ts.duration,120);assert.equal(ts.offset,60);
  assert.deepEqual(ts.audios.map(a=>a.label),['Español','Inglés']);assert.deepEqual(ts.qualities.map(q=>q.label),['720p','1080p']);
  assert.equal([...f.grants.values()].at(-1).audio,1);assert.equal(f.requests.at(-1).trackIndex,1);
  assert.equal((await request(ts.url)).status,200);assert(!JSON.stringify(ts).includes('127.0.0.1'));
  for(const bad of [{offset:-1},{audio:-1},{trackIndex:1.5},{offset:172801}])assert.equal((await request('/api/resolve',{id:'ts',...bad})).status,400);
});
