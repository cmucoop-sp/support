var RECV_BRANCH = window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.fromUrl() : 'center';
if (window.CMUCOOP_BRANCH) window.CMUCOOP_BRANCH.set(RECV_BRANCH, false);
var _recvTopics = window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.topics(RECV_BRANCH) : {
  file: 'cmucoop/audio/control/signal_key_v1',
  speech: 'cmucoop/audio/control/staff_speech_v1',
  music: 'cmucoop/audio/control/music_v1'
};
var topicFile = _recvTopics.file;
var topicSpeech = _recvTopics.speech;
var topicMusic = _recvTopics.music;
if (RECV_BRANCH === 's1') {
  var _h1 = document.querySelector('.appbar h1');
  if (_h1) _h1.textContent = 'ระบบรับสัญญาณเสียงประกาศ · S1';
  document.title = 'ระบบรับสัญญาณเสียงประกาศ · S1';
}
var SOUND_LISTS = ['buttons', 'timed', 'staff', 'locations', 'cashiers', 'notices'];
var CFGD = null, AU = {}, loadedCount = 0, totalCount = 0;
var audioUnlocked = false, isPlayingBusy = false, lastPlayedTimeStr = '';
var $ = function (s) { return document.querySelector(s); };
function pad(n) { return String(n).padStart(2, '0'); }
function sleep(sec) { return new Promise(function (r) { setTimeout(r, sec * 1000); }); }

/* ---------- สถานะ ON / OFF / ERROR ---------- */
var st = { cfgOk: false, cfgErr: false, mqtt: false, mqttErr: false, playing: 0 };
function render() {
  var box = $('#state'), k = 'off', t = 'OFF', desc = 'ปิด (OFF)';
  if (st.cfgErr || st.mqttErr) { k = 'error'; t = 'ERROR'; desc = 'เกิดข้อผิดพลาด (ERROR)'; }
  else if (st.cfgOk && st.mqtt) { k = 'on'; t = 'ON'; desc = st.playing > 0 ? 'เปิดใช้งาน กำลังเล่นเสียงประกาศ (ON)' : 'เปิดใช้งาน พร้อมรับสัญญาณ (ON)'; }
  box.className = 'state ' + k + (k === 'on' && st.playing > 0 ? ' playing' : '');
  $('#stateText').textContent = t;
  box.setAttribute('aria-label', 'สถานะระบบรับสัญญาณ: ' + desc);
}
function setStatus(type, state) {
  var was = !!st['p' + type], now = state === 'playing';
  st.playing = Math.max(0, st.playing + (now ? (was ? 0 : 1) : (was ? -1 : 0)));
  st['p' + type] = now;
  render();
}
var failCount = 0, lastCheck = null;
function showLoad() {
  var t = totalCount ? (loadedCount < totalCount ? 'กำลังโหลดเสียง ' + loadedCount + '/' + totalCount : 'โหลดเสียงครบ ' + loadedCount + '/' + totalCount) : (CFGD ? 'ไม่มีไฟล์เสียง' : 'กำลังโหลดการตั้งค่า…');
  if (failCount) t += ' (โหลดไม่สำเร็จ ' + failCount + ')';
  if (lastCheck) t += ' · ตรวจอัพเดตล่าสุด ' + pad(lastCheck.getHours()) + ':' + pad(lastCheck.getMinutes());
  $('#loadInfo').textContent = t;
}
/* ---------- ระบบกันพับจอตัด (Silent Audio Keep-Alive + MediaSession + WakeLock + Notification) ---------- */
var keepAliveAudio = null, keepAliveActive = false, wakeLockSentinel = null;
var NOTIFY_KEY = 'cmucoop_recv_notify_' + RECV_BRANCH;
var notifyEnabled = false;
try { notifyEnabled = localStorage.getItem(NOTIFY_KEY) !== '0'; } catch (_) { notifyEnabled = true; }

