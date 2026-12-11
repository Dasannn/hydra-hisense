'use strict';
(function () {
  var video = document.getElementById('video');
  var state = document.getElementById('state');
  var buttons = Array.prototype.slice.call(document.querySelectorAll('button'));
  var focus = 0;
  var report = {
    schema: 1, created: new Date().toISOString(), userAgent: navigator.userAgent,
    viewport: [innerWidth, innerHeight], mediaSource: typeof MediaSource !== 'undefined',
    declared: {}, tests: []
  };
  var active = null;
  ['video/mp4; codecs="avc1.4d401f, mp4a.40.2"', 'application/vnd.apple.mpegurl',
    'video/webm; codecs="vp9, opus"'].forEach(function (type) {
    report.declared[type] = video.canPlayType(type);
  });
  function update() {
    var quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
    if (active) {
      active.currentTime = video.currentTime;
      active.duration = Number.isFinite(video.duration) ? video.duration : null;
      active.size = [video.videoWidth, video.videoHeight];
      active.readyState = video.readyState;
      active.frames = quality ? quality.totalVideoFrames : null;
      active.droppedFrames = quality ? quality.droppedVideoFrames : null;
    }
    state.textContent = active ? JSON.stringify(active, null, 2) :
      'Selecciona una prueba.\n\nCompatibilidad declarada (no demuestra reproducción):\n' + JSON.stringify(report.declared, null, 2);
  }
  function event(name) {
    if (active) {
      active.events.push({event: name, time: Math.round(video.currentTime * 100) / 100});
      if (active.events.length > 100) active.events.shift();
      if (name === 'error') active.error = video.error ? video.error.code : null;
      if (name === 'ended') active.ended = true;
      if (name === 'seeked') active.seekCompleted = true;
    }
    update();
  }
  ['loadedmetadata','loadeddata','playing','pause','waiting','stalled','seeking','seeked','ended','error'].forEach(function (name) {
    video.addEventListener(name, function () { event(name); });
  });
  function play() {
    var result = video.play();
    if (result && result.catch) result.catch(function (err) {
      if (active) active.playRejected = err.name;
      update();
    });
  }
  function start(kind) {
    video.pause();
    video.removeAttribute('src');
    video.load();
    active = {kind: kind, audioConfirmed: false, seekCompleted: false, ended: false, events: []};
    report.tests.push(active);
    video.src = kind === 'MP4' ? 'test.mp4' : 'test.m3u8';
    video.volume = 0.25;
    play();
    update();
  }
  document.getElementById('mp4').onclick = function () { start('MP4'); };
  document.getElementById('hls').onclick = function () { start('HLS-native'); };
  document.getElementById('pause').onclick = function () { if (active) { if (video.paused) play(); else video.pause(); } };
  document.getElementById('seek').onclick = function () {
    if (active && Number.isFinite(video.duration)) video.currentTime = Math.min(video.currentTime + 5, video.duration - 0.2);
  };
  document.getElementById('sound').onclick = function () { if (active) { active.audioConfirmed = true; update(); } };
  document.getElementById('save').onclick = function () {
    var url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: 'application/json'}));
    var a = document.createElement('a'); a.href = url; a.download = 'vidaa-media-report.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  };
  buttons.forEach(function (button, i) { button.addEventListener('focus', function () {
    focus = i;
    button.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }); });
  document.addEventListener('keydown', function (e) {
    if ([37,38,39,40].indexOf(e.keyCode) >= 0) {
      e.preventDefault(); focus = (focus + ([37,38].indexOf(e.keyCode) >= 0 ? -1 : 1) + buttons.length) % buttons.length;
      buttons[focus].focus();
    } else if ([8,461,10009].indexOf(e.keyCode) >= 0 || e.key === 'Escape') {
      e.preventDefault(); video.pause();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) video.pause();
  });
  window.addEventListener('pagehide', function () { video.pause(); });
  window.getMediaProbeReport = function () { update(); return JSON.parse(JSON.stringify(report)); };
  setInterval(update, 500); buttons[0].focus(); update();
}());
