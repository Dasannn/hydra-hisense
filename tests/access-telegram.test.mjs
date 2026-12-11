import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTelegramBot} from '../server/telegram-bot.mjs';

test('Telegram filtra al propietario, enlaza sin códigos y navega título → temporadas → episodios tras reinicio',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hydra-telegram-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const sent=[],calls=[];
  const options={root,ownerId:123,webUrl:'http://192.0.2.10:8920',telegram:async(method,body)=>{sent.push({method,body});return [];},api:async(method,input)=>{
    calls.push({method,input});
    if(method==='status')return {configured:false,freeBytes:20*1024**3,totalBytes:100*1024**3,memoryBytes:30*1024**2,uptimeSeconds:120};
    if(method==='search')return {items:[{id:'s1',title:'Serie'}],more:false};
    if(method==='detail')return {item:{id:input.id,title:'Serie',type:'teleplay'},seasons:[{id:'s1',number:1},{id:'s2',number:2}],episodes:[{id:'e1',number:1},{id:'e2',number:2}]};
    throw Error('Unexpected method');
  }};
  let bot=createTelegramBot(options);
  const message=(text,id=123,type='private')=>({message:{text,from:{id},chat:{id,type}}});
  await bot.handle(message('/acceso',456));await bot.handle(message('/acceso',123,'group'));assert.equal(calls.length,0);assert.equal(sent.length,0);
  await bot.handle(message('/acceso'));
  assert.match(sent.at(-1).body.text,/No necesitas código/);const link=new URL(sent.at(-1).body.reply_markup.inline_keyboard[0][0].url);
  assert.equal(link.href,'http://192.0.2.10:8920/');assert.equal(calls.length,0);
  await bot.handle(message('/estado'));assert.match(sent.at(-1).body.text,/20\.0 GB/);assert.match(sent.at(-1).body.text,/Pendiente de una sesión válida/);
  await bot.handle(message('Serie'));
  const click=async text=>{
    const button=sent.at(-1).body.reply_markup.inline_keyboard.flat().find(x=>x.text===text);assert(button,text);
    await bot.handle({callback_query:{id:'cb',from:{id:123},data:button.callback_data,message:{message_id:77,chat:{id:123,type:'private'}}}});
  };
  await click('Serie');assert.deepEqual(sent.at(-1).body.reply_markup.inline_keyboard.flat().map(x=>x.text),['Temporada 1','Temporada 2','‹ Volver']);
  bot=createTelegramBot(options);await click('Temporada 2');await click('Ver episodio 2');
  const target=new URLSearchParams(new URL(sent.at(-1).body.reply_markup.inline_keyboard[0][0].url).hash.slice(1));
  assert.equal(target.get('item'),'s2');assert.equal(target.get('episode'),'e2');
  assert.equal(target.has('access'),false);assert(!calls.some(c=>c.method==='access'));
  await bot.handle(message('/apagar'));assert.match(sent.at(-1).body.text,/no gestiona descargas/);assert(!calls.some(c=>c.method==='shutdown'));
});

test('El bot explica el bloqueo del proveedor sin confundirlo con el acceso a la web',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hydra-session-'));t.after(()=>rm(root,{recursive:true,force:true}));const sent=[];
  const bot=createTelegramBot({root,ownerId:123,webUrl:'http://192.0.2.10:8920',telegram:async(method,body)=>sent.push(body),api:async()=>{throw Object.assign(Error('blocked'),{code:'portal200001'});}});
  await bot.handle({message:{text:'Serie',from:{id:123},chat:{id:123,type:'private'}}});assert.match(sent.at(-1).text,/Abrir la web no renueva/);
});

test('Renewal is owner-only, reports progress and failures, and works from persisted buttons',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hydra-bot-renew-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const sent=[];let calls=0,release;
  const options={root,ownerId:123,webUrl:'http://192.0.2.10:8920',telegram:async(method,body)=>{sent.push({method,body});return {message_id:77};},api:async()=>{throw Error('not needed');},renew:async()=>{calls++;return new Promise(resolve=>{release=resolve;});}};
  const bot=createTelegramBot(options),message=(text,id=123,type='private')=>({message:{text,from:{id},chat:{id,type}}});
  await bot.handle(message('/renovar',456));await bot.handle(message('/renovar',123,'group'));assert.equal(calls,0);assert.equal(sent.length,0);
  const pending=bot.handle(message('/renovar'));await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.match(sent.at(-1).body.text,/Comprobando/);
  await bot.handle(message('/renovar'));assert.equal(calls,1);assert.match(sent.at(-1).body.text,/en curso/);
  release({sessionSaved:true});await pending;assert.match(sent.at(-1).body.text,/catálogo comprobado/);assert.equal(sent.at(-1).method,'editMessageText');
  await bot.handle(message('/start'));
  const button=sent.at(-1).body.reply_markup.inline_keyboard.flat().find(b=>b.text==='Renovar sesión');assert(button);
  const failed=createTelegramBot({...options,renew:async()=>{throw Error('private-token-never-log');}});
  await failed.handle({callback_query:{id:'cb',from:{id:123},data:button.callback_data,message:{message_id:77,chat:{id:123,type:'private'}}}});
  assert.match(sent.at(-1).body.text,/No pude renovar/);assert(!JSON.stringify(sent).includes('private-token'));
  const concurrent=createTelegramBot({...options,renew:async()=>({sessionSaved:false,concurrentChange:true})});
  await concurrent.handle(message('/recuperar'));assert.match(sent.at(-1).body.text,/cambió durante/);
});
