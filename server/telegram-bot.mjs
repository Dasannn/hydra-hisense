import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createStateFile} from './state-file.mjs';
import {boundedText} from './transport.mjs';
import {maintainSession} from './heartbeat.mjs';

const commands=[{command:'acceso',description:'Abrir Hydra en la red de casa'},{command:'buscar',description:'Buscar una película o serie'},{command:'estado',description:'Ver conexión y espacio de la Raspberry'},{command:'renovar',description:'Renovar la sesión del proveedor'},{command:'ayuda',description:'Cómo usar Hydra'}];
const help='Hydra en tu Raspberry\n\n/acceso: enlace directo a la web, sin código.\n/buscar título: películas, temporadas y episodios.\n/estado: conexión y espacio libre.\n/renovar: recuperar la sesión del proveedor.\n\nAbre la web desde la red de casa. El bot y la web funcionan mientras la Raspberry esté encendida. La búsqueda requiere una sesión válida del proveedor.';
const gb=value=>(value/1024**3).toFixed(1)+' GB';
export function createTelegramBot({root,ownerId,webUrl,api,telegram,renew}) {
  let renewing=false;
  const base=new URL(webUrl);
  if(!Number.isSafeInteger(ownerId)||ownerId<=0||!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)throw Error('INVALID_BOT_CONFIG');
  const store=createStateFile(join(root,'.private/telegram-state.json'),{offset:0,actions:{}});
  const send=(text,rows=[],messageId)=>telegram(messageId?'editMessageText':'sendMessage',{chat_id:ownerId,...(messageId?{message_id:messageId}:{}),text:text.slice(0,3900),link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:rows}});
  async function buttons(rows) {
    return store.change(state=>{
      const now=Date.now();
      for(const [id,action] of Object.entries(state.actions))if(action.expiresAt<now)delete state.actions[id];
      return rows.map(row=>row.map(({text,action,url})=>{
        if(url)return {text:text.slice(0,64),url};
        const id=randomBytes(12).toString('hex');state.actions[id]={...action,expiresAt:now+2*86400000};
        if(Object.keys(state.actions).length>1000)delete state.actions[Object.keys(state.actions)[0]];
        return {text:text.slice(0,64),callback_data:id};
      }));
    });
  }
  async function access(action={},messageId) {
    const url=new URL(base), fragment=new URLSearchParams();
    if(action.item)fragment.set('item',action.item);
    if(action.episode)fragment.set('episode',action.episode);
    url.hash=fragment.toString();
    const rows=[[{text:action.item?'Abrir título':'Entrar en Hydra',url:url.href}]];
    if(action.back)rows.push([{text:'‹ Volver',action:action.back}]);
    return send((action.title? action.title+'\n\n':'')+'Abre Hydra desde la red de casa. No necesitas código.\n\n'+url.href,await buttons(rows),messageId);
  }
  async function status(messageId) {
    const s=await api('status');
    const catalog=!s.configured?'Pendiente de una sesión válida':s.lastError?'El proveedor no responde: '+s.lastError:s.validated?'Conectado':'Configurado; pendiente de validación';
    return send('Raspberry: en línea\nCatálogo: '+catalog+'\nDisco libre: '+gb(s.freeBytes)+' de '+gb(s.totalBytes)+'\nMemoria de Hydra: '+Math.round(s.memoryBytes/1024**2)+' MB\nServicio activo: '+Math.floor(s.uptimeSeconds/60)+' min',await buttons([[{text:'Abrir Hydra',action:{kind:'access'}},{text:'Actualizar estado',action:{kind:'status'}}],[{text:'Renovar sesión',action:{kind:'renew'}}]]),messageId);
  }
  async function renewSession(messageId) {
    if(renewing)return send('Ya hay una renovación en curso. Espera el resultado.',[],messageId);
    renewing=true;
    try {
      const progress=await send('Comprobando la sesión del proveedor…',[],messageId);
      const target=messageId||progress?.message_id;
      try {
        const report=await renew();
        if(!report.sessionSaved)return send('La sesión cambió durante la comprobación. Reintenta /renovar.',[],target);
        return await send('Sesión renovada y catálogo comprobado. Ya puedes volver a buscar o reproducir.',await buttons([[{text:'Abrir Hydra',action:{kind:'access'}}]]),target);
      } catch {
        return await send('No pude renovar la sesión. Reintenta /renovar en unos minutos. Si persiste, hay que revisar la instalación propia del proveedor.',await buttons([[{text:'Estado',action:{kind:'status'}}]]),target);
      }
    } finally {renewing=false;}
  }
  async function search(action,messageId) {
    const page=action.page||1,offset=action.offset||0,result=await api('search',{query:action.query,page});
    const rows=result.items.slice(offset,offset+10).map(item=>[{text:item.title,action:{kind:'detail',id:item.id,back:{kind:'search',query:action.query,page,offset}}}]);
    const nav=[];
    if(offset)nav.push({text:'‹ Anteriores',action:{...action,offset:Math.max(0,offset-10)}});
    else if(page>1)nav.push({text:'‹ Anteriores',action:{...action,page:page-1,offset:0}});
    if(offset+10<result.items.length)nav.push({text:'Siguientes ›',action:{...action,offset:offset+10}});
    else if(result.more)nav.push({text:'Más resultados ›',action:{...action,page:page+1,offset:0}});
    if(nav.length)rows.push(nav);
    return send(result.items.length?'Elige un título:':'No encontré ese título. Prueba otro nombre.',await buttons(rows),messageId);
  }
  async function detail(action,messageId) {
    const data=await api('detail',{id:action.id}),rows=[];
    const series=data.item.type==='teleplay'||data.episodes.length||data.seasons.length;
    if(series&&!action.episodes) {
      const seasons=data.seasons.length?data.seasons:[{id:data.item.id,number:null}];
      for(const season of seasons)rows.push([{text:season.number?'Temporada '+season.number:'Ver episodios',action:{kind:'detail',id:season.id,episodes:true,back:action}}]);
    } else if(series) {
      const offset=action.offset||0;
      for(const episode of data.episodes.slice(offset,offset+15))rows.push([{text:'Ver episodio '+episode.number,action:{kind:'access',item:data.item.id,episode:episode.id,title:data.item.title+' · Episodio '+episode.number,back:action}}]);
      const nav=[];
      if(offset)nav.push({text:'‹ Episodios anteriores',action:{...action,offset:Math.max(0,offset-15)}});
      if(offset+15<data.episodes.length)nav.push({text:'Más episodios ›',action:{...action,offset:offset+15}});
      if(nav.length)rows.push(nav);
    } else rows.push([{text:'Abrir película',action:{kind:'access',item:data.item.id,title:data.item.title,back:action}}]);
    if(action.back)rows.push([{text:'‹ Volver',action:action.back}]);
    return send(data.item.title+(series?'\n\n'+(action.episodes?'Elige un episodio:':'Elige una temporada:'):data.item.synopsis?'\n\n'+data.item.synopsis.slice(0,900):''),await buttons(rows),messageId);
  }
  async function perform(action,messageId) {
    if(action.kind==='access')return access(action,messageId);
    if(action.kind==='renew')return renewSession(messageId);
    if(action.kind==='status')return status(messageId);
    if(action.kind==='search')return search(action,messageId);
    if(action.kind==='detail')return detail(action,messageId);
    return send('Ese botón pertenece a la versión anterior. Usa /start.',[],messageId);
  }
  async function handle(update) {
    const message=update.message||update.callback_query?.message,sender=update.callback_query?.from||update.message?.from;
    if(sender?.id!==ownerId||message?.chat?.id!==ownerId||message.chat.type!=='private')return;
    try {
      if(update.callback_query) {
        await telegram('answerCallbackQuery',{callback_query_id:update.callback_query.id});
        const action=(await store.read()).actions[update.callback_query.data];
        if(!action||action.expiresAt<Date.now())return send('Ese botón caducó. Usa /start o busca de nuevo.');
        return await perform(action,message.message_id);
      }
      const text=message.text?.trim(); if(!text)return;
      const command=text.split(/\s+/)[0].split('@')[0];
      if(['/start','/ayuda','/help'].includes(command))return await send(help,await buttons([[{text:'Abrir Hydra',action:{kind:'access'}},{text:'Estado',action:{kind:'status'}}],[{text:'Renovar sesión',action:{kind:'renew'}}]]));
      if(command==='/acceso')return await access();
      if(['/renovar','/recuperar'].includes(command))return await renewSession();
      if(command==='/estado')return await status();
      if(['/cola','/biblioteca','/encender','/apagar'].includes(command))return await send('Este bot ahora usa Hydra en la Raspberry. El nuevo flujo reproduce desde la web y no gestiona descargas ni enciende o apaga máquinas. Usa /acceso, /estado o escribe un título.');
      const query=command==='/buscar'?text.replace(/^\S+\s*/,''):text;
      if(!query||query.startsWith('/')||query.length>120)return await send('Escribe /buscar seguido del título, o usa /acceso.');
      return await search({kind:'search',query});
    } catch(error) {
      const code=error.code;
      if(['SESSION_REQUIRED','portal200001','aaa100027','aaa100028','aaa100083'].includes(code))return send('Hydra está disponible, pero el catálogo necesita una sesión válida del proveedor. Abrir la web no renueva esa sesión.',await buttons([[{text:'Abrir Hydra',action:{kind:'access'}},{text:'Estado',action:{kind:'status'}}],[{text:'Renovar sesión',action:{kind:'renew'}}]]));
      if(code==='BACKEND_OFFLINE')return send('El bot está conectado, pero la web de Hydra no responde. Reintenta en unos segundos.');
      return send('No pude completar la solicitud. Reintenta o consulta /estado.');
    }
  }
  async function poll() {
    const state=await store.read();
    const updates=await telegram('getUpdates',{offset:state.offset,timeout:20,allowed_updates:['message','callback_query']});
    for(const update of updates) {await handle(update);await store.change(s=>{s.offset=update.update_id+1;});}
  }
  return {handle,poll};
}
export function createBackendRequest({port=8920,fetchImpl=fetch}) {
  if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('INVALID_PORT');
  return async(method,input)=>{
    if(!['status','search','detail'].includes(method))throw Error('INVALID_METHOD');
    let response;
    try {response=await fetchImpl('http://127.0.0.1:'+port+'/api/'+method,{method:method==='status'?'GET':'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:method==='status'?undefined:JSON.stringify(input||{}),signal:AbortSignal.timeout(60000)});}
    catch {throw Object.assign(Error('BACKEND_OFFLINE'),{code:'BACKEND_OFFLINE'});}
    const data=JSON.parse(await boundedText(response));
    if(!response.ok)throw Object.assign(Error('BACKEND_REJECTED'),{code:data.error});
    return data;
  };
}
export function createTelegramClient(token) {
  if(typeof token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(token))throw Error('INVALID_BOT_TOKEN');
  return async(method,body)=>{
    if(!/^[a-zA-Z]+$/.test(method))throw Error('INVALID_TELEGRAM_METHOD');
    let response,data;
    try {response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});data=JSON.parse(await boundedText(response));}
    catch {throw Error('TELEGRAM_NETWORK_ERROR');}
    if(!data.ok) {
      if(method==='editMessageText'&&String(data.description).includes('message is not modified'))return true;
      throw Object.assign(Error('TELEGRAM_API_ERROR'),{retryAfter:data.parameters?.retry_after,status:response.status});
    }
    return data.result;
  };
}
export async function run() {
  const root=fileURLToPath(new URL('../',import.meta.url));
  const config=JSON.parse(await readFile(join(root,'.private/telegram.json'),'utf8'));
  const telegram=createTelegramClient(config.token);
  const info=await telegram('getWebhookInfo',{});if(info.url)throw Error('WEBHOOK_REVIEW_REQUIRED');
  await telegram('setMyCommands',{commands,scope:{type:'chat',chat_id:config.ownerId}});
  const bot=createTelegramBot({root,ownerId:config.ownerId,webUrl:config.webUrl,telegram,api:createBackendRequest({port:config.port||8920}),renew:()=>maintainSession(process.env.HYDRA_SESSION_FILE||join(root,'.private/session.json'),{activationPath:join(root,'.private/own-activation.json')})});
  console.info('Hydra Telegram polling started on Raspberry');
  for(;;)try {await bot.poll();} catch(error) {
    console.error('Telegram polling delayed'+(error.status===409?' (another poller is active)':''));
    await new Promise(resolve=>setTimeout(resolve,Math.min(60000,Math.max(5000,(error.retryAfter||0)*1000))));
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url))run().catch(()=>{console.error('Bot startup failed; check private configuration and connection.');process.exitCode=1;});
