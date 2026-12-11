import {fixture} from './fixture.mjs';
const f = await fixture({port:8921});
console.log('Prueba técnica local: ' + f.origin + ' · vídeos sintéticos');
async function close() { await f.close(); }
process.on('SIGINT',close); process.on('SIGTERM',close);