function buildSilentWavUrl() {
  /* สร้างคลื่นความถี่ต่ำมาก (20Hz) ระดับเบามากจนหูคนไม่ได้ยิน แต่ Chrome นับว่าเป็นแท็บที่เล่นเสียงอยู่จริง จึงไม่หยุดแท็บตอนพับจอ */
  var sampleRate = 8000, numSamples = 8000;
  var buf = new ArrayBuffer(44 + numSamples * 2);
  var view = new DataView(buf);
  function ws(o, s) { for (var i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); }
  ws(0, 'RIFF'); view.setUint32(4, 36 + numSamples * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ws(36, 'data'); view.setUint32(40, numSamples * 2, true);
  for (var i = 0; i < numSamples; i++) {
    var s = Math.round(Math.sin((2 * Math.PI * 20 * i) / sampleRate) * 28);
    view.setInt16(44 + i * 2, s, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
/* ถือ Web Lock ค้างไว้เพื่อป้องกัน Chrome แช่แข็ง (Freeze/Discard) แท็บนี้เมื่อพับหน้าจอ */
if (navigator.locks && typeof navigator.locks.request === 'function') {
  try {
    navigator.locks.request('cmucoop-receiver-active-' + RECV_BRANCH, function () {
      return new Promise(function () {});
    }).catch(function () {});
  } catch (_) {}
}

function updateKeepAliveUi() {
  var btn = $('#keepAliveBtn'), txt = $('#keepAliveText');
  if (!btn || !txt) return;
  btn.classList.toggle('is-on', keepAliveActive);
  btn.classList.toggle('is-warn', !keepAliveActive);
  txt.textContent = 'ทำงานต่อเนื่อง';
  btn.title = keepAliveActive ? 'ทำงานต่อเนื่อง: เปิดอยู่ (กันพับจอตัด)' : 'แตะเพื่อเปิดโหมดทำงานต่อเนื่อง';
}

function startSilentKeepAlive() {
  if (keepAliveActive && keepAliveAudio && !keepAliveAudio.paused) return;
  try {
    if (!keepAliveAudio) {
      keepAliveAudio = new Audio(buildSilentWavUrl());
      keepAliveAudio.loop = true;
      keepAliveAudio.volume = 0.04;
      keepAliveAudio.setAttribute('playsinline', '');
      keepAliveAudio.addEventListener('pause', function () {
        if (keepAliveActive) {
          keepAliveAudio.play().catch(function () { keepAliveActive = false; updateKeepAliveUi(); });
        }
      });
    }
    var p = keepAliveAudio.play();
    if (p && p.then) {
      p.then(function () {
        keepAliveActive = true;
        audioUnlocked = true;
        updateKeepAliveUi();
        if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: 'ระบบรับสัญญาณเสียงประกาศ',
              artist: 'CMUCOOP (' + (RECV_BRANCH === 's1' ? 'S1' : 'Center') + ')',
              artwork: [{ src: 'assets/images/logo.png', sizes: '192x192', type: 'image/png' }]
            });
            navigator.mediaSession.playbackState = 'playing';
          } catch (_) {}
        }
      }).catch(function () {
        keepAliveActive = false;
        updateKeepAliveUi();
      });
    }
  } catch (_) {}
}

function requestWakeLock() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  navigator.wakeLock.request('screen').then(function (s) {
    wakeLockSentinel = s;
    s.addEventListener('release', function () { wakeLockSentinel = null; });
  }).catch(function () {});
}

function updateNotifyUi() {
  var btn = $('#notifyToggleBtn'), txt = $('#notifyToggleText');
  if (!btn || !txt) return;
  if (typeof Notification === 'undefined') {
    btn.classList.remove('is-on', 'is-warn');
    txt.textContent = 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน';
    btn.disabled = true;
    return;
  }
  var perm = Notification.permission;
  if (perm === 'denied') {
    btn.classList.remove('is-on');
    btn.classList.add('is-warn');
    txt.textContent = 'การแจ้งเตือนถูกบล็อก (เปิดในตั้งค่าเว็บ)';
  } else if (perm === 'granted' && notifyEnabled) {
    btn.classList.add('is-on');
    btn.classList.remove('is-warn');
    txt.textContent = 'แจ้งเตือนเสียงประกาศ: เปิดอยู่';
  } else {
    btn.classList.remove('is-on', 'is-warn');
    txt.textContent = 'เปิดแจ้งเตือนเสียงประกาศ';
  }
}

function showAnnouncementNotification(title, body) {
  if (!notifyEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  var br = RECV_BRANCH === 's1' ? 'S1' : 'Center';
  var fullTitle = 'เสียงประกาศ CMUCOOP (' + br + ')';
  var fullBody = body ? (title ? title + ' · ' + body : body) : (title || 'กำลังเล่นเสียงประกาศ');
  var opts = {
    body: fullBody,
    icon: 'assets/images/logo.png',
    badge: 'assets/images/logo.png',
    tag: 'cmucoop-ann-' + RECV_BRANCH,
    renotify: true,
    silent: true
  };
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.ready.then(function (reg) {
      if (reg && reg.showNotification) return reg.showNotification(fullTitle, opts);
      new Notification(fullTitle, opts);
    }).catch(function () {
      try { new Notification(fullTitle, opts); } catch (_) {}
    });
  } else {
    try {
      var n = new Notification(fullTitle, opts);
      n.onclick = function () { try { window.focus(); } catch (_) {} n.close(); };
      setTimeout(function () { try { n.close(); } catch (_) {} }, 12000);
    } catch (_) {}
  }
}

