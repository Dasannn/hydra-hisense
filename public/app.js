'use strict';
const $ = id => document.getElementById(id);
const video = $('video');
const state = {screen:'catalog', root:'movies', query:'', page:1, detail:null, history:[], focus:null, hls:null, episode:null, tracks:[], sub:-1, busy:false, request:0, featured:null};
const categories = {movies:'Películas',series:'Series',anime:'Anime',kids:'Infantil'};
let hideTimer, loadedTrack, playbackRequest = 0;
function readLaunch() {
  const params=new URLSearchParams(location.hash.slice(1));
  if(params.has('access') || params.has('item')) history.replaceState(null,'',location.pathname + location.search);
  return params;
}
let launch = readLaunch();
const messages = {
  SESSION_REQUIRED:'Falta importar una sesión propia en el servidor. La página está lista; el catálogo aún no está conectado.',
  portal200001:'El proveedor rechaza la versión o sesión actual (portal200001). El catálogo no se puede cargar todavía.',
  aaa100027:'La sesión del proveedor ha caducado. Hay que renovarla en el servidor.',
  aaa100028:'La sesión del proveedor ha caducado. Hay que renovarla en el servidor.',
  portal100024:'El proveedor rechazó el acceso desde esta ubicación.',
  SERVICE_ERROR:'No se pudo completar la conexión. Inténtalo de nuevo.'
};
function error(err) { $('error').hidden = false; $('error').textContent = messages[err.message] || ('No se pudo completar la operación (' + err.message + ').'); }
function clearError() { $('error').hidden = true; }
async function api(method, params) {
  const response = await fetch('/api/' + method,{method:params ? 'POST' : 'GET',headers:params ? {'Content-Type':'application/json'} : {},body:params ? JSON.stringify(params) : undefined,signal:AbortSignal.timeout(60000)});
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'SERVICE_ERROR');
  return data;
}
function show(screen) {
  state.screen = screen;
  for (const name of ['catalog','detail','player']) $(name).hidden = name !== screen;
  $('header').hidden = screen === 'player';
  $('footer').hidden = screen === 'player';
  if(screen!=='catalog')$('search-form').hidden=true;
  clearError();
}
function button(label, action, cls) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click',action); return b;
}
function cover(target, data) {
  target.textContent = data.title ? data.title.charAt(0) : 'H';
  if (!data.poster) return;
  const img = document.createElement('img'); img.src = data.poster; img.alt = ''; img.loading = 'lazy';
  img.addEventListener('error',() => { img.remove(); target.textContent = data.title.charAt(0); });
  target.replaceChildren(img);
}
function poster(entry) {
  const card = button('',() => { state.focus = card; state.history = []; openDetail(entry.id); },'poster');
  const art = document.createElement('div'); art.className = 'cover'; cover(art,{...entry,poster:entry.backdrop||entry.poster});
  const title = document.createElement('strong'); title.textContent = entry.title;
  const meta = document.createElement('small'); meta.textContent = [entry.year,entry.kind].filter(v=>v&&v!=='—').join(' · ');
  card.append(art,title,meta); return card;
}
async function catalog(append = false) {
  const request = ++state.request;
  show('catalog'); $('notice').textContent = 'Buscando títulos…'; $('results').setAttribute('aria-busy','true');
  $('catalog').classList.toggle('browsing',!state.query);
  if (!append) { state.page = 1; $('results').replaceChildren(); $('featured').hidden = true; }
  $('results').className = state.query ? 'posters' : 'shelves';
  $('more').hidden = true;
  $('catalog-title').textContent = state.query ? 'Resultados para «' + state.query + '»' : categories[state.root];
  document.querySelectorAll('[data-root]').forEach(b => b.setAttribute('aria-pressed',String(!state.query && b.dataset.root === state.root)));
  try {
    const data = await api(state.query ? 'search' : 'home',{query:state.query,root:state.root,page:state.page});
    if (request !== state.request) return;
    if (!append && !state.query && data.items.length) {
      const entry = state.featured = data.items.find(e => e.backdrop) || data.items[0];
      $('featured-title').textContent = entry.title;
      $('featured-meta').textContent = [entry.year,entry.kind].filter(v=>v&&v!=='—').join(' · ');
      $('featured-description').textContent = entry.synopsis;
      $('featured-art').hidden = !entry.backdrop;
      if (entry.backdrop) $('featured-art').src = entry.backdrop;
      $('featured').hidden = false;
    }
    for (const entry of data.items) {
      let target = $('results');
      if (!state.query) {
        const name = entry.row || 'Catálogo';
        let shelf = Array.from(target.children).find(el => el.dataset.row === name);
        if (!shelf) {
          shelf = document.createElement('section'); shelf.className = 'shelf'; shelf.dataset.row = name;
          const heading = document.createElement('h2'); heading.textContent = name;
          const rail = document.createElement('div'); rail.className = 'poster-rail';
          const bar=document.createElement('div');bar.className='shelf-heading';
          const controls=document.createElement('div');controls.className='rail-controls';
          for(const [label,direction] of [['Anterior',-1],['Siguiente',1]]){
            const move=button(direction<0?'‹':'›',()=>rail.scrollBy({left:direction*rail.clientWidth*.85,behavior:'auto'}));
            move.setAttribute('aria-label',label+' en '+name);controls.append(move);
          }
          bar.append(heading,controls);shelf.append(bar,rail); target.append(shelf);
        }
        target = shelf.lastElementChild;
      }
      target.append(poster(entry));
    }
    $('connection').textContent = state.demo ? 'Prueba local · contenido sintético' : 'Catálogo conectado';
    $('notice').textContent = data.items.length ? '' : 'No encontramos títulos. Prueba otra búsqueda.';
    $('more').hidden = !data.more;
  } catch (err) { if (request === state.request) { $('notice').textContent = ''; error(err); $('connection').textContent = 'Catálogo sin conexión'; } }
  finally { if (request === state.request) $('results').setAttribute('aria-busy','false'); }
}
function renderDetail() {
  const data = state.detail; show('detail');
  cover($('detail-cover'),data.item); $('detail-title').textContent = data.item.title;
  const art=$('detail-art'),backdrop=data.item.backdrop||data.item.poster;art.hidden=!backdrop;if(backdrop)art.src=backdrop;
  $('detail-meta').textContent = [data.item.year,data.item.kind].filter(v=>v&&v!=='—').join(' · ');
  $('synopsis').textContent = data.item.synopsis;
  $('watch').hidden = data.item.type === 'teleplay' || data.episodes.length > 0;
  $('episode-section').hidden = !data.episodes.length && !data.seasons.length;
  $('episode-count').textContent = data.episodes.length + ' episodios';
  $('seasons').replaceChildren(); $('episodes').replaceChildren();
  for (const season of data.seasons) {
    const b = button('Temporada ' + season.number,() => openDetail(season.id,true));
    b.setAttribute('aria-pressed',String(season.id === data.item.id)); $('seasons').append(b);
  }
  for (const ep of data.episodes) {
    const row = document.createElement('li'), b = button('',() => play(ep));
    const n = document.createElement('b'); n.textContent = String(ep.number).padStart(2,'0');
    const title = document.createElement('span'); title.textContent = ep.title && !/^\d+$/.test(ep.title) ? ep.title : 'Episodio ' + ep.number;
    b.append(n,title); row.append(b); $('episodes').append(row);
  }
  $('back-detail').focus();
}
async function openDetail(id, season = false) {
  const request = ++state.request; clearError();
  $('connection').textContent = 'Abriendo título…';
  try {
    const data = await api('detail',{id});
    if (request !== state.request) return;
    if (season && state.detail && state.detail.item.id !== id) state.history.push(state.detail);
    state.detail = data; renderDetail(); $('connection').textContent = state.demo ? 'Prueba local · contenido sintético' : 'Catálogo conectado';
  } catch (err) { if (request === state.request) error(err); }
}
function cleanup() {
  playbackRequest++; clearTimeout(hideTimer); video.pause();
  if (state.hls) { state.hls.destroy(); state.hls = null; }
  if (loadedTrack) { loadedTrack.remove(); loadedTrack = null; }
  video.removeAttribute('src'); video.load(); $('captions').textContent = '';
  state.tracks = []; state.sub = -1;
}
async function play(episode = null, selection = {}) {
  const subtitleLanguage=selection.keep?state.tracks[state.sub]?.lang:null;
  cleanup(); const request = playbackRequest;
  state.trackIndex=selection.trackIndex??0;state.audioIndex=selection.audio??0;state.offset=selection.offset||0;
  $('seek').disabled=true;$('retry').hidden=true;
  state.episode = episode; show('player'); showControls();
  $('playing-title').textContent = state.detail.item.title + (episode ? ' · Episodio ' + episode.number : '');
  $('player-message').textContent = 'Conectando con el vídeo…';
  $('subtitles').disabled = true; $('subtitles').textContent = 'Sin subtítulos'; $('audio').hidden = true;
  $('next').hidden = !nextEpisode(); $('toggle-play').focus();
  try {
    const stream = await api('resolve',{id:episode ? episode.id : state.detail.item.id,series:episode ? state.detail.item.id : '',trackIndex:state.trackIndex,audio:state.audioIndex,offset:state.offset});
    if (request !== playbackRequest) return;
    state.duration = Number(stream.duration) || 0;
    state.remux=!!stream.remux;state.offset=stream.offset||0;state.qualities=stream.qualities||[];state.trackIndex=stream.trackIndex||0;state.audios=stream.audios||[];state.audioIndex=stream.audioIndex||0;
    $('seek').disabled=false;$('seek').max=state.duration;$('seek').value=state.offset;
    $('audio').hidden=false;$('audio').disabled=state.audios.length<2;audioLabel();qualityLabel();
    $('time').textContent=format(state.offset)+' / '+format(state.duration);
    state.tracks = stream.subtitles || []; $('subtitles').disabled = !state.tracks.length;
    $('subtitles').textContent = state.tracks.length ? 'Subtítulos: no' : 'Sin subtítulos';
    if (stream.hls && window.Hls && Hls.isSupported()) {
      const hls = state.hls = new Hls({startPosition:selection.offset||0,maxBufferLength:30,maxMaxBufferLength:60,backBufferLength:30});
      hls.on(Hls.Events.ERROR,(_,data) => { if (data.fatal) { $('player-message').textContent = 'No se pudo reproducir esta fuente. Puedes reintentarlo.'; $('retry').hidden=false;showControls(); } });
      hls.on(Hls.Events.MANIFEST_PARSED,() => startVideo());
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED,() => { $('audio').disabled = hls.audioTracks.length < 2; audioLabel(); });
      hls.loadSource(stream.url); hls.attachMedia(video);
    } else { video.src = stream.url; startVideo(); }
    if(subtitleLanguage){const index=state.tracks.findIndex(t=>t.lang===subtitleLanguage);if(index>=0)subtitle(index);}
    if(selection.control)$(selection.control).focus();
  } catch (err) { if (request === playbackRequest) { $('player-message').textContent = messages[err.message] || 'No se pudo abrir el vídeo (' + err.message + ').'; $('retry').hidden=false;showControls(); } }
}
function startVideo() { video.play().catch(() => { $('player-message').textContent = 'Pulsa Reproducir para comenzar.'; $('toggle-play').textContent = 'Reproducir'; showControls(); }); }
function nextEpisode() {
  if (!state.episode) return null;
  return state.detail.episodes[state.detail.episodes.findIndex(e => e.id === state.episode.id) + 1] || null;
}
function showControls() {
  $('player').classList.remove('controls-hidden'); clearTimeout(hideTimer);
  if (state.screen === 'player' && !video.paused) hideTimer = setTimeout(() => $('player').classList.add('controls-hidden'),5000);
}
function audioLabel() {
  const h = state.hls, track = h && h.audioTracks[h.audioTrack];
  $('audio').textContent = 'Audio: ' + (state.remux?state.audios[state.audioIndex]?.label||'principal':track && (track.name || track.lang) || 'principal');
}
function qualityLabel() {
  $('quality').textContent='Calidad: '+(state.qualities[state.trackIndex]?.label||'Original');
  $('quality').disabled=state.qualities.length<2;
  $('quality').title=state.qualities.length<2?'Única calidad disponible para este vídeo':'';
}
function subtitle(index) {
  if (loadedTrack) { loadedTrack.remove(); loadedTrack = null; }
  $('captions').textContent = ''; state.sub = Number.isInteger(index)?index:(state.sub + 2) % (state.tracks.length + 1) - 1;
  const sub = state.tracks[state.sub]; $('subtitles').textContent = sub ? 'Subtítulos: ' + sub.lang : 'Subtítulos: no';
  if (!sub) return;
  const track = loadedTrack = document.createElement('track'); track.kind = 'subtitles'; track.src = sub.url; track.srclang = sub.lang || 'es';
  track.addEventListener('load',() => { for(const cue of Array.from(track.track.cues||[])){if(cue.endTime<=state.offset)track.track.removeCue(cue);else{cue.startTime=Math.max(0,cue.startTime-state.offset);cue.endTime-=state.offset;}}track.track.mode = 'hidden'; });
  track.addEventListener('error',() => { $('player-message').textContent = 'No se pudieron cargar los subtítulos.'; showControls(); });
  track.addEventListener('cuechange',() => { $('captions').textContent = Array.from(track.track.activeCues || []).map(c => c.text.replace(/<[^>]*>/g,'')).join('\n'); });
  video.append(track); track.track.mode = 'hidden';
}
function back() {
  ++state.request;
  if (state.screen === 'player') {
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    cleanup(); renderDetail(); return;
  }
  if (state.screen === 'detail') {
    if (state.history.length) { state.detail = state.history.pop(); renderDetail(); }
    else { show('catalog'); state.focus?.focus(); }
  }
}
function seekEnd() { return video.seekable.length ? video.seekable.end(video.seekable.length - 1) : Number.isFinite(video.duration) ? video.duration : 0; }
function position(){return (state.offset||0)+video.currentTime;}
function seekTo(target) {
  const end=state.duration||seekEnd();if(!(end>0))return;
  target=Math.max(0,Math.min(end-.1,target));
  if(state.remux){
    const local=target-state.offset;
    for(let i=0;i<video.buffered.length;i++)if(local>=video.buffered.start(i)&&local<video.buffered.end(i)){video.currentTime=local;return;}
    play(state.episode,{offset:target,trackIndex:state.trackIndex,audio:state.audioIndex,keep:true});
  } else video.currentTime=target;
}
function seek(delta) { seekTo(position()+delta); }
function format(t) { if (!Number.isFinite(t)) return '0:00'; return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2,'0'); }
$('search-form').addEventListener('submit',e => { e.preventDefault(); state.query = $('query').value.trim(); catalog(); });
$('nav-search').addEventListener('click',() => { show('catalog'); $('search-form').hidden=false;$('query').focus(); });
$('featured-open').addEventListener('click',() => { if (state.featured) { state.focus = $('featured-open'); state.history = []; openDetail(state.featured.id); } });
$('featured-play').addEventListener('click',async()=>{
  if(!state.featured)return;
  const id=state.featured.id;state.focus=$('featured-play');state.history=[];
  await openDetail(id);
  if(state.screen==='detail'&&state.detail.item.id===id&&(state.detail.episodes.length||state.detail.item.type!=='teleplay'))await play(state.detail.episodes[0]||null);
});
$('featured-art').addEventListener('error',() => { $('featured-art').hidden = true; });
$('detail-art').addEventListener('error',()=>{$('detail-art').hidden=true;});
document.querySelectorAll('[data-root]').forEach(b => b.addEventListener('click',() => { state.root = b.dataset.root; state.query = ''; $('query').value = ''; $('search-form').hidden=true;catalog(); }));
$('more').addEventListener('click',() => { state.page++; catalog(true); });
$('watch').addEventListener('click',() => play());
$('back-detail').addEventListener('click',back); $('back-player').addEventListener('click',back);
$('toggle-play').addEventListener('click',() => video.paused ? startVideo() : video.pause());
$('rewind').addEventListener('click',() => seek(-15)); $('forward').addEventListener('click',() => seek(15));
$('next').addEventListener('click',() => { const ep = nextEpisode(); if (ep) play(ep); });
$('subtitles').addEventListener('click',()=>subtitle());
$('audio').addEventListener('click',() => { if(state.remux&&state.audios.length>1)play(state.episode,{offset:position(),trackIndex:state.trackIndex,audio:(state.audioIndex+1)%state.audios.length,keep:true,control:'audio'});else if (state.hls) { state.hls.audioTrack = (state.hls.audioTrack + 1) % state.hls.audioTracks.length; audioLabel(); } });
$('quality').addEventListener('click',()=>play(state.episode,{offset:position(),trackIndex:(state.trackIndex+1)%state.qualities.length,audio:0,keep:true,control:'quality'}));
$('retry').addEventListener('click',()=>play(state.episode,{offset:position(),trackIndex:state.trackIndex,audio:state.audioIndex,keep:true}));
$('fullscreen').addEventListener('click',() => { const fn = $('player').requestFullscreen; if (fn) fn.call($('player')).catch(() => { $('player-message').textContent = 'Oculta la barra del navegador para usar toda la pantalla.'; }); showControls(); });
$('seek').addEventListener('change',() => { seekTo(Number($('seek').value)); showControls(); });
video.addEventListener('timeupdate',() => { $('time').textContent = format(position()) + ' / ' + format(state.duration || video.duration); $('seek').max = state.duration||seekEnd(); if (document.activeElement !== $('seek')) $('seek').value = position(); });
video.addEventListener('playing',() => { $('player-message').textContent = ''; $('toggle-play').textContent = 'Pausa'; showControls(); });
video.addEventListener('pause',() => { $('toggle-play').textContent = 'Reproducir'; showControls(); });
video.addEventListener('error',() => { if (video.getAttribute('src')) { $('player-message').textContent = 'No se pudo reproducir el vídeo. Puedes reintentarlo.'; $('retry').hidden=false;showControls(); } });
video.addEventListener('ended',() => {
  const interrupted=state.remux&&state.duration-position()>10;
  $('player-message').textContent=interrupted?'Se interrumpió la fuente. Puedes reintentar desde aquí.':nextEpisode()?'Episodio terminado. Puedes abrir el siguiente.':'Reproducción terminada.';
  $('retry').hidden=!interrupted;showControls();
});
$('stage').addEventListener('pointermove',showControls); $('stage').addEventListener('click',showControls);
document.addEventListener('keydown',e => {
  const key = e.keyCode;
  if ([8,27,461,10009].includes(key) && !['INPUT','TEXTAREA'].includes(e.target.tagName)) { e.preventDefault(); back(); return; }
  if (state.screen === 'player') {
    if ($('player').classList.contains('controls-hidden')) { e.preventDefault(); showControls(); $('toggle-play').focus(); return; }
    showControls();
    if ([415,19,10252].includes(key)) { e.preventDefault(); video.paused ? startVideo() : video.pause(); return; }
  }
  if (![37,38,39,40].includes(key)) return;
  if (e.target.tagName === 'INPUT' && ([37,39].includes(key) || e.target.type === 'range')) return;
  const elements = Array.from(document.querySelectorAll('button:not(:disabled), input, a')).filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const here = document.activeElement.getBoundingClientRect(), hx = here.x + here.width / 2, hy = here.y + here.height / 2;
  let best, score = Infinity;
  for (const el of elements) {
    if (el === document.activeElement) continue;
    const r = el.getBoundingClientRect(), dx = r.x + r.width / 2 - hx, dy = r.y + r.height / 2 - hy;
    const along = key === 37 ? -dx : key === 39 ? dx : key === 38 ? -dy : dy;
    const across = [37,39].includes(key) ? Math.abs(dy) : Math.abs(dx);
    if (along > 1 && along + across * 3 < score) { score = along + across * 3; best = el; }
  }
  if (best) { e.preventDefault(); best.focus(); best.scrollIntoView({block:'nearest',inline:'nearest'}); }
});
async function boot() {
  try {
    if(state.screen==='player' && (launch.has('access') || launch.has('item'))) cleanup();
    launch.delete('access');
    const status = await api('status'); state.demo = status.demo;
    $('disk').textContent = Number.isFinite(status.freeBytes) ? Math.floor(status.freeBytes / 1073741824) + ' GB libres en Raspberry' : '';
    if(launch.has('item')) {
      const id=launch.get('item'), episode=launch.get('episode'); launch.delete('item'); launch.delete('episode');
      show('catalog'); await openDetail(id);
      if(state.screen==='detail' && episode) {
        const selected=state.detail.episodes.find(e=>e.id===episode); if(selected) await play(selected);
      }
    } else await catalog();
  }
  catch (err) { error(err); }
}
window.addEventListener('hashchange',()=>{launch=readLaunch();boot();});
boot();
