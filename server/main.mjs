import {createApp} from './app.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8920);
const app = createApp({configPath:process.env.HYDRA_SESSION_FILE});
app.server.listen(port,host,() => {
  console.log(`Hydra Hisense: http://${host}:${app.server.address().port}`);
});
let closing = false;
async function close() { if (closing) return; closing = true; await app.close(); }
process.on('SIGINT',close);
process.on('SIGTERM',close);
