import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createApp} from '../server/app.mjs';

export async function fixture({port = 0, host = '127.0.0.1'} = {}) {
  const mp4 = await readFile(new URL('./fixtures/test.mp4',import.meta.url));
  const ts = Buffer.concat(await Promise.all([0,1,2].map(i => readFile(new URL(`./fixtures/segment-0${i}.ts`,import.meta.url)))));
  const source = http.createServer(async (req,res) => {
    try {
      if (req.url === '/captions.srt') { res.writeHead(200,{'Content-Type':'text/plain'}); return res.end('1\n00:00:00,000 --> 00:00:10,000\nSubtítulos de prueba\n'); }
      const name = req.url.slice(1);
      if (!['test.mp4','test.ts','test.m3u8','segment-00.ts','segment-01.ts','segment-02.ts'].includes(name)) {res.writeHead(404);return res.end();}
      const bytes = name === 'test.mp4' ? mp4 : name === 'test.ts' ? ts : await readFile(new URL('./fixtures/' + name,import.meta.url));
      const type = name.endsWith('m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('mp4') ? 'video/mp4' : 'video/mp2t';
      let start = 0, end = bytes.length - 1;
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (range) {start = Number(range[1]); end = range[2] ? Math.min(end,Number(range[2])) : end;}
      res.writeHead(range ? 206 : 200,{'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':end-start+1,...(range ? {'Content-Range':`bytes ${start}-${end}/${bytes.length}`} : {})});
      res.end(req.method === 'HEAD' ? undefined : bytes.subarray(start,end+1));
    } catch {res.writeHead(500);res.end();}
  });
  await new Promise(resolve => source.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:' + source.address().port;
  const items = ['mp4','hls','ts','series'].map((id,i) => ({id,title:['Prueba de vídeo MP4','Prueba de streaming HLS','Prueba de conversión TS','Prueba de serie'][i],kind:id === 'series' ? 'serie' : 'prueba',type:id === 'series' ? 'teleplay' : 'movie',year:'12 segundos',synopsis:'Vídeo y tono sintéticos. Esta es una prueba técnica, no el catálogo de Hydra.'}));
  for (const entry of items) entry.row = entry.id === 'series' ? 'Series de prueba' : 'Vídeos de prueba';
  const requests=[];
  const provider = {
    home(root,page,cb) { cb(null,{items}); },
    search(query,page,cb) { cb(null,{items:items.filter(i => i.title.toLowerCase().includes(query.toLowerCase())),total:4}); },
    detail(id,cb) { const selected = items.find(i => i.id === id) || items[3]; cb(null,{item:selected, seasons:id.startsWith('series') ? [{id:'series-2',number:2},{id:'series',number:1}] : [],episodes:id.startsWith('series') ? [{id:'ep-2',number:2,title:'Episodio de prueba 2'},{id:'ep-1',number:1,title:'Episodio de prueba 1'}] : []}); },
    resolve(id,series,options,cb) {requests.push(options);const mode = id === 'ts' ? 'ts' : id === 'hls' || id.startsWith('ep-') ? 'm3u8' : 'mp4'; cb(null,{url:origin + '/test.' + mode,headers:{'Content-Auth':'fixture-only'},duration:mode==='ts'?0:12,trackIndex:options.trackIndex,availableTracks:[{quality:'720p'},{quality:'1080p'}],mime:mode === 'ts' ? 'video/mp2t' : mode === 'm3u8' ? 'application/vnd.apple.mpegurl' : 'video/mp4',subtitles:[{lang:'Español',url:origin + '/captions.srt'}]});}
  };
  const grants=new Map(),remux={
    async inspect(url){return {duration:url.endsWith('.ts')?120:12,codec:'h264',audio:[{index:0,label:'Español',codec:'aac'},{index:1,label:'Inglés',codec:'aac'}]};},
    register(entry){const id=String(grants.size+1);grants.set(id,entry);return '/relay/'+id;},
    serve(req,res,id){
      if(!grants.has(id)){res.writeHead(404);res.end();return;}
      const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range||''),start=range?Number(range[1]):0,end=range&&range[2]?Number(range[2]):mp4.length-1;
      res.writeHead(range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,...range?{'Content-Range':`bytes ${start}-${end}/${mp4.length}`}:{}});res.end(mp4.subarray(start,end+1));
    },close(){grants.clear();}
  };
  const app = createApp({provider,remux});
  await new Promise(resolve => app.server.listen(port,host,resolve));
  return {app,requests,grants,origin:'http://127.0.0.1:' + app.server.address().port, async close() {
    await app.close();source.closeAllConnections(); await new Promise(resolve => source.close(resolve));
  }};
}
