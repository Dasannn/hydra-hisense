import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';

// Adapted from LG's ffmpeg-relay: copy video into fragmented MP4; source credentials stay in the proxy.
export function createRemux(origin, key, {spawnImpl=spawn}={}) {
  const grants=new Map(), probes=new Map(), processes=new Set();
  const failure=code=>Object.assign(Error(code),{code,status:502});
  function source(url) {
    const u=new URL(url);
    if(u.origin!==origin||!/^\/media\/[a-f0-9]+\/stream\.(ts|mp4)$/.test(u.pathname)||u.search)throw failure('INVALID_MEDIA_TARGET');
    return u.href;
  }
  function input(url) {
    return ['-rw_timeout','10000000','-probesize','1024K','-analyzeduration','1000000','-headers','X-Hydra-Proxy-Key: '+key+'\r\n','-i',source(url)];
  }
  async function inspect(url, cacheKey) {
    source(url);
    const cached=probes.get(cacheKey);
    if(cached&&cached.expires>Date.now())return cached.promise;
    if(processes.size>=3)throw failure('PLAYER_BUSY');
    const promise=new Promise((resolve,reject)=>{
      const child=spawnImpl('ffprobe',['-v','error',...input(url),'-show_entries','format=duration:stream=codec_type,codec_name:stream_tags=language,title','-of','json'],{stdio:['ignore','pipe','pipe']});
      processes.add(child);let bytes=0,parts=[],settled=false;
      const done=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);processes.delete(child);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{child.kill('SIGKILL');done(failure('MEDIA_PROBE_TIMEOUT'));},22000);
      child.stderr.resume();
      child.stdout.on('data',part=>{bytes+=part.length;if(bytes>65536){child.kill('SIGKILL');done(failure('INVALID_MEDIA_INFO'));}else parts.push(part);});
      child.once('error',()=>done(failure('FFPROBE_UNAVAILABLE')));
      child.once('close',code=>{
        if(code!==0)return done(failure('MEDIA_PROBE_FAILED'));
        try {
          const data=JSON.parse(Buffer.concat(parts).toString()),languages={spa:'Español',es:'Español',eng:'Inglés',en:'Inglés',por:'Portugués',pt:'Portugués'};
          const audio=(data.streams||[]).filter(s=>s.codec_type==='audio').slice(0,32).map((s,index)=>({index,codec:s.codec_name,label:languages[s.tags?.language]||s.tags?.title||s.tags?.language||'Pista '+(index+1)}));
          done(null,{duration:Number(data.format?.duration)||0,codec:data.streams?.find(s=>s.codec_type==='video')?.codec_name,audio});
        } catch {done(failure('INVALID_MEDIA_INFO'));}
      });
    });
    probes.set(cacheKey,{promise,expires:Date.now()+1800000});
    if(probes.size>100)probes.delete(probes.keys().next().value);
    try{return await promise;}catch(e){probes.delete(cacheKey);throw e;}
  }
  function register({url,offset=0,audio=0,info}) {
    source(url);
    if(!Number.isFinite(offset)||offset<0||!Number.isFinite(info.duration)||info.duration<=0||offset>=info.duration)throw failure('INVALID_POSITION');
    if(!Number.isSafeInteger(audio)||audio<0||(info.audio.length&&audio>=info.audio.length))throw failure('INVALID_AUDIO');
    const id=randomBytes(18).toString('hex');
    grants.set(id,{url,offset,audio,info,expires:Date.now()+6*3600000});
    if(grants.size>64)grants.delete(grants.keys().next().value);
    return '/relay/'+id;
  }
  function serve(req,res,id) {
    const entry=grants.get(id);
    if(!entry||entry.expires<Date.now()){res.writeHead(404);res.end();return;}
    if(req.method==='HEAD'){res.writeHead(200,{'Content-Type':'video/mp4','Accept-Ranges':'none'});res.end();return;}
    if(processes.size>=3){res.writeHead(503);res.end();return;}
    const {url,offset,audio,info}=entry;
    const args=['-hide_banner','-loglevel','error','-nostdin',...input(url)];
    if(offset>0)args.splice(args.indexOf('-i'),0,'-ss',String(offset));
    args.push('-map','0:v:0','-map','0:a:'+audio+'?','-c:v','copy');
    if(info.audio[audio]?.codec==='aac')args.push('-c:a','copy','-bsf:a','aac_adtstoasc');
    else args.push('-c:a','aac','-ac','2','-b:a','160k');
    if(/hevc|h265/i.test(info.codec))args.push('-tag:v','hvc1');
    args.push('-avoid_negative_ts','make_zero','-flush_packets','1','-movflags','frag_keyframe+empty_moov+default_base_moof','-frag_duration','1000000','-f','mp4','pipe:1');
    const child=spawnImpl('ffmpeg',args,{stdio:['ignore','pipe','pipe']});processes.add(child);
    const stop=()=>{clearTimeout(timer);processes.delete(child);child.kill('SIGKILL');};
    const fail=()=>{if(!res.headersSent)res.writeHead(502);res.end();stop();};
    const timer=setTimeout(fail,35000);
    child.stderr.resume();child.once('error',fail);
    child.stdout.once('data',()=>{clearTimeout(timer);if(!res.destroyed&&!res.writableEnded)res.writeHead(200,{'Content-Type':'video/mp4','Accept-Ranges':'none','Cache-Control':'no-store'});});
    child.stdout.pipe(res,{end:false});
    child.once('close',code=>{
      clearTimeout(timer);processes.delete(child);if(res.destroyed||res.writableEnded)return;
      if(code!==0&&res.headersSent)res.destroy();else{if(!res.headersSent)res.writeHead(code===0?200:502);res.end();}
    });
    res.once('close',stop);
  }
  function close(){for(const child of processes)child.kill('SIGKILL');processes.clear();grants.clear();probes.clear();}
  return {inspect,register,serve,close};
}