function enableAudioContext() {
  startSilentKeepAlive();
  requestWakeLock();
  if (audioUnlocked) return;
  audioUnlocked = true;
}
['click', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, enableAudioContext); });
if ($('#keepAliveBtn')) {
  $('#keepAliveBtn').addEventListener('click', function () {
    startSilentKeepAlive();
    requestWakeLock();
  });
}
if ($('#notifyToggleBtn')) {
  $('#notifyToggleBtn').addEventListener('click', function () {
    startSilentKeepAlive();
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      notifyEnabled = !notifyEnabled;
      try { localStorage.setItem(NOTIFY_KEY, notifyEnabled ? '1' : '0'); } catch (_) {}
      updateNotifyUi();
      if (notifyEnabled) showAnnouncementNotification('เปิดการแจ้งเตือนแล้ว', 'ระบบจะแจ้งเตือนทุกครั้งที่มีเสียงประกาศ');
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(function (perm) {
        if (perm === 'granted') {
          notifyEnabled = true;
          try { localStorage.setItem(NOTIFY_KEY, '1'); } catch (_) {}
          showAnnouncementNotification('เปิดการแจ้งเตือนแล้ว', 'ระบบจะแจ้งเตือนทุกครั้งที่มีเสียงประกาศ');
        }
        updateNotifyUi();
      }).catch(function () { updateNotifyUi(); });
    } else {
      updateNotifyUi();
    }
  });
}
updateNotifyUi();
updateKeepAliveUi();
startSilentKeepAlive();
requestWakeLock();
render();

/* ---------- โหลดไฟล์เสียงจาก Google Drive (ผ่านสคริปต์) แล้วเก็บไว้ในหน่วยความจำ ---------- */
function getAudio(id) {
  if (!id) return Promise.resolve(null);
  if (!AU[id]) {
    AU[id] = new Promise(function (res) {
      google.script.run
        .withSuccessHandler(function (d) { loadedCount++; showLoad(); res(d); })
        .withFailureHandler(function () { delete AU[id]; failCount++; showLoad(); res(null); })
        .getSoundAudio(id);
    });
  }
  return AU[id];
}
function allIds() {
  var ids = [];
  SOUND_LISTS.forEach(function (k) {
    (CFGD[k] || []).forEach(function (x) { if (x.id && ids.indexOf(x.id) < 0) ids.push(x.id); });
  });
  if (CFGD.intro) ids.push(CFGD.intro);
  if (CFGD.outro) ids.push(CFGD.outro);
  return ids;
}
function preload() {
  failCount = 0; var ids = allIds().filter(function (id) { return !AU[id]; }), i = 0;
  totalCount = loadedCount + ids.length; showLoad();
  function worker() { if (i >= ids.length) return Promise.resolve(); return getAudio(ids[i++]).then(worker); }
  worker(); worker();
}
function loadCfg(first) {
  google.script.run
    .withSuccessHandler(function (c) {
      if (first || !CFGD || c.ver !== CFGD.ver) { CFGD = c; preload(); } else if (failCount > 0) { preload(); }
      lastCheck = new Date(); st.cfgOk = true; st.cfgErr = false; render(); showLoad();
    })
    .withFailureHandler(function () {
      if (first || !CFGD) { st.cfgErr = true; render(); }
    })
    .getSoundPublic();
}
function findItem(code) {
  var all = (CFGD ? CFGD.buttons.concat(CFGD.timed) : []);
  for (var i = 0; i < all.length; i++) if (all[i].code === code) return all[i];
  return null;
}
function idOf(list, code) {
  var a = (CFGD && CFGD[list]) || [];
  for (var i = 0; i < a.length; i++) if (a[i].code === code) return a[i].id;
  return '';
}

/* ---------- ระบบเพลงจากคิว ---------- */
var ANN_VOL = 100;                                           // ความดังเสียงประกาศ (ตั้งจากหน้าขอเพลง แยกจากเพลง)
var MUS = { cmdSeq: 0, userPaused: false, vol: 70, cur: null, yt: null, ytReady: false, ytWant: null, au: null, held: 0, next: null, calling: false, adMuted: false, adSince: 0 };
window.onYouTubeIframeAPIReady = function () {
  MUS.ytReady = true;
  if (MUS.ytWant) { var w = MUS.ytWant; MUS.ytWant = null; musicStart(w); }
};
var ytTag = document.createElement('script'); ytTag.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(ytTag);

