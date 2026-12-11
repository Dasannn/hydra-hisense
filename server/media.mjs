import {randomBytes} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {boundedText} from './transport.mjs';

// Browser URLs are opaque grants. They cannot supply destinations or provider headers.
export function createMediaGateway(proxyOrigin, fetchImpl = fetch, internalKey = '') {
  const grants = new Map();
  function register(url, subtitle = false) {
    const u = new URL(url);
    if (u.origin !== proxyOrigin || !/^\/(?:media|hls|sub)\//.test(u.pathname)) throw Error('INVALID_MEDIA_TARGET');
    const now = Date.now();
    for (const [key, grant] of grants) if (grant.expires < now) grants.delete(key);
    for (const [key, grant] of grants) if (grant.url === u.href && grant.subtitle === subtitle) {
      grant.expires = now + 6 * 3600000;
      return '/media/' + key;
    }
    if (grants.size >= 10000) throw Error('MEDIA_CAPACITY');
    const key = randomBytes(18).toString('hex');
    grants.set(key, {url:u.href, subtitle, expires:now + 6 * 3600000});
    return '/media/' + key;
  }
  function rewrite(manifest, source) {
    const child = uri => register(new URL(uri, source).href);
    return manifest.split(/\r?\n/).map(line => {
      if (!line.trim()) return line;
      if (line[0] !== '#') return child(line.trim());
      return line.replace(/URI="([^"]+)"/g, (_, uri) => 'URI="' + child(uri) + '"');
    }).join('\n');
  }
  async function serve(req, res, key) {
    const grant = grants.get(key);
    if (!grant || grant.expires < Date.now()) { res.writeHead(404); return res.end(); }
    grant.expires = Date.now() + 6 * 3600000;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 45000);
    const disconnect = () => abort.abort();
    res.on('close', disconnect);
    try {
      const headers = {'X-Hydra-Proxy-Key':internalKey};
      if (req.headers.range) {
        if (!/^bytes=\d*-\d*$/.test(req.headers.range)) { res.writeHead(416); return res.end(); }
        headers.Range = req.headers.range;
      }
      const upstream = await fetchImpl(grant.url, {headers, signal:abort.signal, redirect:'error'});
      const type = upstream.headers.get('content-type') || 'application/octet-stream';
      if (!upstream.ok) { await upstream.body?.cancel(); res.writeHead(upstream.status); return res.end(); }
      if (/mpegurl/i.test(type) || /\.m3u8(?:\?|$)/i.test(grant.url)) {
        const body = rewrite(await boundedText(upstream, 2 * 1024 * 1024), grant.url);
        res.writeHead(200, {'Content-Type':'application/vnd.apple.mpegurl', 'Cache-Control':'no-store'});
        return res.end(body);
      }
      if (grant.subtitle) {
        let body = (await boundedText(upstream, 2 * 1024 * 1024)).replace(/^\uFEFF/, '');
        if (!body.startsWith('WEBVTT')) body = 'WEBVTT\n\n' + body.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        res.writeHead(200, {'Content-Type':'text/vtt;charset=utf-8', 'Cache-Control':'private, max-age=300'});
        return res.end(body);
      }
      const outgoing = {'Content-Type':type, 'Cache-Control':'no-store'};
      clearTimeout(timer);
      for (const name of ['content-range','content-length','accept-ranges']) {
        if (upstream.headers.has(name)) outgoing[name] = upstream.headers.get(name);
      }
      res.writeHead(upstream.status, outgoing);
      await pipeline(Readable.fromWeb(upstream.body), res);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    } finally {
      clearTimeout(timer);
      res.removeListener('close', disconnect);
    }
  }
  return {register, rewrite, serve};
}
