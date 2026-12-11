import http from 'node:http';
import {readFile, stat, statfs} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createTransport, validateConfig} from './transport.mjs';
import {createMediaGateway} from './media.mjs';
import {createRemux} from './remux.mjs';

const require = createRequire(import.meta.url);
const createCatalog = require('./upstream/catalog.cjs');
const root = fileURLToPath(new URL('../', import.meta.url));
const types = {'.html':'text/html;charset=utf-8', '.js':'text/javascript;charset=utf-8', '.css':'text/css;charset=utf-8', '.svg':'image/svg+xml', '.ttf':'font/ttf'};
const failure = (code, status = 400) => Object.assign(Error(code), {code, status});
const invoke = (provider, method, ...params) => new Promise((resolve, reject) => provider[method](...params, (err, data) => err ? reject(err) : resolve(data)));

async function body(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw failure('JSON_REQUIRED');
  let size = 0, parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 8192) throw failure('REQUEST_TOO_LARGE', 413);
    parts.push(part);
  }
  const parsed = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw failure('INVALID_REQUEST');
  return parsed;
}
function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json;charset=utf-8', 'Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
function id(value) {
  if (typeof value !== 'string' || !/^[\w.-]{1,180}$/.test(value)) throw failure('INVALID_ID');
  return value;
}
function item(value = {}) {
  const out = {};
  for (const key of ['id','title','year','kind','synopsis','type','score','duration','row']) out[key] = String(value[key] || '');
  for (const key of ['poster','backdrop']) {
    try { const u = new URL(value[key]); if (/^https?:$/.test(u.protocol) && !u.username && !u.password) out[key] = u.href; } catch {}
  }
  return out;
}
export function createApp({configPath = path.join(root,'.private/session.json'), provider: injectedProvider, proxy: injectedProxy, remux: injectedRemux} = {}) {
  let proxy = injectedProxy, remux=injectedRemux, gateway, cachedConfig, cachedProvider, validated = false;
  const status = {configured:!!injectedProvider, validated:false, lastError:null};
  async function provider() {
    if (injectedProvider) return injectedProvider;
    let raw;
    try { raw = await readFile(configPath,'utf8'); } catch { status.configured = false; throw failure('SESSION_REQUIRED', 503); }
    if (raw !== cachedConfig) {
      const config = validateConfig(JSON.parse(raw));
      cachedProvider = createCatalog(config, createTransport(config));
      cachedConfig = raw;
      validated = false;
    }
    status.configured = true;
    return cachedProvider;
  }
  async function media() {
    if (!proxy) proxy = require('./upstream/proxy.js');
    await new Promise((resolve, reject) => proxy.start(error => error ? reject(error) : resolve()));
    if (!gateway) gateway = createMediaGateway(proxy.baseUrl(),fetch,proxy.key());
    if (!remux) remux=createRemux(proxy.baseUrl(),proxy.key());
    return gateway;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http: data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    try {
      const url = new URL(req.url,'http://local');
      // shortcut: access is open on the trusted home network; add authentication before public deployment.
      if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw failure('ORIGIN_REJECTED',403);
      if (url.pathname === '/api/status' && req.method === 'GET') {
        try { await provider(); } catch (error) { status.lastError = error.code || 'INVALID_CONFIG'; }
        const disk = await statfs(root);
        return json(res,200,{...status, validated, demo:!!injectedProvider, platform:'Hisense VIDAA', mode:'streaming', version:'0.2.0',freeBytes:disk.bavail*disk.bsize,totalBytes:disk.blocks*disk.bsize,memoryBytes:process.memoryUsage().rss,uptimeSeconds:Math.floor(process.uptime())});
      }
      if (url.pathname.startsWith('/media/') && req.method === 'GET') {
        if (!gateway) throw failure('MEDIA_EXPIRED',404);
        return await gateway.serve(req,res,url.pathname.slice(7));
      }
      if(url.pathname.startsWith('/relay/')&&['GET','HEAD'].includes(req.method)) {
        if(!remux)throw failure('MEDIA_EXPIRED',404);
        return remux.serve(req,res,url.pathname.slice(7));
      }
      if (url.pathname.startsWith('/api/') && req.method === 'POST') {
        const method = url.pathname.slice(5);
        if (!['home','search','detail','resolve'].includes(method)) throw failure('UNKNOWN_METHOD',404);
        const input = await body(req), p = await provider();
        let result;
        if (method === 'home' || method === 'search') {
          const page = input.page ?? 1;
          if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw failure('INVALID_PAGE');
          if (method === 'home') {
            if (!['movies','series','anime','kids'].includes(input.root)) throw failure('INVALID_CATEGORY');
            result = await invoke(p,method,input.root,page);
          } else {
            if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 120) throw failure('INVALID_QUERY');
            result = await invoke(p,method,input.query.trim(),page);
          }
          result = {items:result.items.map(item), page, more:result.total !== undefined ? page * 50 < result.total : result.items.length >= 50};
        } else if (method === 'detail') {
          const data = await invoke(p,method,id(input.id));
          result = {item:item(data.item), seasons:(data.seasons || []).map(s => ({id:s.id, number:s.number})).sort((a,b) => Number(a.number) - Number(b.number)), episodes:(data.episodes || []).map(e => ({id:e.id, number:e.number, title:e.title, duration:e.duration})).sort((a,b) => Number(a.number) - Number(b.number))};
        } else {
          const trackIndex=input.trackIndex??0,audio=input.audio??0,offset=input.offset??0;
          if(!Number.isSafeInteger(trackIndex)||trackIndex<0||trackIndex>100)throw failure('INVALID_TRACK');
          if(!Number.isSafeInteger(audio)||audio<0||audio>31)throw failure('INVALID_AUDIO');
          if(!Number.isFinite(offset)||offset<0||offset>172800)throw failure('INVALID_POSITION');
          const stream = await invoke(p,method,id(input.id),input.series ? id(input.series) : '',{quality:'1080',hevc:false,uhd:false,trackIndex});
          const source = new URL(stream.url);
          if (!/^https?:$/.test(source.protocol) || source.username || source.password) throw failure('INVALID_STREAM',502);
          const g = await media();
          const token = proxy.add(stream.url,stream.headers,stream.duration,'',stream.backupUrls);
          const hls = /\.m3u8(?:\?|$)/i.test(stream.url),sourceUrl=proxy.baseUrl()+'/media/'+token+(hls?'/stream.m3u8':stream.mime==='video/mp2t'?'/stream.ts':'/stream.mp4');
          result = {hls, duration:stream.duration, quality:stream.quality, codec:stream.codec,trackIndex:stream.trackIndex??0,
            qualities:(stream.availableTracks||[{quality:stream.quality||'Original'}]).map((t,index)=>({index,label:t.quality||'Original',audio:t.audio||''})),
            subtitles:(stream.subtitles || []).map(s => ({lang:s.lang,url:g.register(proxy.addSubtitle(s.url),true)}))};
          if(hls)result.url=g.register(sourceUrl);
          else {
            const info=await remux.inspect(sourceUrl,[input.id,input.series||'',result.trackIndex].join(':'));
            info.duration=info.duration||Number(stream.duration)||0;
            result={...result,url:remux.register({url:sourceUrl,info,audio,offset}),duration:info.duration,offset,audioIndex:audio,audios:info.audio.map(a=>({index:a.index,label:a.label})),remux:true};
          }
        }
        validated = true; status.lastError = null;
        return json(res,200,result);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw failure('METHOD_NOT_ALLOWED',405);
      const filePath = url.pathname === '/' ? '/index.html' : url.pathname;
      // Only public assets are reachable, regardless of URL normalization or encoded separators.
      if (!/^\/[a-zA-Z0-9_./-]+$/.test(filePath) || filePath.includes('..') || filePath.includes('/.')) throw failure('NOT_FOUND',404);
      const file = path.join(root,'public',filePath);
      let info;
      try { info = await stat(file); } catch { throw failure('NOT_FOUND',404); }
      if (!info.isFile()) throw failure('NOT_FOUND',404);
      res.writeHead(200, {'Content-Type':types[path.extname(file)] || 'text/plain;charset=utf-8', 'Content-Length':info.size, 'Cache-Control':'no-cache'});
      if (req.method === 'HEAD') return res.end();
      createReadStream(file).on('error',() => res.destroy()).pipe(res);
    } catch (error) {
      const code = error.code || error.portalCode || 'SERVICE_ERROR';
      if (!error.status || error.status >= 500) status.lastError = String(code).slice(0,80);
      if (!res.headersSent) json(res,error.status || 502,{error:String(code).slice(0,80)});
      else res.end();
    }
  });
  return {server, async close() {
    if(remux)remux.close();
    if (proxy) await new Promise(resolve => proxy.close(resolve));
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }};
}