function musicSubText() {
  var c = MUS.cur; if (!c) return '';
  var t = 'ขอโดย ' + c.by;
  if (c.kind === 'ytlist' && MUS.yt && MUS.yt.getPlaylist) {
    try { var l = MUS.yt.getPlaylist() || [], i = MUS.yt.getPlaylistIndex(); if (l.length && i >= 0) t += ' · เพลงที่ ' + (i + 1) + '/' + l.length; } catch (e) {}
  }
  return t;
}
function musicYtLast() {                                     // จบเพลงสุดท้ายของเพลย์ลิสต์ (หรือเป็นวิดีโอเดี่ยว) หรือไม่
  if (!MUS.cur || MUS.cur.kind !== 'ytlist') return true;
  try { var l = MUS.yt.getPlaylist() || [], i = MUS.yt.getPlaylistIndex(); return !l.length || i >= l.length - 1; } catch (e) { return true; }
}
function musicApplyVol() {                                  // ความดังเพลงแยกจากเสียงประกาศ
  if (MUS.au) MUS.au.volume = MUS.vol / 100;
  if (MUS.yt && MUS.yt.setVolume) {
    try { if (MUS.adMuted) MUS.yt.mute(); else { MUS.yt.unMute(); MUS.yt.setVolume(MUS.vol); } } catch (e) {}
  }
}

