import {createCipheriv, createDecipheriv, createHash, randomUUID} from 'node:crypto';

export function encode(body, key) {
  const cipher = createCipheriv('des-ede3', key, null);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
  return Buffer.from(bytes.toString('base64'), 'ascii').toString('hex');
}
export function decode(body, key) {
  if (typeof body !== 'string' || !/^(?:[a-fA-F0-9]{2})+$/.test(body)) throw Error('INVALID_ENVELOPE');
  const bytes = Buffer.from(Buffer.from(body, 'hex').toString('ascii'), 'base64');
  const cipher = createDecipheriv('des-ede3', key, null);
  return JSON.parse(Buffer.concat([cipher.update(bytes), cipher.final()]).toString('utf8'));
}
export function validateConfig(config) {
  const origin = new URL(config.origin);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') throw Error('INVALID_CONFIG');
  const key = Buffer.from(config.transportKeyBase64 || '', 'base64');
  if (key.length !== 24 || !config.common || !config.headers) throw Error('INVALID_CONFIG');
  for (const field of ['userId', 'userToken', 'sn', 'appId', 'portalCode', 'apkVersion']) {
    if (!String(config.common[field] || '')) throw Error('INVALID_CONFIG');
  }
  const allowed = ['apk', 'apkVer', 'spkgVer', 'userId', 'userIdentity'];
  if (Object.keys(config.headers).some(field => !allowed.includes(field))) throw Error('INVALID_CONFIG');
  if (String(config.common.apkVersion) !== String(config.headers.apkVer)) throw Error('VERSION_MISMATCH');
  return {...config, origin: origin.origin, key};
}
export async function boundedText(response, limit = 4 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error('RESPONSE_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
export function createTransport(config, fetchImpl = fetch) {
  const c = validateConfig(config);
  return async function request(method, params) {
    if (!/^(?:v\d+\/)?[A-Za-z0-9]+$/.test(method)) throw Error('INVALID_METHOD');
    const activation = method === 'v8/active';
    if (activation && (params?.sn !== c.common.sn || Object.hasOwn(params, 'userId') || Object.hasOwn(params, 'userToken'))) throw Error('INVALID_OWN_INSTALLATION');
    const trace = randomUUID();
    const response = await fetchImpl(c.origin + '/api/portalCore/' + method, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: {...c.headers, 'Content-Type': 'application/json;charset=utf-8', 'User-Agent': 'okhttp/3.12.12',
        'X-Request-Trace': trace, 'X-Client-Meta': createHash('md5').update(trace + '213f24ac-14b7-4c03-a209-383ead1b014f').digest('hex')},
      body: encode(activation ? params : {...params, ...c.common}, c.key)
    });
    if (!response.ok) throw Object.assign(Error('PROVIDER_HTTP_ERROR'), {code: 'HTTP_' + response.status});
    const envelope = JSON.parse(await boundedText(response));
    const code = String(envelope.returnCode);
    if (code !== '0') throw Object.assign(Error('PROVIDER_REJECTED'), {code, portalCode: code});
    const data = typeof envelope.data === 'string' ? decode(envelope.data, c.key) : envelope.data;
    if (!data || typeof data !== 'object') throw Error('INVALID_ENVELOPE');
    return data;
  };
}
