/* Shared branch selector & routing for Sound, TV, Banner, Receiver, and Music.
   Center uses the original URLs (tv.html, receiver.html, banner.html), KV keys, DB rows, and MQTT topics.
   S1 uses dedicated URLs (tv-s1.html, receiver-s1.html, banner-s1.html), S1:-prefixed KV keys, branch='s1' rows, and .../s1/... MQTT topics. */
(function () {
  'use strict';
  var KEY = 'cmucoop_media_branch';
  var LIST = [
    { id: 'center', label: 'Center' },
    { id: 's1', label: 'S1' }
  ];

  function norm(v) {
    return String(v == null ? '' : v).trim().toLowerCase() === 's1' ? 's1' : 'center';
  }
  function label(v) {
    return norm(v === undefined ? get() : v) === 's1' ? 'S1' : 'Center';
  }
  function fromUrl() {
    try {
      var meta = document.querySelector('meta[name="cmucoop-branch"]');
      if (meta && meta.content) return norm(meta.content);
    } catch (_) {}
    try {
      if (/-s1\.html$/i.test(location.pathname || '')) return 's1';
    } catch (_) {}
    try {
      var p = new URLSearchParams(location.search || '');
      var b = p.get('branch');
      return b ? norm(b) : 'center';
    } catch (_) {
      return 'center';
    }
  }
  function hasPageBranch() {
    try {
      var meta = document.querySelector('meta[name="cmucoop-branch"]');
      if (meta && meta.content) return true;
      if (/-s1\.html$/i.test(location.pathname || '')) return true;
      return new URLSearchParams(location.search || '').has('branch');
    } catch (_) {
      return false;
    }
  }
  function get() {
    return norm(window.CMUCOOP_MEDIA_BRANCH || 'center');
  }
  function set(b, persist) {
    var next = norm(b);
    var prev = get();
    window.CMUCOOP_MEDIA_BRANCH = next;
    if (persist !== false) {
      try { localStorage.setItem(KEY, next); } catch (_) {}
    }
    if (prev !== next && typeof window.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cmucoop:branch-change', { detail: { branch: next, prev: prev } }));
    }
    return next;
  }
  function loadSaved() {
    if (hasPageBranch()) return set(fromUrl(), false);
    var saved = 'center';
    try { saved = norm(localStorage.getItem(KEY) || 'center'); } catch (_) {}
    window.CMUCOOP_MEDIA_BRANCH = saved;
    return saved;
  }
  function url(base, branch) {
    var b = norm(branch === undefined ? get() : branch);
    var hashIdx = base.indexOf('#');
    var head = hashIdx >= 0 ? base.slice(0, hashIdx) : base;
    var hash = hashIdx >= 0 ? base.slice(hashIdx) : '';
    var qIdx = head.indexOf('?');
    var path = qIdx >= 0 ? head.slice(0, qIdx) : head;
    var query = qIdx >= 0 ? head.slice(qIdx) : '';
    // Normalize any existing -s1.html back to base page name first
    path = path.replace(/\b(tv|receiver|banner)-s1\.html$/i, '$1.html');
    if (b === 's1') {
      if (/\b(tv|receiver|banner)\.html$/i.test(path)) {
        path = path.replace(/\b(tv|receiver|banner)\.html$/i, '$1-s1.html');
      } else {
        query = query ? (query + '&branch=s1') : '?branch=s1';
      }
    }
    return path + query + hash;
  }
  function topics(branch) {
    var b = norm(branch === undefined ? get() : branch);
    if (b === 's1') {
      return {
        file: 'cmucoop/audio/control/s1/signal_key_v1',
        speech: 'cmucoop/audio/control/s1/staff_speech_v1',
        music: 'cmucoop/audio/control/s1/music_v1'
      };
    }
    return {
      file: 'cmucoop/audio/control/signal_key_v1',
      speech: 'cmucoop/audio/control/staff_speech_v1',
      music: 'cmucoop/audio/control/music_v1'
    };
  }
  function renderSwitcher(container, onChange) {
    if (!container) return null;
    container.innerHTML =
      '<span class="branch-bar-label">สาขา</span>' +
      '<div class="branch-switch" role="group" aria-label="เลือกสาขา">' +
      LIST.map(function (item) {
        return '<button type="button" data-branch="' + item.id + '" aria-pressed="false">' + item.label + '</button>';
      }).join('') +
      '</div>';
    function sync() {
      var cur = get();
      container.querySelectorAll('button[data-branch]').forEach(function (btn) {
        var on = btn.dataset.branch === cur;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    }
    container.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-branch]');
      if (!btn) return;
      var next = norm(btn.dataset.branch);
      if (next === get()) return;
      set(next, true);
      sync();
      if (typeof onChange === 'function') onChange(next);
    });
    window.addEventListener('cmucoop:branch-change', sync);
    sync();
    return { sync: sync };
  }

  window.CMUCOOP_BRANCH = {
    LIST: LIST,
    norm: norm,
    label: label,
    fromUrl: fromUrl,
    get: get,
    set: set,
    loadSaved: loadSaved,
    url: url,
    topics: topics,
    renderSwitcher: renderSwitcher
  };
})();