/* ---------- ปิดเสียงตอน YouTube เล่นโฆษณา ---------- */
var AD_MAX_MS = 180000, AD_UNKNOWN_MS = 5000;
function expectedVideoId() {
  if (!MUS.cur) return '';
  if (MUS.cur.kind === 'yt') return MUS.cur.ref;
  try { var l = MUS.yt.getPlaylist() || [], i = MUS.yt.getPlaylistIndex(); return (l[i] || ''); } catch (e) { return ''; }
}
function setAdMute(on) {
  if (on === MUS.adMuted) return;
  MUS.adMuted = on;
  if (on) MUS.adSince = Date.now();
  musicApplyVol();
  if (MUS.cur && !MUS.held) $('#musicSub').textContent = on ? ' มีโฆษณา ปิดเสียงชั่วคราว' : musicSubText();
}
function adCheck() {
  if (!MUS.cur || !/^yt/.test(MUS.cur.kind) || !MUS.yt || !MUS.yt.getVideoData || MUS.held) return;
  var vid = '', exp = expectedVideoId(), ad;
  try { vid = (MUS.yt.getVideoData() || {}).video_id || ''; } catch (e) { return; }
  if (exp && vid) ad = vid !== exp;
  else ad = MUS.adMuted && (Date.now() - MUS.adSince) < AD_UNKNOWN_MS;
  if (ad && MUS.adMuted && (Date.now() - MUS.adSince) > AD_MAX_MS) ad = false;
  setAdMute(ad);
}
setInterval(adCheck, 400);
function musicStopMedia() {
  if (MUS.au) { MUS.au.onended = MUS.au.onerror = null; try { MUS.au.pause(); } catch (e) {} MUS.au = null; }
  if (MUS.yt && MUS.yt.stopVideo) { try { MUS.yt.stopVideo(); } catch (e) {} }
}
function musicStart(item) {
  musicStopMedia();
  MUS.cur = item;
  $('#musicBox').classList.remove('hidden');
  $('#musicTitle').textContent = ' ' + item.title;
  $('#musicSub').textContent = musicSubText();
  var isYt = item.kind === 'yt' || item.kind === 'ytlist';
  $('#musicWrap').classList.toggle('hidden', !isYt);
  if (isYt) {
    var list = item.kind === 'ytlist';
    if (!MUS.ytReady) { MUS.ytWant = item; return; }
    MUS.adMuted = true; MUS.adSince = Date.now();
    if (MUS.yt && MUS.yt.loadVideoById) {
      if (list) MUS.yt.loadPlaylist({ listType: 'playlist', list: item.ref, index: 0 });
      else MUS.yt.loadVideoById(item.ref);
      musicApplyVol(); return;
    }
    var pv = { autoplay: 1, playsinline: 1, rel: 0 }, cfg = { width: '100%', height: '100%', playerVars: pv, events: {
      onReady: function (e) { musicApplyVol(); if (MUS.held || MUS.userPaused) e.target.pauseVideo(); else e.target.playVideo(); },
      onStateChange: function (e) {
        if (e.data === 0) { if (musicYtLast()) musicEnd(true); }
        else if (e.data === 1) { adCheck(); if (!MUS.held && !MUS.adMuted) $('#musicSub').textContent = musicSubText(); }
      },
      onError: function () { if (musicYtLast()) musicEnd(MUS.cur && MUS.cur.kind === 'ytlist'); else { try { MUS.yt.nextVideo(); } catch (e) { musicEnd(false); } } }
    } };
    if (list) { pv.listType = 'playlist'; pv.list = item.ref; } else cfg.videoId = item.ref;
    MUS.yt = new YT.Player('ytPlayer', cfg);
  } else {
    MUS.adMuted = false;
    var a = new Audio(item.ref); MUS.au = a; a.volume = MUS.vol / 100;
    a.onended = function () { musicEnd(true); };
    a.onerror = function () { musicEnd(false); };
    if (MUS.userPaused) return;
    a.play().catch(function (err) {
      if (err && err.name === 'NotAllowedError') {
        $('#musicSub').textContent = 'แตะหน้าจอเพื่อเริ่มเล่นเพลง';
        document.addEventListener('click', function once() { document.removeEventListener('click', once); if (MUS.au === a && !MUS.held) a.play(); });
      } else musicEnd(false);
    });
  }
}
function musicEnd(ok) {
  var c = MUS.cur; if (!c) return;
  MUS.cur = null; MUS.userPaused = false; musicStopMedia();
  google.script.run.withSuccessHandler(musicTick).withFailureHandler(musicTick).musicTvEnd(c.id, !!ok);
}
function musicHold() {
  MUS.held++;
  if (MUS.held !== 1) return;
  if (MUS.au) MUS.au.pause();
  if (MUS.cur && /^yt/.test(MUS.cur.kind) && MUS.yt && MUS.yt.pauseVideo) MUS.yt.pauseVideo();
  if (MUS.cur) $('#musicSub').textContent = ' หยุดชั่วคราวระหว่างประกาศ';
}
function musicRelease() {
  MUS.held = Math.max(0, MUS.held - 1);
  if (MUS.held) return;
  if (MUS.next) { var n = MUS.next; MUS.next = null; musicStart(n); return; }
  if (!MUS.cur) return;
  if (MUS.userPaused) { $('#musicSub').textContent = ' หยุดเพลงโดยผู้ดูแล'; return; }
  $('#musicSub').textContent = musicSubText();
  if (MUS.au) MUS.au.play().catch(function () {});
  if (/^yt/.test(MUS.cur.kind) && MUS.yt && MUS.yt.playVideo) MUS.yt.playVideo();
}
function musicApplyPause(p) {
  p = !!p; if (p === MUS.userPaused) return;
  MUS.userPaused = p;
  if (!MUS.cur) return;
  if (p) {
    if (MUS.au) MUS.au.pause();
    if (/^yt/.test(MUS.cur.kind) && MUS.yt && MUS.yt.pauseVideo) { try { MUS.yt.pauseVideo(); } catch (e) {} }
    if (!MUS.held) $('#musicSub').textContent = ' หยุดเพลงโดยผู้ดูแล';
  } else if (!MUS.held) {
    $('#musicSub').textContent = musicSubText();
    if (MUS.au) MUS.au.play().catch(function () {});
    if (/^yt/.test(MUS.cur.kind) && MUS.yt && MUS.yt.playVideo) { try { MUS.yt.playVideo(); } catch (e) {} }
  }
}
function musicProg() {
  var c = MUS.cur; if (!c) return {};
  try {
    if (MUS.au) return { pos: MUS.au.currentTime || 0, dur: isFinite(MUS.au.duration) ? MUS.au.duration : 0, mv: !MUS.au.paused && !MUS.au.ended };
    if (/^yt/.test(c.kind) && MUS.yt && MUS.yt.getCurrentTime) {
      if (MUS.adMuted) return {};
      var o = { pos: MUS.yt.getCurrentTime() || 0, dur: MUS.yt.getDuration() || 0, mv: MUS.yt.getPlayerState() === 1 };
      if (c.kind === 'ytlist') { var l = MUS.yt.getPlaylist() || []; if (l.length > 1) { o.idx = MUS.yt.getPlaylistIndex() + 1; o.n = l.length; } }
      return o;
    }
  } catch (e) {}
  return {};
}
function musicNextTrack() {
  if (!MUS.cur || MUS.cur.kind !== 'ytlist' || !MUS.yt) return;
  if (musicYtLast()) { musicEnd(true); return; }
  try { MUS.adMuted = true; MUS.adSince = Date.now(); musicApplyVol(); MUS.yt.nextVideo(); } catch (e) { musicEnd(false); return; }
  if (MUS.userPaused || MUS.held) setTimeout(function () { try { MUS.yt.pauseVideo(); } catch (e) {} }, 400);
}
function musicApply(r) {
  if (r && r.avol != null) ANN_VOL = Math.max(10, Math.min(100, Number(r.avol) || 100));
  if (r && r.vol != null && Number(r.vol) !== MUS.vol) { MUS.vol = Math.max(0, Math.min(100, Number(r.vol))); musicApplyVol(); }
  if (!r || r.action === 'keep') return;
  if (r.action === 'idle') {
    MUS.next = null; MUS.userPaused = false;
    if (MUS.cur) { MUS.cur = null; musicStopMedia(); }
    $('#musicBox').classList.add('hidden');
    return;
  }
  if (r.action === 'play') { MUS.userPaused = !!r.paused; if (MUS.held > 0) MUS.next = r.item; else musicStart(r.item); return; }
  if (r.cmd && r.cmd.cmd === 'nexttrack' && r.cmd.seq > MUS.cmdSeq) { MUS.cmdSeq = r.cmd.seq; musicNextTrack(); return; }
  musicApplyPause(r.paused);
}
var lastPing = 0;
function musicTick() {
  if (MUS.held > 0) {
    if (Date.now() - lastPing > 20000) { lastPing = Date.now(); try { google.script.run.withFailureHandler(function () {}).musicTvPing(); } catch (e) {} }
    return;
  }
  if (MUS.calling) return;
  MUS.calling = true;
  var pg = musicProg();
  google.script.run
    .withSuccessHandler(function (r) { MUS.calling = false; musicApply(r); })
    .withFailureHandler(function () { MUS.calling = false; })
    .musicTvTick(MUS.cur ? MUS.cur.id : '', pg.pos, pg.dur, pg.mv, pg.idx, pg.n);
}
setInterval(musicTick, 5000); musicTick();

