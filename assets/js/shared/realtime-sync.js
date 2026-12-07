/* assets/js/shared/realtime-sync.js — ซิงก์ข้อมูลทุกหน้าแบบเรียลไทม์ผ่าน MQTT สัญญาณแจ้งเตือน (Signal-only Push) + BroadcastChannel
 * ไม่ส่งข้อมูลจริง/ความลับผ่าน MQTT — ส่งเฉพาะชื่อหมวดและสาขาเพื่อให้หน้าเว็บที่เปิดอยู่ดึงข้อมูลล่าสุดจาก Worker ทันที */
(function () {
  if (window.CMUCOOP_SYNC) return;

  var BROKER_URL = 'wss://broker.hivemq.com:8884/mqtt';
  var TOPIC_PREFIX = 'cmucoop/sync/v1/';
  var SENDER_ID = 't_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);

  var RPC_DOMAIN_MAP = {
    // ทะเบียนสินทรัพย์
    assetsCreate: 'assets',
    assetsUpdate: 'assets',
    assetsDelete: 'assets',
    assetsImport: 'assets',
    assetsSetTitle: 'assets',
    assetsUploadImagesBatch: 'assets',
    // บาร์โค้ด
    addItem: 'barcode',
    editItem: 'barcode',
    deleteItem: 'barcode',
    createCategory: 'barcode',
    renameCategory: 'barcode',
    deleteCategory: 'barcode',
    importBarcodeData: 'barcode',
    barcodeRestore: 'barcode',
    barcodeDupKeepSave: 'barcode',
    barcodePairDraftSave: 'barcode',
    confirmBarcodePairs: 'barcode',
    barcodeTempSubmit: 'barcode',
    barcodeTempDecide: 'barcode',
    setPrintFont: 'barcode',
    // สินค้าหมดอายุ
    expiryCreate: 'expiry',
    expiryUpdate: 'expiry',
    expiryDelete: 'expiry',
    expiryInspect: 'expiry',
    expirySetStatus: 'expiry',
    expiryLocationAdd: 'expiry',
    // เช็คราคาตลาด
    marketSaveState: 'market',
    // สินค้าค้างสต็อก
    stockSave: 'stock',
    stockHardSet: 'stock',
    stockClear: 'stock',
    stockRestore: 'stock',
    stockSetNames: 'stock',
    stockGroupAdd: 'stock',
    stockGroupDelete: 'stock',
    stockCtagCreate: 'stock',
    stockCtagDelete: 'stock',
    stockCtagAssign: 'stock',
    stockTagSettingsSet: 'stock',
    stockNoteSave: 'stock',
    stockNoteDelete: 'stock',
    stockAdjNote: 'stock',
    stockHistoryDelete: 'stock',
    // เพลงและคิวเพลง
    musicRequest: 'music',
    musicDecide: 'music',
    musicApproveAll: 'music',
    musicCancel: 'music',
    musicClearHistory: 'music',
    musicNextTrack: 'music',
    musicPause: 'music',
    musicSetAuto: 'music',
    musicSetMaxUser: 'music',
    musicSetVolume: 'music',
    musicTvEnd: 'music',
    // เสียงประกาศ / ตารางเวลา
    saveSound: 'sound',
    deleteSound: 'sound',
    soundImportLegacy: 'sound',
    musicSetAnnounceVolume: 'sound',
    // หน้าจอ TV และแบนเนอร์โฆษณา
    setTvConfig: 'tv',
    addBanner: 'tv',
    updateBanner: 'tv',
    deleteBanner: 'tv',
    moveBanner: 'tv',
    // การ์ดเมนูหลัก
    setCardOrder: 'portal',
    setCustomCards: 'portal',
    setCardTitles: 'portal',
    setCardSize: 'portal',
    setHiddenCards: 'portal',
    setCardNewTabs: 'portal',
    // ผู้ใช้งาน
    saveUser: 'users',
    deleteUser: 'users',
    regenUserLink: 'users',
    changePassword: 'users',
    login: 'users',
    loginByLink: 'users',
    logout: 'users',
    // ประวัติการใช้งาน
    clearActivity: 'activity',
    soundLog: 'activity'
  };

  var client = null;
  var connected = false;
  var subscribedTopics = Object.create(null);
  var publishQueue = [];
  var listeners = [];
  var seenIds = [];
  var seenSet = Object.create(null);
  var bc = null;

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel('cmucoop-sync-v1');
      bc.onmessage = function (ev) {
        if (ev && ev.data) handleSignal(ev.data);
      };
    }
  } catch (_) { bc = null; }

  function markSeen(id) {
    if (!id) return false;
    if (seenSet[id]) return true;
    seenSet[id] = 1;
    seenIds.push(id);
    if (seenIds.length > 200) {
      var old = seenIds.shift();
      delete seenSet[old];
    }
    return false;
  }

  function ensureClient() {
    if (client || typeof window.mqtt === 'undefined' || !window.mqtt.connect) return client;
    try {
      client = window.mqtt.connect(BROKER_URL, {
        reconnectPeriod: 4000,
        keepalive: 45,
        clean: true
      });
      client.on('connect', function () {
        connected = true;
        Object.keys(subscribedTopics).forEach(function (topic) {
          try { client.subscribe(topic); } catch (_) {}
        });
        while (publishQueue.length) {
          var item = publishQueue.shift();
          try { client.publish(item.topic, item.payload); } catch (_) {}
        }
      });
      client.on('close', function () { connected = false; });
      client.on('offline', function () { connected = false; });
      client.on('error', function () {});
      client.on('message', function (_topic, message) {
        try {
          var data = JSON.parse(message.toString());
          handleSignal(data);
        } catch (_) {}
      });
    } catch (_) { client = null; }
    return client;
  }

  function subscribeDomain(domain) {
    var topic = TOPIC_PREFIX + domain;
    if (subscribedTopics[topic]) return;
    subscribedTopics[topic] = true;
    var c = ensureClient();
    if (c && connected) {
      try { c.subscribe(topic); } catch (_) {}
    }
  }

  function normBranch(b) {
    var s = String(b || '').toLowerCase();
    if (s === 's1' || s === 'all') return s;
    return 'center';
  }

  function branchMatches(subBranchOpt, msgBranch) {
    if (!subBranchOpt) return true;
    var msgB = normBranch(msgBranch);
    if (msgB === 'all') return true;
    var cur = typeof subBranchOpt === 'function' ? subBranchOpt() : subBranchOpt;
    return normBranch(cur) === msgB;
  }

  function isVisibleModal(el) {
    if (!el || el.hidden) return false;
    if (el.classList && el.classList.contains('hidden')) return false;
    if (el.tagName === 'DIALOG') return !!el.open;
    var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (!cs) return false;
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
  }

  function isEditing() {
    try {
      var dialogs = document.querySelectorAll('dialog[open], .modal, .ov, .backdrop, .dlg-bg, [role="dialog"]');
      for (var i = 0; i < dialogs.length; i++) {
        if (isVisibleModal(dialogs[i])) return true;
      }
    } catch (_) {}
    return false;
  }

  function triggerListener(sub, msg) {
    sub.lastMsg = msg;
    if (!sub.always && typeof document !== 'undefined' && document.hidden) {
      sub.pendingVisibility = true;
      return;
    }
    if (sub.timer) clearTimeout(sub.timer);
    sub.timer = setTimeout(function () {
      sub.timer = null;
      runListener(sub);
    }, sub.debounce);
  }

  function runListener(sub) {
    if (!sub.always && typeof document !== 'undefined' && document.hidden) {
      sub.pendingVisibility = true;
      return;
    }
    if (typeof sub.canRefresh === 'function') {
      var ok = true;
      try { ok = !!sub.canRefresh(); } catch (_) { ok = true; }
      if (!ok) {
        if (!sub.retryTimer) {
          sub.retryTimer = setTimeout(function () {
            sub.retryTimer = null;
            runListener(sub);
          }, 2000);
        }
        return;
      }
    }
    if (sub.retryTimer) { clearTimeout(sub.retryTimer); sub.retryTimer = null; }
    sub.pendingVisibility = false;
    try { sub.handler(sub.lastMsg || { d: sub.domains[0], b: 'all', t: Date.now() }); }
    catch (e) { console.error('Realtime sync handler error:', e); }
  }

  function handleSignal(msg) {
    if (!msg || !msg.d) return;
    if (msg.s && msg.s === SENDER_ID) return;
    if (msg.id && markSeen(msg.id)) return;
    for (var i = 0; i < listeners.length; i++) {
      var sub = listeners[i];
      if (sub.domains.indexOf(msg.d) === -1) continue;
      if (!branchMatches(sub.branch, msg.b)) continue;
      triggerListener(sub, msg);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      for (var i = 0; i < listeners.length; i++) {
        if (listeners[i].pendingVisibility) {
          listeners[i].pendingVisibility = false;
          runListener(listeners[i]);
        }
      }
    });
  }

  function publish(domain, branch) {
    if (!domain) return;
    var msg = {
      id: SENDER_ID + '_' + Math.random().toString(36).slice(2, 8) + '_' + Date.now().toString(36),
      d: String(domain),
      b: normBranch(branch),
      s: SENDER_ID,
      t: Date.now()
    };
    markSeen(msg.id);
    if (bc) {
      try { bc.postMessage(msg); } catch (_) {}
    }
    var topic = TOPIC_PREFIX + msg.d;
    var payload = JSON.stringify(msg);
    var c = ensureClient();
    if (c && connected) {
      try { c.publish(topic, payload); } catch (_) {}
    } else if (c) {
      if (publishQueue.length > 24) publishQueue.shift();
      publishQueue.push({ topic: topic, payload: payload });
    }
  }

  function notifyRpc(fn, args, branch) {
    var domain = RPC_DOMAIN_MAP[fn];
    if (!domain) return;
    var b = branch || (window.CMUCOOP_MEDIA_BRANCH === 's1' ? 's1' : 'center');
    if (fn === 'saveSound') {
      var rec = args && args[1];
      if (rec && (rec.allBranches || rec.branch === 'all')) b = 'all';
    } else if (fn === 'deleteSound') {
      b = 'all';
    } else if (domain !== 'tv' && domain !== 'sound' && domain !== 'music') {
      b = 'all';
    }
    publish(domain, b);
  }

  function on(domains, handler, opts) {
    if (typeof handler !== 'function') return function () {};
    var list = Array.isArray(domains) ? domains.slice() : [domains];
    opts = opts || {};
    var sub = {
      domains: list,
      handler: handler,
      branch: opts.branch || null,
      debounce: typeof opts.debounce === 'number' ? opts.debounce : 350,
      always: !!opts.always,
      canRefresh: typeof opts.canRefresh === 'function' ? opts.canRefresh : null,
      timer: null,
      retryTimer: null,
      pendingVisibility: false,
      lastMsg: null
    };
    listeners.push(sub);
    list.forEach(subscribeDomain);
    return function unsubscribe() {
      var idx = listeners.indexOf(sub);
      if (idx !== -1) listeners.splice(idx, 1);
      if (sub.timer) clearTimeout(sub.timer);
      if (sub.retryTimer) clearTimeout(sub.retryTimer);
    };
  }

  window.CMUCOOP_SYNC = {
    on: on,
    publish: publish,
    notifyRpc: notifyRpc,
    isEditing: isEditing,
    senderId: SENDER_ID
  };
})();