/* ---------- เล่นเสียง ---------- */
function playId(id) {
  return getAudio(id).then(function (d) {
    return new Promise(function (resolve) {
      if (!d) return resolve(false);
      var a = new Audio(d), done = false; a.volume = ANN_VOL / 100;
      function fin(ok) { if (!done) { done = true; resolve(ok); } }
      a.onended = function () { fin(true); };
      a.onerror = function () { fin(false); };
      var p = a.play();
      if (p && p.catch) p.catch(function () { fin(false); });
    });
  });
}
async function runAnnouncement(type, body) {
  if (isPlayingBusy) return;
  isPlayingBusy = true;
  musicHold();
  try { await body(); } catch (e) { console.error(e); }
  isPlayingBusy = false;
  musicRelease();
  setStatus(type, 'active');
}
function triggerAnnouncement(mainId, withIntroOutro, label, repeatCount, intervalMinutes) {
  var loops = Math.max(1, parseInt(repeatCount) || 1), delaySec = (parseInt(intervalMinutes) || 0) * 60;
  showAnnouncementNotification(label || 'เสียงประกาศ', loops > 1 ? 'เล่นซ้ำ ' + loops + ' รอบ' : 'กำลังเล่นเสียงประกาศ');
  return runAnnouncement('file', async function () {
    if (withIntroOutro) { setStatus('file', 'playing'); await playId(CFGD.intro); }
    for (var i = 1; i <= loops; i++) {
      setStatus('file', 'playing');
      await playId(mainId);
      if (i < loops && delaySec > 0) await sleep(delaySec);
    }
    if (withIntroOutro) { setStatus('file', 'playing'); await playId(CFGD.outro); }
  });
}
function triggerCashierNotice(cashier, noticeType) {
  showAnnouncementNotification('แจ้งงดรับชำระชั่วคราว', String(cashier || '') + ' · ' + String(noticeType || ''));
  return runAnnouncement('file', async function () {
    setStatus('file', 'playing');
    await playId(CFGD.intro);
    await playId(idOf('cashiers', cashier));
    await playId(idOf('notices', noticeType));
    await playId(CFGD.outro);
  });
}
function triggerStaffCall(payload) {
  showAnnouncementNotification('เรียกพนักงาน', 'รหัส ' + String(payload && payload.empCode || '') + (payload && payload.empName ? ' (' + payload.empName + ')' : '') + (payload && payload.location ? ' → ' + payload.location : ''));
  return runAnnouncement('speech', async function () {
    var emp = idOf('staff', String(payload.empCode)), loc = idOf('locations', String(payload.location));
    setStatus('speech', 'playing');
    await playId(CFGD.intro);
    for (var r = 1; r <= 2; r++) { await playId(emp); await playId(loc); }
    await playId(CFGD.outro);
  });
}

/* ---------- ตารางเวลาในตัวเครื่อง (อ่านจากชีต Sound) ---------- */
function parseHHMM(s, defMin) {
  var m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(String(s || ''));
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : defMin;
}
function todayIso(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function matchDateRule(rule, iso) {
  var dm = rule && rule.dateMode || 'forever';
  if (dm === 'dates') return Array.isArray(rule.dates) && rule.dates.indexOf(iso) >= 0;
  if (dm === 'range') {
    var f = rule.dateFrom || '', t = rule.dateTo || '';
    if (f && iso < f) return false;
    if (t && iso > t) return false;
    return !!(f || t);
  }
  return true;
}
function checkInternalSchedule() {
  if (!CFGD) return;
  var now = new Date(), h = now.getHours(), m = now.getMinutes(), cur = pad(h) + ':' + pad(m), curDate = todayIso(now);
  if (cur === lastPlayedTimeStr) return;
  var key = null, found = false, matchedRep = null, matchedLoop = 0;
  CFGD.schedule.forEach(function (s) { if (s.time === cur && matchDateRule(s, curDate)) { key = s.key; found = true; matchedLoop = parseInt(s.loopCount, 10) || 0; } });
  if (!found) {
    var list = Array.isArray(CFGD.repeats) ? CFGD.repeats : (CFGD.daytime && CFGD.daytime.on ? [CFGD.daytime] : []);
    var tm = h * 60 + m;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || !r.key || !matchDateRule(r, curDate)) continue;
      var startMin = parseHHMM(r.start, 540);
      var endMin = parseHHMM(r.end, 1140);
      var interval = Math.max(1, parseInt(r.interval, 10) || 30);
      var inRange = startMin <= endMin ? (tm >= startMin && tm <= endMin) : (tm >= startMin || tm <= endMin);
      var elapsed = tm >= startMin ? (tm - startMin) : (1440 - startMin + tm);
      if (inRange && elapsed % interval === 0) {
        key = String(r.key);
        matchedRep = r;
        matchedLoop = parseInt(r.loopCount, 10) || 0;
        break;
      }
    }
  }
  if (!key) return;
  lastPlayedTimeStr = cur;
  var it = findItem(key);
  if (!it) return;
  var loops = Math.max(1, Math.min(10, matchedLoop || parseInt(it.loopCount, 10) || 1));
  var logKind = found ? 'ตามตารางเวลา' : 'ประกาศซ้ำ (' + (matchedRep && matchedRep.start || '09:00') + '–' + (matchedRep && matchedRep.end || '19:00') + ')';
  try { google.script.run.withFailureHandler(function () {}).soundScheduleLog(cur, key, logKind + (loops > 1 ? ' · วน ' + loops + ' รอบ' : ''), isPlayingBusy); } catch (e) {}
  triggerAnnouncement(it.id, true, it.label, loops, 0);
}
/* ---------- รับสัญญาณ MQTT (สร้างการเชื่อมต่อใหม่ได้สะอาด ไม่ค้าง ERROR ตอนพับหน้าจอ) ---------- */
var client = null, mqttDownSince = 0, lastMqttActivity = Date.now(), lastMqttReset = 0;

function onMqttMessage(topic, message) {
  lastMqttActivity = Date.now();
  if (topic === topicMusic) { musicTick(); return; }
  if (!CFGD) return;
  try {
    var p = JSON.parse(message.toString());
    if (p.mode === 'cashierNotice') {
      triggerCashierNotice(p.cashier, p.noticeType);
    } else if (topic === topicFile || p.mode === 'file' || p.key) {
      var key = String(p.key), it = findItem(key), label = it ? it.label : 'รหัส ' + key;
      if (it) triggerAnnouncement(it.id, p.withIntroOutro, label, p.repeatCount || it.loopCount || 1, p.intervalMinutes || 0);
    } else if (topic === topicSpeech || p.mode === 'speech') {
      triggerStaffCall(p);
    }
  } catch (e) { console.error('Payload parse error:', e); }
}

function connectMqtt(forceNew) {
  var now = Date.now();
  if (!forceNew && client && client.connected) return;
  if (forceNew && now - lastMqttReset < 3000) return;
  lastMqttReset = now;
  if (client) {
    var old = client;
    client = null;
    try { if (old.removeAllListeners) old.removeAllListeners(); } catch (_) {}
    try { old.end(true); } catch (_) {}
  }
  st.mqtt = false;
  st.mqttErr = false;
  if (!mqttDownSince) mqttDownSince = now;
  render();
  var c = mqtt.connect('wss://broker.hivemq.com:8884/mqtt', {
    keepalive: 25,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
    clean: true
  });
  client = c;
  c.on('connect', function () {
    if (client !== c) return;
    lastMqttActivity = Date.now();
    mqttDownSince = 0;
    st.mqtt = true; st.mqttErr = false; render();
    c.subscribe(topicFile); c.subscribe(topicSpeech); c.subscribe(topicMusic);
  });
  c.on('packetsend', function () { if (client === c) lastMqttActivity = Date.now(); });
  c.on('packetreceive', function () { if (client === c) lastMqttActivity = Date.now(); });
  c.on('reconnect', function () {
    if (client !== c) return;
    st.mqttErr = false; render();
  });
  c.on('close', function () {
    if (client !== c) return;
    st.mqtt = false;
    if (!mqttDownSince) mqttDownSince = Date.now();
    render();
  });
  c.on('offline', function () {
    if (client !== c) return;
    st.mqtt = false;
    if (!mqttDownSince) mqttDownSince = Date.now();
    render();
  });
  c.on('error', function () {
    if (client !== c) return;
    /* ไม่ขึ้น ERROR ทันทีเมื่อเน็ตสะดุดหรือพับหน้าจอ ปล่อยให้ระบบต่อใหม่อัตโนมัติก่อน */
    if (!mqttDownSince) mqttDownSince = Date.now();
  });
  c.on('message', function (topic, message) {
    if (client !== c) return;
    onMqttMessage(topic, message);
  });
}

function checkMqttHealth() {
  var now = Date.now();
  if (!client || !client.connected || !st.mqtt) {
    if (!mqttDownSince) mqttDownSince = now;
    var downMs = now - mqttDownSince;
    if (downMs >= 45000 && !st.mqttErr) {
      st.mqttErr = true;
      render();
    }
    if (downMs >= 18000 && now - lastMqttReset >= 18000) {
      connectMqtt(true);
    }
  } else if (now - lastMqttActivity > 75000) {
    /* WebSocket ค้างหลังเครื่องพัก/พับจอ — รีเซ็ตการเชื่อมต่อใหม่ทันที */
    connectMqtt(true);
  }
}

/* ใช้ Web Worker จับเวลาทุก 1 วินาที เพื่อไม่ให้เบราว์เซอร์ลดความถี่ตอนพับหน้าจอ */
(function startBgTicker() {
  var started = false, tickCount = 0;
  function onTick() {
    checkInternalSchedule();
    tickCount++;
    if (tickCount % 5 === 0) { checkMqttHealth(); musicTick(); }
    if (tickCount % 60 === 0) loadCfg(false);
  }
  try {
    var wCode = 'setInterval(function(){postMessage(1);},1000);';
    var w = new Worker(URL.createObjectURL(new Blob([wCode], { type: 'application/javascript' })));
    w.onmessage = onTick;
    started = true;
  } catch (_) {}
  if (!started) setInterval(onTick, 1000);
})();

document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') {
    requestWakeLock();
    if (keepAliveActive) startSilentKeepAlive();
    var now = Date.now();
    if (!client || !client.connected || !st.mqtt || (now - lastMqttActivity > 45000)) {
      mqttDownSince = 0;
      connectMqtt(true);
    }
    if (!lastCheck || (now - lastCheck.getTime() > 45000)) {
      loadCfg(false);
    }
  }
});
window.addEventListener('online', function () {
  mqttDownSince = 0;
  connectMqtt(true);
  loadCfg(false);
});
if ($('#state')) {
  $('#state').style.cursor = 'pointer';
  $('#state').title = 'คลิกเพื่อเชื่อมต่อใหม่ทันที';
  $('#state').addEventListener('click', function () {
    startSilentKeepAlive();
    if (!st.mqtt || st.mqttErr || st.cfgErr) {
      mqttDownSince = 0;
      connectMqtt(true);
      loadCfg(false);
    }
  });
}

/* ---------- เริ่มต้น: เชื่อมต่อ MQTT และโหลดการตั้งค่า ---------- */
connectMqtt(false);
loadCfg(true);

if (window.CMUCOOP_SYNC) {
  window.CMUCOOP_SYNC.on('sound', function () { loadCfg(false); }, {
    branch: function () { return window.CMUCOOP_MEDIA_BRANCH || 'center'; },
    always: true
  });
  window.CMUCOOP_SYNC.on('music', function () { musicTick(); }, {
    branch: function () { return window.CMUCOOP_MEDIA_BRANCH || 'center'; },
    always: true
  });
}

/* ---------- PWA: ลงทะเบียน Service Worker และปุ่มติดตั้งลงเครื่อง (เหมือน YouTube ใน Chrome/Edge) ---------- */
(function initReceiverPwa() {
  var inIframe = false;
  try { inIframe = window.self !== window.top; } catch (_) { inIframe = true; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw-receiver.js').catch(function () {});
  }
  if (inIframe) return;
  var isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  if (isStandalone) return;
  var deferredPrompt = null;
  var btn = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'pwaInstallBtn';
      btn.textContent = 'ติดตั้งลงเครื่อง';
      btn.style.cssText = 'margin-top:14px;padding:8px 16px;border-radius:8px;border:1px solid #d4d4d8;background:#ffffff;color:#18181b;font:600 13px/1.2 Sarabun,sans-serif;cursor:pointer;';
      btn.addEventListener('click', async function () {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        try { await deferredPrompt.userChoice; } catch (_) {}
        deferredPrompt = null;
        if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
        btn = null;
      });
      var host = document.getElementById('loadInfo');
      if (host && host.parentNode) host.parentNode.insertBefore(btn, host.nextSibling);
    }
  });
  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    btn = null;
  });
})();
