/* ============================ ตัวช่วย ============================ */
var $ = function (s) { return document.querySelector(s); };
var esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
};
function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1);
  if (fn !== 'login' && fn !== 'recoverAdmin' && fn !== 'loginByLink') args.unshift(S.token);
  return new Promise(function (res, rej) {
    var r = google.script.run.withSuccessHandler(res).withFailureHandler(function (e) {
      var msg = (e && e.message) || String(e);
      if (/SESSION_EXPIRED/.test(msg)) {
        msg = 'หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง';
        showLogin(msg);
      }
      rej(new Error(msg));
    });
    r[fn].apply(r, args);
  });
}
var toastTimer;
function toast(msg, isErr) {
  var t = $('#toast');
  t.setAttribute('role', isErr ? 'alert' : 'status');
  t.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
  t.textContent = msg; t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.className = ''; }, isErr ? 10000 : 6000);
}
/* ปิดปุ่มระหว่างรอ + แสดงข้อผิดพลาดเป็น toast */
async function busy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}
function copyField(sel, msg) {
  var el = $(sel); el.focus(); el.select();
  try { document.execCommand('copy'); toast(msg); } catch (e) { toast('คัดลอกไม่สำเร็จ กรุณาคัดลอกเอง', true); }
}
/* แสดงวันที่แบบ พ.ศ. เหมือนในชีต */
function pad2(n) { return String(n).padStart(2, '0'); }
function thDate(ts) {
  var d = new Date(ts + 7 * 3600000);
  return pad2(d.getUTCDate()) + '/' + pad2(d.getUTCMonth() + 1) + '/' + (d.getUTCFullYear() + 543);
}
function thTime(ts) {
  var d = new Date(ts + 7 * 3600000);
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
}
function fmt(ts) { return thDate(ts) + ' เวลา ' + thTime(ts) + ' น.'; }


/* ============================ สถานะ ============================ */
var S = { token: '', me: null, initSp: '' };
(function initToken() {
  var h = location.hash || '';
  var m = h.match(/[#&]t=([^&]+)/), sp = h.match(/[#&]sp=([^&]+)/);
  if (sp) { try { S.initSp = decodeURIComponent(sp[1]); } catch (e) {} }
  if (m) {
    try { S.token = decodeURIComponent(m[1]); sessionStorage.setItem('pm_tok', S.token); } catch (e) {}
  } else {
    try { S.token = sessionStorage.getItem('pm_tok') || ''; } catch (e) {}
  }
  if (m || sp) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  }
  if (S.token) {
    try { var cm = sessionStorage.getItem('pm_me'); if (cm) S.me = JSON.parse(cm); } catch (e) {}
  }
})();

/* ============================ ผู้ใช้งาน (Admin) ============================ */
var ROLE_TH = { admin: 'Admin', viewer: 'ผู้ใช้งาน (ปริ้น/ดูประวัติ)' };
var editingUser = '';
function fmtUserLastSeen(ts) {
  var t = Number(ts) || 0;
  if (!t) return 'ยังไม่เคยเข้าสู่ระบบ';
  var diff = Math.max(0, Date.now() - t);
  var rel = '';
  if (diff < 60000) rel = 'เมื่อสักครู่';
  else if (diff < 3600000) rel = Math.floor(diff / 60000) + ' นาทีที่แล้ว';
  else if (diff < 86400000) rel = Math.floor(diff / 3600000) + ' ชม. ที่แล้ว';
  else rel = Math.floor(diff / 86400000) + ' วันที่แล้ว';
  var d = new Date(t);
  var abs = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
  return rel + ' (' + abs + ')';
}
function renderUserStatusCell(u) {
  var online = !!u.online;
  var dot = '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle;background:' + (online ? '#16803c' : '#a1a1aa') + '"></span>';
  var label = online
    ? '<span style="color:#16803c;font-weight:600">เข้าสู่ระบบอยู่</span>' + (u.activeSessions > 1 ? ' <span class="muted" style="font-size:12px">(' + u.activeSessions + ' เครื่อง)</span>' : '')
    : '<span class="muted">ไม่ได้เข้าสู่ระบบ</span>';
  var sub = '<div class="muted" style="font-size:12px;margin-top:2px;font-variant-numeric:tabular-nums">' + esc(fmtUserLastSeen(u.lastSeen || u.lastLogin)) + '</div>';
  return '<div>' + dot + label + '</div>' + sub;
}
async function loadUsers() {
  $('#userBody').innerHTML = '<tr><td colspan="6" class="muted">กำลังโหลด…</td></tr>';
  try {
    var rows = await call('listUsers');
    var onlineCount = rows.filter(function (u) { return !!u.online; }).length;
    var sumEl = $('#uOnlineSummary');
    if (sumEl) {
      sumEl.innerHTML = '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle;background:' + (onlineCount ? '#16803c' : '#a1a1aa') + '"></span>กำลังเข้าสู่ระบบอยู่ <strong>' + onlineCount + '</strong> / ' + rows.length + ' บัญชี';
    }
    rows.sort(function (a, b) {
      if (!!b.online !== !!a.online) return b.online ? 1 : -1;
      return (Number(b.lastSeen || b.lastLogin) || 0) - (Number(a.lastSeen || a.lastLogin) || 0);
    });
    $('#userBody').innerHTML = rows.map(function (u) {
      return '<tr><td>' + esc(u.username) + '</td><td>' + esc(u.name) + '</td><td>' + esc(ROLE_TH[u.role] || u.role) + (u.link ? ' (มีลิงก์เข้าใช้)' : '') + '</td><td>' + renderUserStatusCell(u) + '</td><td>' + esc(permText(u)) + '</td><td class="act"><div class="actw">' +
        (u.link ? '<button class="btn ghost small" data-a="copy-link" data-u="' + esc(u.username) + '" data-n="' + esc(u.name) + '">คัดลอกลิงก์เดิม</button> ' : '') +
        (u.noPass && u.link ? '<button class="btn ghost small" data-a="dl-app" data-u="' + esc(u.username) + '" data-n="' + esc(u.name) + '">ดาวน์โหลดแอพ</button> ' : '') +
        '<button class="btn ghost small" data-a="link" data-u="' + esc(u.username) + '" data-n="' + esc(u.name) + '">' + (u.link ? 'ลิงก์ใหม่' : 'สร้างลิงก์') + '</button> ' +
        '<button class="btn ghost small" data-a="edit" data-u="' + esc(u.username) + '" data-n="' + esc(u.name) + '" data-r="' + esc(u.role) + '" data-p="' + esc(JSON.stringify(u.perms || {})) + '">แก้ไข</button> ' +
        (S.me && u.username === S.me.user ? '' : '<button class="btn ghost small" data-a="del" data-u="' + esc(u.username) + '">ลบ</button>') +
        '</div></td></tr>';
    }).join('');
  } catch (e) { toast(e.message, true); }
}
function resetUserForm() {
  editingUser = '';
  ['#uName', '#uDisp', '#uPass'].forEach(function (s) { $(s).value = ''; });
  $('#uRole').value = 'viewer'; setPermBox(PERM_DEFAULT); syncPerms();
  $('#uLink').checked = true; $('#uPass').disabled = true; $('#uLinkRow').classList.remove('hidden');
  $('#uFormTitle').textContent = 'เพิ่มผู้ใช้'; $('#uSave').textContent = 'เพิ่มผู้ใช้';
  $('#uCancel').classList.add('hidden'); $('#uHint').textContent = '';
}
var linkQrSequence=0,linkQrData=null,linkAppMeta=null;
function resolveAppLaunchUrl(rawUrl) {
  try { return new URL(rawUrl, location.href).href; } catch (_) { return String(rawUrl || ''); }
}
function buildUserAppCmd(username, displayName, url) {
  var safeUser = String(username || 'user').replace(/[^a-zA-Z0-9_-]/g, '_') || 'user';
  var fullUrl = resolveAppLaunchUrl(url);
  var lines = [
    '@echo off',
    'chcp 65001 >nul',
    'set "URL=' + fullUrl + '"',
    'set "PROFILE=%LOCALAPPDATA%\\CMUCOOP-App\\' + safeUser + '"',
    'for %%B in (',
    '  "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    '  "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    '  "%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe"',
    '  "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    '  "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    ') do (',
    '  if exist %%~B (',
    '    start "" %%~B --app="%URL%" --user-data-dir="%PROFILE%"',
    '    exit /b 0',
    '  )',
    ')',
    'start "" "%URL%"',
    'exit /b 0'
  ];
  return lines.join('\r\n') + '\r\n';
}
function downloadUserAppFile(username, displayName, url) {
  var safeLabel = String(displayName || username || 'user').replace(/[\\/:*?"<>|]+/g, ' ').trim() || String(username || 'user');
  var content = buildUserAppCmd(username, displayName, url);
  var blob = new Blob([content], { type: 'application/octet-stream' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'CMUCOOP - ' + safeLabel + '.cmd';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('ดาวน์โหลดแอพสำหรับ ' + safeLabel + ' แล้ว (ดับเบิลคลิกเพื่อเปิดแอพ)');
}
function clearUserLink() {
  linkQrSequence++;linkQrData=null;
  $('#lkUrl').value='';$('#lkQrPreview').innerHTML='';$('#lkQrStatus').textContent='';$('#lkQuantity').value='1';$('#lkPrint').disabled=true;$('#lkPrintInfo').textContent='';
}
function updateLinkQrQuantity() {
  var quantity=CMUUserQR.count($('#lkQuantity').value);
  $('#lkPrintInfo').textContent=quantity ? quantity+' QR · '+Math.ceil(quantity/4)+' แผ่น A4 (4 QR ต่อแผ่น)' : 'กรุณาเลือกจำนวนเต็ม 1–100';
  $('#lkPrint').disabled=!linkQrData || !quantity;
}
function showLink(url, name, displayName) {
  clearUserLink();var sequence=linkQrSequence;
  var m = String(url || '').match(/[?&](u=[^&#]+&k=[^&#]+)/);
  if (m) url = pageUrl('?' + m[1], url);
  $('#lkTitle').textContent = 'ลิงก์เข้าใช้งานของ ' + name;
  linkAppMeta = { username: name, displayName: displayName || name, url: url };
  var dlBtn = $('#lkDownloadApp');
  if (dlBtn) dlBtn.classList.remove('hidden');
  $('#lkUrl').value = url;
  $('#linkModal').classList.remove('hidden');
  $('#lkQrStatus').textContent='กำลังสร้าง QR…';updateLinkQrQuantity();
  CMUUserQR.library().then(function(Z) {
    if(sequence!==linkQrSequence || $('#linkModal').classList.contains('hidden')) return;
    var markup=CMUUserQR.svg(Z,url);
    linkQrData={url:url,username:name,name:displayName||'',svg:markup};
    $('#lkQrPreview').innerHTML=markup;$('#lkQrStatus').textContent='สแกน QR นี้เพื่อเข้าสู่บัญชี '+name;updateLinkQrQuantity();
  }).catch(function(error) { if(sequence===linkQrSequence) $('#lkQrStatus').textContent=error.message; });
}
$('#lkQuantity').addEventListener('input',updateLinkQrQuantity);
$('#lkPrint').addEventListener('click',function() {
  var quantity=CMUUserQR.count($('#lkQuantity').value);
  if(!linkQrData || !quantity) { $('#lkQuantity').reportValidity();return; }
  var preview=window.open('','_blank');
  if(!preview) { toast('เปิดหน้าพิมพ์ไม่ได้ กรุณาอนุญาตหน้าต่างใหม่ให้เว็บไซต์นี้แล้วลองอีกครั้ง',true);return; }
  var data=Object.assign({},linkQrData,{quantity:quantity,fontUrl:new URL('assets/css/shared/fonts.css',location.href).href});
  preview.opener=null;
  preview.document.open();
  preview.document.write(CMUUserQR.printDocument(data));preview.document.close();
  preview.document.getElementById('backQr').addEventListener('click',function() { preview.close(); });
  var button=preview.document.getElementById('printQr');
  button.addEventListener('click',function() { preview.focus();preview.print(); });
  // document.write does not reliably deliver a new window load event in every browser.
  preview.document.body.getBoundingClientRect();
  Promise.race([Promise.resolve(preview.document.fonts && preview.document.fonts.ready),new Promise(function(resolve){setTimeout(resolve,5000);})]).then(function() {
    if(preview.closed) return;
    button.disabled=false;preview.focus();preview.print();
  });
});
/* ----- รหัสกู้คืน Admin ----- */
async function loadRecovery() {
  try {
    var r = await call('recoveryInfo');
    $('#recInfo').textContent = r.custom ? 'ใช้รหัสกู้คืนที่ออกใหม่เมื่อ ' + fmt(r.ts) + (r.by ? ' โดย ' + r.by : '') : 'ยังใช้รหัสกู้คืนเดิมที่ตั้งไว้ในโค้ด';
  } catch (e) { $('#recInfo').textContent = ''; }
}
$('#recIssue').addEventListener('click', function () {
  if (!confirm('ออกรหัสกู้คืนใหม่?\n\nรหัสกู้คืนเดิมจะใช้ไม่ได้ทันที')) return;
  busy(this, async function () {
    var r = await call('issueRecoveryCode');
    $('#recCode').value = r.code; $('#recModal').classList.remove('hidden');
    loadRecovery();
  });
});
$('#recCopy').addEventListener('click', function () { copyField('#recCode', 'คัดลอกรหัสแล้ว'); });
$('#recClose').addEventListener('click', function () { $('#recModal').classList.add('hidden'); $('#recCode').value = ''; });
async function copyCurrentUserLink() {
  var field=$('#lkUrl');
  try { if(navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(field.value);toast('คัดลอกลิงก์แล้ว');return true; } } catch (_) {}
  field.focus({preventScroll:true});field.select();field.setSelectionRange(0,field.value.length);
  try { if(document.execCommand('copy')) { toast('คัดลอกลิงก์แล้ว');return true; } } catch (_) {}
  toast('เปิดลิงก์เดิมแล้ว กรุณากดคัดลอกลิงก์อีกครั้ง หรือคัดลอกจากช่องนี้',true);return false;
}
$('#lkCopy').addEventListener('click', copyCurrentUserLink);
$('#lkClose').addEventListener('click', function () { $('#linkModal').classList.add('hidden'); clearUserLink(); });
$('#uLink').addEventListener('change', function () {
  $('#uPass').disabled = this.checked; if (this.checked) $('#uPass').value = '';
});
$('#userBody').addEventListener('click', async function (e) {
  var b = e.target.closest('button'); if (!b) return;
  if (b.dataset.a === 'edit') {
    editingUser = b.dataset.u;
    $('#uName').value = b.dataset.u; $('#uDisp').value = b.dataset.n; $('#uPass').value = ''; $('#uPass').disabled = false;
    $('#uRole').value = b.dataset.r; setPermBox(JSON.parse(b.dataset.p || '{}')); syncPerms();
    $('#uLink').checked = false; $('#uLinkRow').classList.add('hidden');
    $('#uFormTitle').textContent = 'แก้ไขผู้ใช้: ' + b.dataset.u; $('#uSave').textContent = 'บันทึกการแก้ไข';
    $('#uCancel').classList.remove('hidden'); $('#uHint').textContent = 'เว้นรหัสผ่านว่างไว้ถ้าไม่ต้องการเปลี่ยน';
    $('#uName').focus();
  } else if (b.dataset.a === 'copy-link') {
    b.disabled=true;
    try {
      var existing=await call('getUserLink',b.dataset.u);
      if(!existing.available) { toast(existing.reason==='no_link' ? 'บัญชีนี้ยังไม่มีลิงก์เข้าใช้งาน' : 'ลิงก์รุ่นเก่ายังไม่มีต้นฉบับเก็บไว้ ให้ผู้ใช้เข้าสู่ระบบด้วยลิงก์หรือ QR เดิมหนึ่งครั้ง แล้วลองคัดลอกใหม่',true);return; }
      showLink(existing.link,b.dataset.u,b.dataset.n);await copyCurrentUserLink();
    }catch(error){toast(error.message,true);}
    finally{b.disabled=false;}
  } else if (b.dataset.a === 'dl-app') {
    b.disabled=true;
    try {
      var existing2=await call('getUserLink',b.dataset.u);
      if(!existing2.available) { toast(existing2.reason==='no_link' ? 'บัญชีนี้ยังไม่มีลิงก์เข้าใช้งาน กรุณากดสร้างลิงก์ก่อน' : 'ลิงก์รุ่นเก่ายังไม่มีต้นฉบับเก็บไว้ กรุณากด "ลิงก์ใหม่" เพื่อออกลิงก์ใหม่ก่อนดาวน์โหลดแอพ',true);return; }
      downloadUserAppFile(b.dataset.u, b.dataset.n || b.dataset.u, existing2.link);
    }catch(error){toast(error.message,true);}
    finally{b.disabled=false;}
  } else if (b.dataset.a === 'link') {
    if (!confirm('ออกลิงก์ใหม่ให้ ' + b.dataset.u + ' ?\nลิงก์เดิมจะใช้ไม่ได้ทันที')) return;
    try { var lr = await call('regenUserLink', b.dataset.u); loadUsers(); showLink(lr.link, b.dataset.u, b.dataset.n); }
    catch (err) { toast(err.message, true); }
  } else if (b.dataset.a === 'del') {
    if (!confirm('ลบผู้ใช้ ' + b.dataset.u + ' ?')) return;
    try { await call('deleteUser', b.dataset.u); toast('ลบผู้ใช้แล้ว'); loadUsers(); }
    catch (err) { toast(err.message, true); }
  }
});
/* สิทธิ์การ์ดรายคน (ติ๊กเลือก) : การ์ดมาตรฐาน + การ์ดลิงก์ที่ Admin สร้างเอง */
var PERM_LABELS = {
  barcode: 'รายการบาร์เดี่ยว/บาร์แพ็ค',
  sound: 'ระบบเสียงประกาศ',
  music: 'ขอเพลง / คิวเพลง',
  stock: 'สินค้าค้างสต็อก (ดู)',
  stock_edit: 'สินค้าค้างสต็อก: แก้ไขได้ (ไม่ติ๊ก = ดูอย่างเดียว)',
  market: 'เช็คราคาตลาด (ดู)',
  market_edit: 'เช็คราคาตลาด: แก้ไขได้ (ไม่ติ๊ก = ดูอย่างเดียว)',
  expiry: 'แจ้งเตือนสินค้าหมดอายุ (ดู)',
  expiry_edit: 'แจ้งเตือนสินค้าหมดอายุ: เพิ่ม/แก้ไข/ตรวจสอบจุดวางแล้ว/ลบรายการ',
  assets: 'รายการสินทรัพย์ (ดู)',
  assets_edit: 'รายการสินทรัพย์: เพิ่ม/แก้ไข/ลบ และแก้ชื่อตาราง'
};
var PERM_KEYS = Object.keys(PERM_LABELS);
var PERM_DEFAULT = { barcode: true, sound: true, music: true, stock: false, stock_edit: false, market: false, market_edit: false, expiry: false, expiry_edit: false, assets: false, assets_edit: false };
function permKeys() { return PERM_KEYS.concat(CUSTOM.map(function (c) { return c.k; })); }
function permLabel(k) { var c = customOf(k); return c ? c.t : PERM_LABELS[k]; }
function permDef(k) { return PERM_DEFAULT[k] === undefined ? true : !!PERM_DEFAULT[k]; }
function renderPermBox() {
  $('#uPermBox').innerHTML = permKeys().map(function (k) {
    return '<label><input type="checkbox" data-pk="' + esc(k) + '"> ' + esc(permLabel(k)) + '</label>';
  }).join('');
}
function setPermBox(p) {
  document.querySelectorAll('#uPermBox input').forEach(function (i) { i.checked = p[i.dataset.pk] === undefined ? permDef(i.dataset.pk) : !!p[i.dataset.pk]; });
}
function getPermBox() {
  var p = {}; document.querySelectorAll('#uPermBox input').forEach(function (i) { p[i.dataset.pk] = i.checked; }); return p;
}
function syncPerms() {                                      // Admin ใช้ได้ทุกการ์ดเสมอ
  var a = $('#uRole').value === 'admin';
  document.querySelectorAll('#uPermBox input').forEach(function (i) { if (a) i.checked = true; i.disabled = a; });
  syncStockEdit();
}
function syncStockEdit() {                                  // แก้ไขสินค้าค้างสต็อก/เช็คราคาตลาดได้ ต้องมีสิทธิ์ดูก่อน
  if ($('#uRole').value === 'admin') return;
  [['stock', 'stock_edit'], ['market', 'market_edit'], ['expiry', 'expiry_edit'], ['assets', 'assets_edit']].forEach(function (pair) {
    var s = document.querySelector('#uPermBox input[data-pk="' + pair[0] + '"]'),
        e = document.querySelector('#uPermBox input[data-pk="' + pair[1] + '"]');
    if (!s || !e) return;
    if (!s.checked) e.checked = false;
    e.disabled = !s.checked;
  });
}
$('#uPermBox').addEventListener('change', syncStockEdit);
function permText(u) {
  if (u.role === 'admin') return 'ทุกการ์ด';
  var on = function (k) { return u.perms && u.perms[k] !== undefined ? !!u.perms[k] : permDef(k); };
  var t = permKeys().filter(function (k) { return k !== 'stock_edit' && k !== 'market_edit' && k !== 'expiry_edit' && k !== 'assets_edit' && on(k); }).map(function (k) {
    if (k === 'stock') return 'สินค้าค้างสต็อก (' + (on('stock_edit') ? 'แก้ไขได้' : 'ดูอย่างเดียว') + ')';
    if (k === 'market') return 'เช็คราคาตลาด (' + (on('market_edit') ? 'แก้ไขได้' : 'ดูอย่างเดียว') + ')';
    if (k === 'expiry') return 'แจ้งเตือนสินค้าหมดอายุ (' + (on('expiry_edit') ? 'แก้ไขได้' : 'ดูอย่างเดียว') + ')';
    if (k === 'assets') return 'รายการสินทรัพย์ (' + (on('assets_edit') ? 'แก้ไขได้' : 'ดูอย่างเดียว') + ')';
    return permLabel(k);
  });
  return t.length ? t.join(' · ') : 'ไม่มี';
}
$('#uRole').addEventListener('change', syncPerms);
$('#uCancel').addEventListener('click', resetUserForm);
$('#uSave').addEventListener('click', function () {
  var p = { original: editingUser, username: $('#uName').value.trim(), name: $('#uDisp').value.trim(),
            password: $('#uPass').value, role: $('#uRole').value, perms: getPermBox(),
            linkMode: !editingUser && $('#uLink').checked };
  busy(this, async function () {
    var r = await call('saveUser', p);
    if (r.relogin) { showLogin('เปลี่ยนรหัสผู้ใช้ของคุณแล้ว กรุณาเข้าสู่ระบบใหม่'); }
    else {
      toast('บันทึกผู้ใช้แล้ว');
      var nm = p.username;
      resetUserForm(); loadUsers();
      if (r.link) showLink(r.link, nm, p.name);
    }
  });
});


/* ============================ เข้าสู่ระบบ / ออกจากระบบ ============================ */
function setNav(n) { document.body.dataset.nav = 'settings'; }
function showLogin(msg) {
  tvResetSession();
  clearUserLink();
  S.token = ''; S.me = null;
  try { sessionStorage.removeItem('pm_tok'); sessionStorage.removeItem('pm_me'); } catch (e) {}
  document.body.classList.add('locked');
  document.querySelectorAll('.modalwrap,.overlay').forEach(function (dialog) { dialog.classList.add('hidden'); });
  if ($('#login')) $('#login').classList.remove('hidden');
  $('#lgErr').textContent = msg || ''; $('#lgPass').value = '';
  setTimeout(function () { $('#lgUser').focus(); }, 50);
}
function hasPerm(k) { if (!S.me) return false; if (S.me.role === 'admin') return true; if (!S.me.perms) return false; return !!S.me.perms[k]; }
function goPortal() { location.href = pageUrl('index.html', 'https://cmucoop-support.github.io/CMUCOOP-SP/index.html'); }
async function startApp(me) {
  S.me = me;
  if (me.role !== 'admin') {                           // หน้านี้สำหรับ Admin เท่านั้น
    showLogin('บัญชีนี้ไม่ใช่ Admin เข้าหน้าตั้งค่าไม่ได้ — กลับไปที่เมนูหลักหรือเข้าสู่ระบบด้วยบัญชี Admin');
    return;
  }
  document.body.classList.remove('locked');
  if ($('#login')) $('#login').classList.add('hidden');
  try { if (me && me.role) sessionStorage.setItem('pm_me', JSON.stringify(me)); } catch (e) {}
  await loadCardOrder();
  var sp = S.initSp; S.initSp = '';
  openSettings(ST_PANELS.indexOf(sp) >= 0 ? sp : '');
}

/* ----- ลำดับการ์ดเมนูหลัก (Admin จัดได้) ----- */
var CARD_DEF = [
  { k: 'barcode', id: 'mBarcode', t: 'รายการบาร์เดี่ยว/บาร์แพ็ค' }, { k: 'sound', id: 'mSound', t: 'ระบบเสียงประกาศ' },
  { k: 'music', id: 'mMusic', t: 'ขอเพลง / คิวเพลง' }, { k: 'stock', id: 'mStock', t: 'สินค้าค้างสต็อก' }, { k: 'market', id: 'mMarket', t: 'เช็คราคาตลาด' },
  { k: 'expiry', id: 'mExpiry', t: 'แจ้งเตือนสินค้าหมดอายุ' },
  { k: 'assets', id: 'mAssets', t: 'รายการสินทรัพย์' },
  { k: 'settings', id: 'mSettings', t: 'ตั้งค่า' }
];
var CARD_ORDER = CARD_DEF.map(function (c) { return c.k; }), CARD_WORK = [];
var CARD_TITLES = {}, CARD_WORK_T = {};      // ชื่อที่ Admin แก้เอง (เฉพาะที่เปลี่ยน) / ค่าที่กำลังแก้ในหน้าตั้งค่า
var CUSTOM = [], CUSTOM_WORK = {};                                               // การ์ดลิงก์ที่ Admin สร้างเอง [{k,t,u}] / ค่าที่กำลังแก้
var CARD_HIDDEN = [], CARD_WORK_HIDDEN = {}, CARD_VISIBILITY_READY = false;
var CARD_NEW_TABS = [], CARD_WORK_NEW_TABS = {}, CARD_TAB_READY = false;
function isCustom(k) { return /^c_[0-9a-f]{8}$/.test(k); }
function customOf(k) { return CUSTOM.filter(function (c) { return c.k === k; })[0]; }
function cardDef(k) { return CARD_DEF.filter(function (c) { return c.k === k; })[0]; }
function cardEl(k) { var d = cardDef(k); return d ? document.getElementById(d.id) : document.querySelector('#portal .mcard[data-ck="' + k + '"]'); }
function cardTitle(k) { var c = customOf(k); return c ? c.t : (CARD_TITLES[k] || cardDef(k).t); }
function refreshCards() {}                                              // หน้าตั้งค่าไม่มีเมนูหลัก ไม่ต้องวาดการ์ดใหม่
function loadCardOrder() {
  CARD_VISIBILITY_READY = false;
  CARD_TAB_READY = false;
  function ok(fn, def) { return call(fn).catch(function () { return def; }); }
  var visibility = call('getHiddenCards').then(function (list) {
    if (!Array.isArray(list)) throw new Error('ค่าการแสดงการ์ดไม่ถูกต้อง');
    return { list: list, ready: true };
  }).catch(function (e) { return { list: [], ready: false, error: e.message }; });
  var tabs = call('getCardNewTabs').then(function (list) {
    if (!Array.isArray(list)) throw new Error('ค่าการเปิดแท็บไม่ถูกต้อง');
    return { list: list, ready: true };
  }).catch(function (e) { return { list: [], ready: false, error: e.message }; });
  return Promise.all([ok('getCardOrder', CARD_ORDER), ok('getCardTitles', {}), ok('getCustomCards', []), visibility, tabs]).then(function (r) {
    CARD_ORDER = Array.isArray(r[0]) ? r[0].slice() : CARD_DEF.map(function (c) { return c.k; }); CARD_DEF.forEach(function (c) { if (CARD_ORDER.indexOf(c.k) < 0) { var si = CARD_ORDER.indexOf('settings'); if (si >= 0) CARD_ORDER.splice(si, 0, c.k); else CARD_ORDER.push(c.k); } }); CARD_TITLES = r[1] || {}; CUSTOM = r[2] || [];
    CARD_VISIBILITY_READY = r[3].ready; CARD_HIDDEN = r[3].list;
    var notice = $('#cardVisibilityNotice');
    notice.hidden = CARD_VISIBILITY_READY;
    notice.textContent = CARD_VISIBILITY_READY ? '' : 'ยังโหลดค่าซ่อนการ์ดไม่ได้ กรุณารีเฟรชหน้าเว็บ หากเพิ่งอัปเดตไฟล์เว็บ ให้ deploy Cloudflare Worker รุ่นใหม่ก่อน: ' + r[3].error;
    CARD_TAB_READY = r[4].ready; CARD_NEW_TABS = r[4].list;
    var tabNotice = $('#cardTabNotice');
    tabNotice.hidden = CARD_TAB_READY;
    tabNotice.textContent = CARD_TAB_READY ? '' : 'ยังโหลดค่าการเปิดแท็บไม่ได้ กรุณา deploy Cloudflare Worker รุ่นใหม่แล้วรีเฟรช: ' + r[4].error;
    refreshCards();
  });
}
/* ----- ตั้งค่า > การ์ดเมนูหลัก : จัดลำดับ + แก้ชื่อ/ลิงก์ + สร้าง/ลบการ์ดลิงก์ ----- */
function stCardsLoad() {
  CARD_WORK = CARD_ORDER.slice(); CARD_WORK_T = {}; CUSTOM_WORK = {}; CARD_WORK_HIDDEN = {}; CARD_WORK_NEW_TABS = {};
  CARD_HIDDEN.forEach(function (k) { if (k !== 'settings') CARD_WORK_HIDDEN[k] = true; });
  CARD_NEW_TABS.forEach(function (k) { CARD_WORK_NEW_TABS[k] = true; });
  CUSTOM.forEach(function (c) { CUSTOM_WORK[c.k] = { t: c.t, u: c.u }; });
  renderSortList();
}
function renderSortList() {
  var last = CARD_WORK.length - 1;
  $('#sortList').innerHTML = CARD_WORK.map(function (k, i) {
    var cu = isCustom(k), d = cu ? null : cardDef(k), title, link, ph, del = '';
    if (cu) {
      var w = CUSTOM_WORK[k]; if (!w) return '';
      title = '<input type="text" data-ck="' + esc(k) + '" value="' + esc(w.t) + '" maxlength="40" placeholder="ชื่อการ์ด" style="flex:1;min-width:0">';
      link = '<div class="muted" style="margin-top:6px">ลิงก์</div><input type="text" data-cu="' + esc(k) + '" value="' + esc(w.u) + '" maxlength="500" placeholder="https://..." autocomplete="off" style="width:100%;font-size:13px">';
      del = ' <button class="btn danger small" data-del="' + esc(k) + '">ลบ</button>';
    } else {
      if (!d) return '';
      var cur = CARD_WORK_T[k] !== undefined ? CARD_WORK_T[k] : cardTitle(k);
      title = '<input type="text" data-k="' + esc(k) + '" value="' + esc(cur) + '" maxlength="40" placeholder="' + esc(d.t) + '" style="flex:1;min-width:0">';
      link = '';
    }
    var hidden = k !== 'settings' && !!CARD_WORK_HIDDEN[k];
    var visibility = '<label class="card-visibility"><input type="checkbox" data-card-hidden="' + esc(k) + '" aria-label="ซ่อนการ์ด ' + esc(cu ? w.t : cur) + '"' + (hidden ? ' checked' : '') + (k === 'settings' || !CARD_VISIBILITY_READY ? ' disabled' : '') + '> <span>' + (k === 'settings' ? 'การ์ดตั้งค่าแสดงเสมอ' : 'ซ่อนการ์ดนี้') + '</span></label>';
    var tabMode = '<label class="card-open-mode"><span>เมื่อกดการ์ด</span><select data-card-target="' + esc(k) + '" aria-label="การเปิดแท็บของ ' + esc(cu ? w.t : cur) + '"' + (CARD_TAB_READY ? '' : ' disabled') + '><option value="_self"' + (!CARD_WORK_NEW_TABS[k] ? ' selected' : '') + '>เปิดแท็บเดิม</option><option value="_blank"' + (CARD_WORK_NEW_TABS[k] ? ' selected' : '') + '>เปิดแท็บใหม่</option></select></label>';
    return '<div class="pitem st-card-tile' + (hidden ? ' is-card-hidden' : '') + '">' +
      '<div class="st-card-tile-top"><span class="st-card-num">#' + (i + 1) + '</span><span class="st-card-moves">' +
      '<button type="button" class="btn ghost small" data-m="-1" data-i="' + i + '" title="เลื่อนไปก่อนหน้า"' + (i === 0 ? ' disabled' : '') + '>◀</button>' +
      '<button type="button" class="btn ghost small" data-m="1" data-i="' + i + '" title="เลื่อนไปถัดไป"' + (i === last ? ' disabled' : '') + '>▶</button>' + del +
      '</span></div>' +
      '<div class="st-card-tile-body">' + title + link + '</div>' +
      '<div class="st-card-tile-foot">' + visibility + tabMode + '</div>' +
    '</div>';
  }).join('');
}
$('#sortList').addEventListener('input', function (e) {
  var inp = e.target.closest('input'); if (!inp) return;
  if (inp.dataset.k) CARD_WORK_T[inp.dataset.k] = inp.value;
  else if (inp.dataset.ck && CUSTOM_WORK[inp.dataset.ck]) CUSTOM_WORK[inp.dataset.ck].t = inp.value;
  else if (inp.dataset.cu && CUSTOM_WORK[inp.dataset.cu]) CUSTOM_WORK[inp.dataset.cu].u = inp.value;
});
$('#sortList').addEventListener('change', function (e) {
  var select = e.target.closest('select[data-card-target]');
  if (select) {
    if (!select.disabled && CARD_TAB_READY) CARD_WORK_NEW_TABS[select.dataset.cardTarget] = select.value === '_blank';
    return;
  }
  var input = e.target.closest('input[data-card-hidden]');
  if (!input || input.disabled || !CARD_VISIBILITY_READY || input.dataset.cardHidden === 'settings') return;
  CARD_WORK_HIDDEN[input.dataset.cardHidden] = input.checked;
  input.closest('.pitem').classList.toggle('is-card-hidden', input.checked);
});
$('#sortList').addEventListener('click', function (e) {
  var del = e.target.closest('button[data-del]');
  if (del) {
    var w = CUSTOM_WORK[del.dataset.del];
    if (!confirm('ลบการ์ด "' + (w ? w.t : '') + '" ?\n\n(มีผลเมื่อกด "บันทึก")')) return;
    CARD_WORK = CARD_WORK.filter(function (k) { return k !== del.dataset.del; }); delete CUSTOM_WORK[del.dataset.del]; delete CARD_WORK_HIDDEN[del.dataset.del]; delete CARD_WORK_NEW_TABS[del.dataset.del]; renderSortList(); return;
  }
  var b = e.target.closest('button[data-m]'); if (!b || b.disabled) return;
  var i = Number(b.dataset.i), j = i + Number(b.dataset.m), t = CARD_WORK[i];
  CARD_WORK[i] = CARD_WORK[j]; CARD_WORK[j] = t; renderSortList();
});
$('#sortReset').addEventListener('click', function () {
  CARD_WORK = CARD_DEF.map(function (c) { return c.k; }).concat(CARD_WORK.filter(isCustom));
  CARD_WORK_T = {};
  if (CARD_VISIBILITY_READY) CARD_WORK_HIDDEN = {};
  if (CARD_TAB_READY) CARD_WORK_NEW_TABS = {};
  CARD_DEF.forEach(function (c) { CARD_WORK_T[c.k] = c.t; });      // คืนชื่อเริ่มต้น
  renderSortList();
});
$('#sortSave').addEventListener('click', function () {
  var titles = {}, bad = '', cl = [];                     // ส่งเฉพาะที่ต่างจากค่าเริ่มต้น
  CARD_WORK.forEach(function (k) {
    if (isCustom(k)) {
      var w = CUSTOM_WORK[k]; if (!w) return;
      var t = String(w.t).replace(/\s+/g, ' ').trim(), u = String(w.u).trim();
      if (!t) bad = bad || 'การ์ดลิงก์ที่ยังไม่ได้ตั้งชื่อ';
      else if (!/^https?:\/\/\S+$/i.test(u)) bad = bad || t;
      cl.push({ k: k, t: t, u: u });
      return;
    }
    var d = cardDef(k); if (!d) return;
    var tt = (CARD_WORK_T[k] !== undefined ? CARD_WORK_T[k] : cardTitle(k)).replace(/\s+/g, ' ').trim();
    if (tt && tt !== d.t) titles[k] = tt;
  });
  if (bad) { toast('ข้อมูลของการ์ด "' + bad + '" ไม่ถูกต้อง (ต้องมีชื่อ และลิงก์ขึ้นต้นด้วย http:// หรือ https:// ไม่มีช่องว่าง)', true); return; }
  busy(this, async function () {
    if (JSON.stringify(CUSTOM) !== JSON.stringify(cl)) CUSTOM = await call('setCustomCards', cl);
    if (JSON.stringify(CARD_ORDER) !== JSON.stringify(CARD_WORK)) CARD_ORDER = await call('setCardOrder', CARD_WORK);
    if (JSON.stringify(CARD_TITLES) !== JSON.stringify(titles)) CARD_TITLES = await call('setCardTitles', titles);
    if (CARD_VISIBILITY_READY) {
      var hidden = CARD_WORK.filter(function (k) { return k !== 'settings' && CARD_WORK_HIDDEN[k]; });
      if (JSON.stringify(CARD_HIDDEN.slice().sort()) !== JSON.stringify(hidden.slice().sort())) CARD_HIDDEN = await call('setHiddenCards', hidden);
    }
    if (CARD_TAB_READY) {
      var newTabs = CARD_WORK.filter(function (k) { return CARD_WORK_NEW_TABS[k]; });
      if (JSON.stringify(CARD_NEW_TABS.slice().sort()) !== JSON.stringify(newTabs.slice().sort())) CARD_NEW_TABS = await call('setCardNewTabs', newTabs);
    }
    refreshCards(); stCardsLoad(); toast('บันทึกการตั้งค่าการ์ดแล้ว');
  });
});
$('#ncAdd').addEventListener('click', function () {
  var t = $('#ncTitle').value.replace(/\s+/g, ' ').trim(), u = $('#ncLink').value.trim();
  if (!t) { toast('กรุณากรอกชื่อการ์ด', true); return; }
  if (!/^https?:\/\/\S+$/i.test(u)) { toast('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https:// และไม่มีช่องว่าง', true); return; }
  busy(this, async function () {
    CUSTOM = await call('setCustomCards', CUSTOM.map(function (c) { return { k: c.k, t: c.t, u: c.u }; }).concat([{ t: t, u: u }]));
    CARD_ORDER = await call('getCardOrder');
    $('#ncTitle').value = ''; $('#ncLink').value = '';
    refreshCards(); stCardsLoad(); toast('สร้างการ์ดแล้ว: ' + t);
  });
});
async function doLogin() {
  if ($('#lgBtn').disabled) return;
  var u = $('#lgUser').value.trim(), p = $('#lgPass').value;
  if (!u || !p) { $('#lgErr').textContent = 'กรุณากรอกรหัสผู้ใช้และรหัสผ่าน'; return; }
  $('#lgBtn').disabled = true; $('#lgErr').textContent = '';
  try {
    var r = await call('login', u, p);
    S.token = r.token;
    try { sessionStorage.setItem('pm_tok', r.token); sessionStorage.setItem('pm_me', JSON.stringify(r)); } catch (e) {}
    $('#lgPass').value = '';
    await startApp(r);
  } catch (e) { $('#lgErr').textContent = e.message; $('#lgPass').value = ''; }
  $('#lgBtn').disabled = false;
}
$('#lgBtn').addEventListener('click', doLogin);
$('#lgForgot').addEventListener('click', function (e) {
  e.preventDefault(); $('#rcBox').classList.toggle('hidden');
  if (!$('#rcBox').classList.contains('hidden')) { $('#rcUser').value = $('#lgUser').value.trim(); $('#rcCode').focus(); }
});
$('#rcBtn').addEventListener('click', async function () {
  this.disabled = true; $('#lgErr').textContent = '';
  try {
    await call('recoverAdmin', $('#rcUser').value.trim(), $('#rcCode').value, $('#rcPass').value);
    $('#lgUser').value = $('#rcUser').value.trim();
    ['#rcCode', '#rcPass'].forEach(function (x) { $(x).value = ''; });
    $('#rcBox').classList.add('hidden');
    $('#lgErr').textContent = 'ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่';
    $('#lgPass').focus();
  } catch (e) { $('#lgErr').textContent = e.message; }
  this.disabled = false;
});
$('#lgPass').addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
$('#lgUser').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#lgPass').focus(); });
function closePw() { $('#pwModal').classList.add('hidden'); ['#pwOld', '#pwNew', '#pwNew2'].forEach(function (x) { $(x).value = ''; }); $('#pwErr').textContent = ''; }
document.querySelectorAll('#btnPw,.js-pw').forEach(function (b) {
  b.addEventListener('click', function () { $('#pwModal').classList.remove('hidden'); $('#pwOld').focus(); });
});
$('#pwCancel').addEventListener('click', closePw);
async function savePw() {
  var o = $('#pwOld').value, n = $('#pwNew').value;
  if (!o) { $('#pwErr').textContent = 'กรุณากรอกรหัสผ่านเดิม'; return; }
  if (n.length < 4) { $('#pwErr').textContent = 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร'; return; }
  if (n !== $('#pwNew2').value) { $('#pwErr').textContent = 'ยืนยันรหัสผ่านไม่ตรงกัน'; return; }
  $('#pwSave').disabled = true; $('#pwErr').textContent = '';
  try { await call('changePassword', o, n); closePw(); toast('เปลี่ยนรหัสผ่านแล้ว'); }
  catch (e) { $('#pwErr').textContent = e.message; }
  $('#pwSave').disabled = false;
}
$('#pwSave').addEventListener('click', savePw);
$('#pwModal').addEventListener('keydown', function (e) { if (e.key === 'Enter') savePw(); });
document.querySelectorAll('#btnLogout,.js-logout').forEach(function (b) {
  b.addEventListener('click', async function () {
    try { await call('logout'); } catch (e) {}
    showLogin('');
  });
});


/* ----- ตั้งค่า (Admin) : การ์ดเมนูหลัก / Banner / ผู้ใช้งาน / เสียงประกาศ ----- */
var ST_PANELS = ['cards', 'users', 'sound', 'tv', 'history', 'products', 'backup'];
var ST_TITLES = { cards: 'การ์ดเมนูหลัก', users: 'ผู้ใช้งาน', sound: 'เสียงประกาศ', tv: 'ตั้งค่าหน้าแสดงผล โฆษณา', history: 'ประวัติการใช้งาน', products: 'ฐานข้อมูลสินค้า', backup: 'สำรอง / ย้ายข้อมูล' };
function stShowHome() {
  $('.pwrap').classList.remove('tv-editor-open');
  $('#stNav').classList.remove('hidden');
  if ($('#stSubhead')) $('#stSubhead').classList.add('hidden');
  ST_PANELS.forEach(function (k) { $('#st-' + k).classList.add('hidden'); });
  document.querySelectorAll('#stNav button').forEach(function (b) { b.classList.remove('on'); });
}
function openSettings(p) {
  if (!S.me || S.me.role !== 'admin') return;
  setNav('settings');
  $('#stMe').textContent = S.me.name + ' (Admin)';
  if (p) stPanel(p);
  else stShowHome();
}
function stPanel(p) {
  if (p === 'banner') { p = 'tv'; TVC.pendingTab = 'ads'; }
  if (ST_PANELS.indexOf(p) < 0) { stShowHome(); return; }
  $('.pwrap').classList.toggle('tv-editor-open', p === 'tv');
  $('#stNav').classList.add('hidden');
  if ($('#stSubhead')) $('#stSubhead').classList.remove('hidden');
  if ($('#stSubTitle')) $('#stSubTitle').textContent = ST_TITLES[p] || 'ตั้งค่าระบบ';
  document.querySelectorAll('#stNav button').forEach(function (b) { b.classList.toggle('on', b.dataset.sp === p); });
  ST_PANELS.forEach(function (k) { $('#st-' + k).classList.toggle('hidden', k !== p); });
  if (p === 'cards') stCardsLoad();
  else if (p === 'users') { renderPermBox(); resetUserForm(); loadUsers(); loadRecovery(); }
  else if (p === 'sound') sndLoadAdmin();
  else if (p === 'tv') tvLoad();
  else if (p === 'history') openHistory();
  else if (p === 'products') pdbLoadPanel();
}
$('#stNav').addEventListener('click', function (e) { var b = e.target.closest('button[data-sp]'); if (b) stPanel(b.dataset.sp); });
if ($('#stBackBtn')) $('#stBackBtn').addEventListener('click', stShowHome);

var B = { list: [], busy: false, loaded: false, loadId: 0 };
var BANNER_HINT = 'รองรับ JPG, PNG, WEBP, GIF · ระบบย่อรูปให้ด้านยาวไม่เกิน 1600 px ก่อนอัปโหลด (GIF ไม่ย่อ) · เลือกได้หลายไฟล์พร้อมกัน';

async function loadBanners() {
  var id = ++B.loadId, token = S.token;
  $('#bUpHint').textContent = BANNER_HINT;
  try {
    var r = await call('listBanners');
    if (token !== S.token || id !== B.loadId || !S.me) return;
    B.loaded = true;
    B.list = r.banners || [];
    var baseBanner = pageUrl('banner.html', r.displayUrl);
    r.displayUrl = window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.url(baseBanner) : baseBanner;
    $('#bUrl').value = r.displayUrl;
    $('#bOpen').href = r.displayUrl;
    $('#bEmbed').value = '<iframe src="' + r.displayUrl + '" style="width:100%;height:640px;border:0" loading="lazy"></iframe>';
    renderBanners();
    tvRefreshBanners();
  } catch (e) { if (token !== S.token || id !== B.loadId) return; $('#bGrid').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
function renderBanners() {
  var shown = B.list.filter(function (b) { return b.show; }).length;
  $('#bCount').textContent = B.list.length ? B.list.length + ' รูป (แสดงอยู่ ' + shown + ')' : '';
  if (!B.list.length) { $('#bGrid').innerHTML = '<div class="muted">ยังไม่มี Banner กดเลือกไฟล์รูปด้านบนแล้วกด "อัปโหลด"</div>'; return; }
  $('#bGrid').innerHTML = B.list.map(function (b, i) {
    var last = i === B.list.length - 1;
    return '<div class="bitem' + (b.show ? '' : ' off') + '" data-id="' + esc(b.id) + '">' +
      '<div class="bthumb"><img loading="lazy" src="' + esc(b.url) + '" alt="' + esc(b.title) + '"></div>' +
      '<div class="bmeta"><b>' + (i + 1) + '. ' + esc(b.title || '(ไม่มีชื่อ)') + '</b> ' + (b.show ? '' : '<span class="tag">ซ่อนอยู่</span>') +
      (b.link ? '<div class="muted bl" title="' + esc(b.link) + '">ลิงก์: ' + esc(b.link) + '</div>' : '') + '</div>' +
      '<div class="bact">' +
        '<button class="btn ghost small" data-a="left" title="เลื่อนไปก่อน (ซ้าย)"' + (i === 0 ? ' disabled' : '') + '>เลื่อนก่อน</button>' +
        '<button class="btn ghost small" data-a="right" title="เลื่อนไปหลัง (ขวา)"' + (last ? ' disabled' : '') + '>เลื่อนหลัง</button>' +
        '<button class="btn ghost small" data-a="toggle">' + (b.show ? 'ซ่อน' : 'แสดง') + '</button>' +
        '<button class="btn ghost small" data-a="edit">แก้ไข</button>' +
        '<button class="btn danger small" data-a="del">ลบ</button>' +
      '</div></div>';
  }).join('');
}
function bannerById(id) { return B.list.filter(function (b) { return b.id === id; })[0]; }
async function bannerDo(promise, okMsg) {
  try { await promise; if (okMsg) toast(okMsg); } catch (e) { toast(e.message, true); }
  await loadBanners();
}
$('#bGrid').addEventListener('click', function (e) {
  var btn = e.target.closest('button[data-a]'); if (!btn || btn.disabled) return;
  var id = btn.closest('.bitem').dataset.id, b = bannerById(id), a = btn.dataset.a;
  if (!b) return;
  if (a === 'left') bannerDo(call('moveBanner', id, -1));
  else if (a === 'right') bannerDo(call('moveBanner', id, 1));
  else if (a === 'toggle') bannerDo(call('updateBanner', id, { show: !b.show }), b.show ? 'ซ่อนแล้ว' : 'แสดงแล้ว');
  else if (a === 'edit') {
    var t = prompt('ชื่อ Banner', b.title); if (t === null) return;
    var l = prompt('ลิงก์เมื่อกดที่รูป (เว้นว่าง = ไม่มีลิงก์)', b.link); if (l === null) return;
    bannerDo(call('updateBanner', id, { title: t.trim(), link: l.trim() }), 'บันทึกแล้ว');
  } else if (a === 'del') {
    if (!confirm('ลบ Banner นี้?\n\n' + (b.title || id) + '\n\n(ไฟล์รูปจะถูกลบถาวร)')) return;
    bannerDo(call('deleteBanner', id), 'ลบแล้ว');
  }
});
/* รูปที่โหลดจาก Drive ไม่ขึ้น (โดเมนปิดการแชร์สาธารณะ) → ขอผ่านสคริปต์แทน */
$('#bGrid').addEventListener('error', function (e) {
  var im = e.target; if (!im || im.tagName !== 'IMG' || im.dataset.fb) return;
  im.dataset.fb = '1';
  call('adminBannerImage', im.closest('.bitem').dataset.id).then(function (d) { im.src = d; }).catch(function () {});
}, true);

$('#bFiles').addEventListener('change', function () {
  var n = this.files.length;
  $('#bUpload').disabled = !n || B.busy;
  $('#bUpHint').textContent = n ? 'เลือกแล้ว ' + n + ' ไฟล์ — กด "อัปโหลด" เพื่อเพิ่มเข้า Banner' : BANNER_HINT;
});
function prepImage(file) {
  return new Promise(function (res, rej) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return rej(new Error('ชนิดไฟล์ไม่รองรับ'));
    var fr = new FileReader();
    fr.onerror = function () { rej(new Error('อ่านไฟล์ไม่ได้')); };
    fr.onload = function () {
      var url = fr.result;
      if (file.type === 'image/gif') {
        if (file.size > 6 * 1024 * 1024) return rej(new Error('GIF ใหญ่เกิน 6 MB'));
        return res({ mime: file.type, data: url.split(',')[1] });
      }
      var im = new Image();
      im.onerror = function () { rej(new Error('เปิดรูปไม่ได้')); };
      im.onload = function () {
        var k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // PNG โปร่งใส → พื้นขาว
        g.drawImage(im, 0, 0, c.width, c.height);
        res({ mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.9).split(',')[1] });
      };
      im.src = url;
    };
    fr.readAsDataURL(file);
  });
}
$('#bUpload').addEventListener('click', async function () {
  var files = Array.prototype.slice.call($('#bFiles').files), link = $('#bLink').value.trim();
  if (!files.length || B.busy) return;
  if (link && !/^https?:\/\/\S+$/i.test(link)) { toast('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://', true); return; }
  B.busy = true; this.disabled = true;
  var ok = 0, fail = [];
  for (var i = 0; i < files.length; i++) {
    if (!S.token) break;                                   // หมดเวลาการใช้งานระหว่างอัปโหลด
    $('#bUpHint').textContent = 'กำลังอัปโหลด ' + (i + 1) + '/' + files.length + ' : ' + files[i].name;
    try {
      var img = await prepImage(files[i]);
      await call('addBanner', { name: files[i].name, mime: img.mime, data: img.data, link: link });
      ok++;
    } catch (e) { fail.push(files[i].name + ' (' + e.message + ')'); }
  }
  B.busy = false;
  $('#bFiles').value = ''; $('#bUpload').disabled = true; $('#bUpHint').textContent = BANNER_HINT;
  if (ok) { $('#bLink').value = ''; }
  if (fail.length) toast('อัปโหลดสำเร็จ ' + ok + ' ไม่สำเร็จ ' + fail.length + ': ' + fail.join(', '), true);
  else if (ok) toast('เพิ่ม Banner แล้ว ' + ok + ' รูป');
  if (S.token) loadBanners();
});
$('#bCopyUrl').addEventListener('click', function () { copyField('#bUrl', 'คัดลอกลิงก์แล้ว'); });
$('#bCopyEmbed').addEventListener('click', function () { copyField('#bEmbed', 'คัดลอกโค้ดแล้ว'); });


/* ============================ ตั้งค่าเสียงประกาศ (Admin) ============================ */
var SND = { client: null, all: [], edit: null, editSch: null, editRep: null, schTimes: [], schDates: [], repDates: [] };
if (window.CMUCOOP_BRANCH) window.CMUCOOP_BRANCH.loadSaved();
var MU = { avol: 100, avDrag: false, MQ: (window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.topics().music : 'cmucoop/audio/control/music_v1') };
function settingsOnBranchChange(br) {
  MU.MQ = window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.topics(br).music : 'cmucoop/audio/control/music_v1';
  if (typeof B !== 'undefined') { B.loaded = false; B.list = []; }
  if (typeof TVC !== 'undefined') { TVC.saved = null; TVC.dirty = false; }
  if (!S.token || !S.me) return;
  if (!$('#st-tv').classList.contains('hidden')) { tvLoad(true); loadBanners(); }
  if (!$('#st-sound').classList.contains('hidden')) { sndLoadAdmin(); }
}
if (window.CMUCOOP_BRANCH) {
  window.CMUCOOP_BRANCH.renderSwitcher($('#tvBranchBar'), settingsOnBranchChange);
  window.CMUCOOP_BRANCH.renderSwitcher($('#soundCfgBranchBar'), settingsOnBranchChange);
}
var SND_TYPES = ['ปุ่ม', 'เสียงตามเวลา', 'ระบบ', 'พนักงาน', 'สถานที่', 'แคชเชียร์', 'ประเภทงดรับ', 'เวลา', 'ตั้งค่า'];
var SND_HINT = {
  'ปุ่ม': 'ปุ่มเสียงในหน้าส่งสัญญาณ · รหัสเช่น 1, 2, 1_1 (ไม่ซ้ำกัน)',
  'เสียงตามเวลา': 'เสียงที่เล่นพร้อมเสียงเปิด-ปิด ใช้ในตารางเวลาและปุ่มเสียงพิเศษ',
  'ระบบ': 'รหัส intro = เสียงเปิด · outro = เสียงปิด',
  'พนักงาน': 'รหัส = รหัสพนักงาน · ชื่อที่แสดง = ชื่อ · ไฟล์ = เสียงอ่านรหัสนั้น',
  'สถานที่': 'รหัส = ชื่อสถานที่ · ไฟล์ = เสียงอ่านชื่อสถานที่',
  'แคชเชียร์': 'รหัส = ชื่อช่อง เช่น แคชเชียร์ 1 · ไฟล์ = เสียงอ่านชื่อช่อง',
  'ประเภทงดรับ': 'รหัส = ประเภท เช่น งดรับเงินสด · ไฟล์ = เสียงประกาศประเภทนั้น',
  'เวลา': 'ตารางเวลาอัตโนมัติบน TV · รหัส = เวลา HH:MM · ค่าเพิ่มเติม = รหัสเสียงที่จะเล่น (เช่น 1930)',
  'ตั้งค่า': 'daytime = ทุกกี่นาที · daytimeStart/daytimeEnd = ช่วงเวลาเริ่ม–สิ้นสุด (HH:MM) · daytimeKey = รหัสเสียง'
};
function sndNeedFile(t) { return t !== 'เวลา' && t !== 'ตั้งค่า'; }

function sndEnsureMqtt() {
  if (SND.client || typeof mqtt === 'undefined') return;
  try { SND.client = mqtt.connect('wss://broker.hivemq.com:8884/mqtt'); } catch (e) {}
}
function muNotify() {
  try { if (SND.client && SND.client.connected) SND.client.publish(MU.MQ, JSON.stringify({ mode: 'refresh' })); } catch (e) {}
}
/* ----- ตั้งค่าเสียง (Admin) ----- */
var SND_OTHER = ['ระบบ', 'พนักงาน', 'สถานที่', 'แคชเชียร์', 'ประเภทงดรับ'];
$('#sFilter').innerHTML = '<option value="">ทุกประเภท</option>' + SND_OTHER.map(function (t) { return '<option>' + t + '</option>'; }).join('');
$('#sdType').innerHTML = SND_TYPES.map(function (t) { return '<option>' + t + '</option>'; }).join('');
async function sndLoadAdmin() {
  $('#sBody').innerHTML = '<tr><td colspan="7" class="muted">กำลังโหลด…</td></tr>';
  sndEnsureMqtt();
  call('musicList').then(function (r) {                  // ความดังเสียงประกาศ
    if (!MU.avDrag) { MU.avol = r.avol; $('#muAVol').value = r.avol; $('#muAVolTxt').textContent = r.avol + '%'; }
  }).catch(function () {});
  try {
    var r = await call('listSounds');
    var baseRecv = pageUrl('receiver.html', r.receiverUrl);
    r.receiverUrl = window.CMUCOOP_BRANCH ? window.CMUCOOP_BRANCH.url(baseRecv) : baseRecv;
    SND.all = r.rows; $('#sRecv').value = r.receiverUrl; $('#sRecvOpen').href = r.receiverUrl;
    sndRenderAdmin();
  } catch (e) { toast(e.message, true); }
}
function sndFile(x) { return x.id ? '<button class="btn ghost small" data-a="play" data-i="' + esc(x.id) + '"> ฟัง</button> ' + esc(x.file) : '<span class="tag">ยังไม่มีไฟล์</span>'; }
function sndSt(x) { return '<td>' + (x.on ? 'ใช้งาน' : 'ปิด') + '</td>'; }
function sndActs(x) { return '<td class="act"><div class="actw"><button class="btn ghost small" data-a="edit" data-r="' + x.row + '">แก้ไข</button><button class="btn danger small" data-a="del" data-r="' + x.row + '">ลบ</button></div></td>'; }
function sndFill(sel, list, fn, cols, empty) { $(sel).innerHTML = list.map(fn).join('') || '<tr><td colspan="' + cols + '" class="muted">' + empty + '</td></tr>'; }
function sndSoundByKey(k) { return SND.all.filter(function (x) { return (x.type === 'ปุ่ม' || x.type === 'เสียงตามเวลา') && x.code === k; })[0]; }
function sndTypeOpts(t) {
  return SND.all.filter(function (y) { return y.type === t; }).map(function (y) {
    return '<option value="' + esc(y.code) + '">' + esc(y.code) + ' · ' + esc(y.label) + (y.file ? ' — ' + esc(y.file) : '') + '</option>'; }).join('');
}
function sndKeyOptions(cur) {
  var h = '<optgroup label="ปุ่มประกาศ">' + sndTypeOpts('ปุ่ม') + '</optgroup><optgroup label="เสียงตามเวลา">' + sndTypeOpts('เสียงตามเวลา') + '</optgroup>';
  if (cur && !sndSoundByKey(cur)) h = '<option value="' + esc(cur) + '">' + esc(cur) + ' (ไม่พบเสียง)</option>' + h;
  return h;
}
function sndRenderAdmin() {
  var A = SND.all, by = function (t) { return A.filter(function (x) { return x.type === t; }); };
  var sndScopeTag = function (x) { return x.allBranches ? ' <span class="tag">ทุกสาขา</span>' : ''; };
  var sndLoopTag = function (n) { return n > 1 ? ' <span class="tag">วน ' + n + ' รอบ</span>' : ''; };
  sndFill('#sBodyBtn', by('ปุ่ม'), function (x) {
    return '<tr><td><b>' + esc(x.code) + '</b></td><td>' + esc(x.label) + sndLoopTag(sndParseLoop(x.value)) + sndScopeTag(x) + '</td><td>' + sndFile(x) + '</td>' + sndSt(x) + sndActs(x) + '</tr>';
  }, 5, 'ยังไม่มีปุ่ม');
  var sch = by('เวลา').sort(function (a, b) { return a.code < b.code ? -1 : a.code > b.code ? 1 : 0; });
  sndFill('#sBodySch', sch, function (x) {
    var sv = sndParseSch(x.value), s = sndSoundByKey(sv.key);
    return '<tr><td><b>' + esc(x.code) + ' น.</b></td><td>' + sndDateSummaryHtml(sv) + '</td><td><b>' + esc(sv.key) + '</b>' + (s ? ' · ' + esc(s.label) : ' <span class="tag">ไม่พบเสียงรหัสนี้</span>') + sndLoopTag(sv.loopCount || 1) +
      '</td><td>' + (s ? sndFile(s) : '-') + '</td>' + sndSt(x) + sndActs(x) + '</tr>';
  }, 6, 'ยังไม่มีเวลาที่ตั้งไว้');
  sndFill('#sBodyTimed', by('เสียงตามเวลา'), function (x) {
    return '<tr><td><b>' + esc(x.code) + '</b></td><td>' + esc(x.label) + sndLoopTag(sndParseLoop(x.value)) + sndScopeTag(x) + '</td><td>' + sndFile(x) + '</td>' + sndSt(x) + sndActs(x) + '</tr>';
  }, 5, 'ยังไม่มีไฟล์เสียง');
  var f = $('#sFilter').value, oth = A.filter(function (x) { return SND_OTHER.indexOf(x.type) >= 0 && (!f || x.type === f); });
  sndFill('#sBody', oth, function (x) {
    return '<tr><td>' + esc(x.type) + '</td><td>' + esc(x.code) + '</td><td>' + esc(x.label) + sndScopeTag(x) + '</td><td>' + esc(x.value) + '</td><td>' + sndFile(x) + '</td>' + sndSt(x) + sndActs(x) + '</tr>';
  }, 7, 'ไม่มีรายการ');
  var reps = sndRepeatRows();
  sndFill('#sBodyRep', reps, function (r) {
    var s = sndSoundByKey(r.key);
    return '<tr><td><b>' + esc(r.start) + '–' + esc(r.end) + ' น.</b></td><td>ทุก ' + esc(r.interval) + ' นาที</td><td>' + sndDateSummaryHtml(r) + '</td><td><b>' + esc(r.key) + '</b>' +
      (s ? ' · ' + esc(s.label) : ' <span class="tag">ไม่พบเสียงรหัสนี้</span>') + sndLoopTag(r.loopCount || 1) +
      '</td><td>' + (s ? sndFile(s) : '-') + '</td><td>' + (r.on ? 'ใช้งาน' : 'ปิด') + '</td>' +
      '<td class="act"><div class="actw"><button class="btn ghost small" data-a="editRep" data-id="' + esc(r.id) + '">แก้ไข</button>' +
      '<button class="btn danger small" data-a="delRep" data-id="' + esc(r.id) + '">ลบ</button></div></td></tr>';
  }, 7, 'ยังไม่มีรายการประกาศซ้ำ');
}
function sndCfgPanel(p) {
  document.querySelectorAll('#cfgNav button').forEach(function (b) { b.classList.toggle('on', b.dataset.cp === p); });
  ['btn', 'sch', 'timed', 'other'].forEach(function (k) { $('#cp-' + k).classList.toggle('hidden', k !== p); });
}
$('#cfgNav').addEventListener('click', function (e) { var b = e.target.closest('button[data-cp]'); if (b) sndCfgPanel(b.dataset.cp); });

async function sndReload() { await sndLoadAdmin(); }
function sndFmtThaiDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + (parseInt(m[1], 10) + 543) : String(iso || '');
}
function sndNormDateRule(o) {
  var iso = /^\d{4}-\d{2}-\d{2}$/;
  var dm = o && (o.dateMode === 'dates' || o.dateMode === 'range') ? o.dateMode : 'forever';
  if (dm === 'dates') {
    var seen = {}, list = [];
    (Array.isArray(o.dates) ? o.dates : []).forEach(function (d) {
      d = String(d || '').trim();
      if (iso.test(d) && !seen[d]) { seen[d] = 1; list.push(d); }
    });
    list.sort();
    return { dateMode: 'dates', dates: list };
  }
  if (dm === 'range') {
    var f = iso.test(String(o.dateFrom || '')) ? String(o.dateFrom) : '';
    var t = iso.test(String(o.dateTo || '')) ? String(o.dateTo) : '';
    return { dateMode: 'range', dateFrom: f, dateTo: t };
  }
  return { dateMode: 'forever' };
}
function sndClampLoop(v) {
  var n = parseInt(v, 10) || 1;
  return n < 1 ? 1 : n > 10 ? 10 : n;
}
function sndParseLoop(val) {
  var raw = String(val || '').trim();
  if (!raw) return 1;
  if (raw.charAt(0) === '{') {
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        if (Object.prototype.hasOwnProperty.call(o, 'loop') && !o.loop) return 1;
        if (o.loopCount != null) return sndClampLoop(o.loopCount);
      }
    } catch (_) {}
    return 1;
  }
  var m = /^loop:(\d+)$/i.exec(raw);
  if (m) return sndClampLoop(m[1]);
  if (/^\d+$/.test(raw)) return sndClampLoop(raw);
  return 1;
}
function sndBindLoopCtrl(chkSel, numSel) {
  var chk = $(chkSel), num = $(numSel);
  if (!chk || !num) return;
  chk.addEventListener('change', function () {
    num.disabled = !chk.checked;
    if (chk.checked && (parseInt(num.value, 10) || 0) < 2) num.value = '2';
  });
}
function sndSetLoopCtrl(chkSel, numSel, loopCount) {
  var chk = $(chkSel), num = $(numSel);
  if (!chk || !num) return;
  var n = sndClampLoop(loopCount);
  chk.checked = n > 1;
  num.value = String(n > 1 ? n : 2);
  num.disabled = !chk.checked;
}
function sndReadLoopCtrl(chkSel, numSel) {
  var chk = $(chkSel), num = $(numSel);
  if (!chk || !chk.checked) return 1;
  return Math.max(2, sndClampLoop(num ? num.value : 2));
}
sndBindLoopCtrl('#sdLoop', '#sdLoopCount');
sndBindLoopCtrl('#schLoop', '#schLoopCount');
sndBindLoopCtrl('#repLoop', '#repLoopCount');
function sndParseSch(val) {
  var raw = String(val || '').trim();
  if (raw.charAt(0) === '{') {
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object' && o.key) return Object.assign({ key: String(o.key), loopCount: o.loopCount != null ? sndClampLoop(o.loopCount) : 1 }, sndNormDateRule(o));
    } catch (_) {}
  }
  return { key: raw, loopCount: 1, dateMode: 'forever' };
}
function sndDateSummaryHtml(r) {
  var dr = sndNormDateRule(r);
  if (dr.dateMode === 'dates') {
    if (!dr.dates.length) return '<span class="muted">ไม่ระบุวันที่</span>';
    var full = dr.dates.map(sndFmtThaiDate).join(', ');
    var shown = dr.dates.length <= 2 ? full : dr.dates.slice(0, 2).map(sndFmtThaiDate).join(', ') + ' (+' + (dr.dates.length - 2) + ' วัน)';
    return '<span title="' + esc(full) + '">' + esc(shown) + '</span>';
  }
  if (dr.dateMode === 'range') {
    var a = dr.dateFrom ? sndFmtThaiDate(dr.dateFrom) : 'เริ่มต้น', b = dr.dateTo ? sndFmtThaiDate(dr.dateTo) : 'ไม่มีกำหนด';
    return '<span>' + esc(a + ' – ' + b) + '</span>';
  }
  return '<span class="muted">ตลอดไป</span>';
}
function sndDateUi(prefix) {
  var mode = $('#' + prefix + 'DateMode').value;
  $('#' + prefix + 'DatesWrap').classList.toggle('hidden', mode !== 'dates');
  $('#' + prefix + 'RangeWrap').classList.toggle('hidden', mode !== 'range');
}
function sndRenderDateChips(prefix) {
  var arr = SND[prefix + 'Dates']; arr.sort();
  var cnt = $('#' + prefix + 'DateCount'), chips = $('#' + prefix + 'DateChips');
  if (cnt) cnt.textContent = arr.length ? 'เลือกแล้ว ' + arr.length + ' วัน' : 'ยังไม่ได้เพิ่มวันที่';
  if (!chips) return;
  chips.innerHTML = arr.map(function (d) {
    return '<span class="sch-chip">' + esc(sndFmtThaiDate(d)) + ' <button type="button" data-rm-date="' + esc(d) + '" aria-label="ลบวันที่">×</button></span>';
  }).join('') || '<span class="muted">เลือกวันที่ด้านบนแล้วกด "+ เพิ่มวันที่" (เพิ่มได้หลายวัน)</span>';
}
function sndPushDate(prefix, val) {
  var d = String(val || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  var arr = SND[prefix + 'Dates'];
  if (arr.indexOf(d) < 0) arr.push(d);
  sndRenderDateChips(prefix);
  return true;
}
function sndBindDateControls(prefix) {
  $('#' + prefix + 'DateMode').addEventListener('change', function () { sndDateUi(prefix); });
  $('#' + prefix + 'DateAddBtn').addEventListener('click', function () {
    if (!sndPushDate(prefix, $('#' + prefix + 'DateAdd').value)) { toast('กรุณาเลือกวันที่ก่อนกดเพิ่ม', true); $('#' + prefix + 'DateAdd').focus(); return; }
    $('#' + prefix + 'DateAdd').value = '';
  });
  $('#' + prefix + 'DateAdd').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); $('#' + prefix + 'DateAddBtn').click(); }
  });
  $('#' + prefix + 'DateChips').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-rm-date]'); if (!b) return;
    SND[prefix + 'Dates'] = SND[prefix + 'Dates'].filter(function (d) { return d !== b.dataset.rmDate; });
    sndRenderDateChips(prefix);
  });
}
function sndFillDateControls(prefix, rule) {
  var dr = sndNormDateRule(rule);
  $('#' + prefix + 'DateMode').value = dr.dateMode;
  SND[prefix + 'Dates'] = dr.dateMode === 'dates' ? dr.dates.slice() : [];
  $('#' + prefix + 'DateAdd').value = '';
  $('#' + prefix + 'DateFrom').value = dr.dateMode === 'range' ? (dr.dateFrom || '') : '';
  $('#' + prefix + 'DateTo').value = dr.dateMode === 'range' ? (dr.dateTo || '') : '';
  sndDateUi(prefix);
  sndRenderDateChips(prefix);
}
function sndReadDateControls(prefix) {
  var mode = $('#' + prefix + 'DateMode').value;
  if (mode === 'dates') {
    var pending = $('#' + prefix + 'DateAdd').value.trim();
    if (pending) { sndPushDate(prefix, pending); $('#' + prefix + 'DateAdd').value = ''; }
    if (!SND[prefix + 'Dates'].length) { toast('กรุณาเลือกวันที่ประกาศอย่างน้อย 1 วัน', true); $('#' + prefix + 'DateAdd').focus(); return null; }
    return { dateMode: 'dates', dates: SND[prefix + 'Dates'].slice() };
  }
  if (mode === 'range') {
    var f = $('#' + prefix + 'DateFrom').value.trim(), t = $('#' + prefix + 'DateTo').value.trim();
    if (!f && !t) { toast('กรุณาระบุวันเริ่มต้นหรือวันสิ้นสุด', true); $('#' + prefix + 'DateFrom').focus(); return null; }
    if (f && t && f > t) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด', true); $('#' + prefix + 'DateFrom').focus(); return null; }
    return { dateMode: 'range', dateFrom: f, dateTo: t };
  }
  return { dateMode: 'forever' };
}
sndBindDateControls('sch');
sndBindDateControls('rep');
function sndRepeatRows() {
  var A = SND.all, hhmm = /^([01][0-9]|2[0-3]):[0-5][0-9]$/, out = [];
  var findCfg = function (code) { return A.filter(function (x) { return x.type === 'ตั้งค่า' && x.code === code; })[0]; };
  var d = findCfg('daytime');
  if (d) {
    var dk = findCfg('daytimeKey'), ds = findCfg('daytimeStart'), de = findCfg('daytimeEnd'), dd = findCfg('daytimeDate'), dl = findCfg('daytimeLoop');
    var dr = { dateMode: 'forever' };
    if (dd && dd.value) { try { dr = sndNormDateRule(JSON.parse(dd.value)); } catch (_) {} }
    out.push(Object.assign({
      id: 'daytime', legacy: true, row: d.row, code: 'daytime',
      key: dk && dk.value ? dk.value : '3',
      start: ds && hhmm.test(ds.value) ? ds.value : '09:00',
      end: de && hhmm.test(de.value) ? de.value : '19:00',
      interval: Math.max(1, parseInt(d.value, 10) || 30),
      loopCount: dl ? sndClampLoop(dl.value) : 1,
      on: !!d.on
    }, dr));
  }
  A.filter(function (x) { return x.type === 'ตั้งค่า' && x.code.indexOf('repeat_') === 0; }).forEach(function (x) {
    try {
      var v = JSON.parse(x.value || '{}');
      if (v && v.key && hhmm.test(v.start || '') && hhmm.test(v.end || '')) {
        out.push(Object.assign({ id: x.code, legacy: false, row: x.row, code: x.code, key: String(v.key), start: v.start, end: v.end, interval: Math.max(1, parseInt(v.interval, 10) || 30), loopCount: v.loopCount != null ? sndClampLoop(v.loopCount) : 1, on: !!x.on }, sndNormDateRule(v)));
      }
    } catch (_) {}
  });
  return out;
}
function sndOpenRep(r) {
  SND.editRep = r || null;
  $('#repTitle').textContent = r ? 'แก้ไขประกาศซ้ำอัตโนมัติ' : 'เพิ่มประกาศซ้ำอัตโนมัติ';
  var kv = r ? r.key : '';
  $('#repKey').innerHTML = sndKeyOptions(kv);
  $('#repKey').value = kv || ($('#repKey').options[0] ? $('#repKey').options[0].value : '');
  $('#repStart').value = r ? r.start : '09:00';
  $('#repEnd').value = r ? r.end : '19:00';
  $('#repInt').value = r ? String(r.interval) : '30';
  $('#repStatus').value = r && !r.on ? 'ปิด' : 'ใช้งาน';
  sndSetLoopCtrl('#repLoop', '#repLoopCount', r ? r.loopCount : 1);
  sndFillDateControls('rep', r || { dateMode: 'forever' });
  $('#repModal').classList.remove('hidden');
}
$('#sAddRep').addEventListener('click', function () { sndOpenRep(null); });
$('#repCancel').addEventListener('click', function () { $('#repModal').classList.add('hidden'); });
$('#repSave').addEventListener('click', function () {
  var key = $('#repKey').value, st = $('#repStart').value.trim(), en = $('#repEnd').value.trim(), iv = Math.round(Number($('#repInt').value.trim())), status = $('#repStatus').value;
  var hhmm = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  if (!key) { toast('กรุณาเลือกเสียงที่จะเล่น', true); return; }
  if (!hhmm.test(st) || !hhmm.test(en)) { toast('กรุณาเลือกเวลาเริ่มต้นและเวลาสิ้นสุดให้ถูกต้อง', true); return; }
  if (!(iv >= 1 && iv <= 720)) { toast('ช่วงนาทีต้องอยู่ระหว่าง 1–720 นาที', true); return; }
  var dr = sndReadDateControls('rep'); if (!dr) return;
  var lp = sndReadLoopCtrl('#repLoop', '#repLoopCount');
  var e0 = SND.editRep;
  busy(this, async function () {
    if (e0 && e0.legacy) {
      var findCfg = function (code) { return SND.all.filter(function (x) { return x.type === 'ตั้งค่า' && x.code === code; })[0]; };
      var d = findCfg('daytime'), dk = findCfg('daytimeKey'), ds = findCfg('daytimeStart'), de = findCfg('daytimeEnd'), dd = findCfg('daytimeDate'), dl = findCfg('daytimeLoop');
      await call('saveSound', { row: d ? d.row : 0, type: 'ตั้งค่า', code: 'daytime', label: 'ประกาศซ้ำช่วง ' + st + '–' + en + ' (ทุก ' + iv + ' นาที)', value: String(iv), status: status });
      await call('saveSound', { row: dk ? dk.row : 0, type: 'ตั้งค่า', code: 'daytimeKey', label: 'เสียงที่เล่นในช่วงประกาศซ้ำ (ค่าเพิ่มเติม = รหัสเสียง)', value: key, status: 'ใช้งาน' });
      await call('saveSound', { row: ds ? ds.row : 0, type: 'ตั้งค่า', code: 'daytimeStart', label: 'เวลาเริ่มต้นประกาศซ้ำ', value: st, status: 'ใช้งาน' });
      await call('saveSound', { row: de ? de.row : 0, type: 'ตั้งค่า', code: 'daytimeEnd', label: 'เวลาสิ้นสุดประกาศซ้ำ', value: en, status: 'ใช้งาน' });
      await call('saveSound', { row: dd ? dd.row : 0, type: 'ตั้งค่า', code: 'daytimeDate', label: 'วันที่ประกาศซ้ำ', value: JSON.stringify(dr), status: 'ใช้งาน' });
      await call('saveSound', { row: dl ? dl.row : 0, type: 'ตั้งค่า', code: 'daytimeLoop', label: 'จำนวนรอบวนลูปประกาศซ้ำ', value: String(lp), status: 'ใช้งาน' });
    } else {
      var code = e0 ? e0.code : ('repeat_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
      var valObj = Object.assign({ key: key, start: st, end: en, interval: iv }, dr);
      if (lp > 1) valObj.loopCount = lp;
      var val = JSON.stringify(valObj);
      await call('saveSound', { row: e0 ? e0.row : 0, type: 'ตั้งค่า', code: code, label: 'ประกาศซ้ำ ' + st + '–' + en + ' (ทุก ' + iv + ' นาที)', value: val, status: status });
    }
    $('#repModal').classList.add('hidden');
    toast(e0 ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มประกาศซ้ำแล้ว');
    await sndReload();
  });
});
/* ----- แก้ไขตารางเวลา (เพิ่มได้หลายเวลาต่อเสียง) ----- */
function sndRenderSchChips() {
  SND.schTimes.sort();
  var chips = $('#schTimeChips'), cnt = $('#schTimeCount');
  if (cnt) cnt.textContent = SND.schTimes.length ? 'เลือกแล้ว ' + SND.schTimes.length + ' เวลา' : 'ยังไม่ได้เพิ่มเวลา';
  if (!chips) return;
  chips.innerHTML = SND.schTimes.map(function (t) {
    return '<span class="sch-chip">' + esc(t) + ' น. <button type="button" data-rm-time="' + esc(t) + '" aria-label="ลบเวลา ' + esc(t) + '">×</button></span>';
  }).join('') || '<span class="muted">เลือกเวลาด้านบนแล้วกด "+ เพิ่มเวลานี้" (เพิ่มได้หลายเวลา)</span>';
}
function sndPushSchTime(val) {
  var t = String(val || '').trim();
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t)) return false;
  if (SND.schTimes.indexOf(t) < 0) SND.schTimes.push(t);
  sndRenderSchChips();
  return true;
}
$('#schTimeAddBtn').addEventListener('click', function () {
  if (!sndPushSchTime($('#schTimeAdd').value)) { toast('กรุณาเลือกเวลาก่อนกดเพิ่ม', true); $('#schTimeAdd').focus(); return; }
  $('#schTimeAdd').value = ''; $('#schTimeAdd').focus();
});
$('#schTimeAdd').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); $('#schTimeAddBtn').click(); }
});
$('#schTimeChips').addEventListener('click', function (e) {
  var b = e.target.closest('button[data-rm-time]'); if (!b) return;
  SND.schTimes = SND.schTimes.filter(function (t) { return t !== b.dataset.rmTime; });
  sndRenderSchChips();
});
function sndOpenSch(x) {
  SND.editSch = x || null;
  SND.schTimes = [];
  var sv = x ? sndParseSch(x.value) : { key: '', dateMode: 'forever' };
  $('#schTitle').textContent = x ? 'แก้ไขเวลาประกาศ ' + x.code : 'เพิ่มประกาศตามเวลา';
  var sel = '<optgroup label="เสียงตามเวลา">' + sndTypeOpts('เสียงตามเวลา') + '</optgroup><optgroup label="ปุ่มประกาศ">' + sndTypeOpts('ปุ่ม') + '</optgroup>';
  if (x && !sndSoundByKey(sv.key)) sel = '<option value="' + esc(sv.key) + '">' + esc(sv.key) + ' (ไม่พบเสียง)</option>' + sel;
  $('#schKey').innerHTML = sel;
  $('#schTime').value = x ? x.code : ''; $('#schTimeAdd').value = '';
  $('#schKey').value = x ? sv.key : ($('#schKey').options[0] ? $('#schKey').options[0].value : '');
  $('#schStatus').value = x && !x.on ? 'ปิด' : 'ใช้งาน';
  $('#schSingleWrap').classList.toggle('hidden', !x);
  $('#schMultiWrap').classList.toggle('hidden', !!x);
  sndSetLoopCtrl('#schLoop', '#schLoopCount', sv.loopCount || 1);
  sndFillDateControls('sch', sv);
  if (!x) sndRenderSchChips();
  $('#schModal').classList.remove('hidden');
}
$('#sAddSch').addEventListener('click', function () { sndOpenSch(null); });
$('#schCancel').addEventListener('click', function () { $('#schModal').classList.add('hidden'); });
$('#schSave').addEventListener('click', function () {
  var key = $('#schKey').value, e0 = SND.editSch, st = $('#schStatus').value;
  if (!key) { toast('กรุณาเลือกเสียงที่จะประกาศ', true); return; }
  var dr = sndReadDateControls('sch'); if (!dr) return;
  var lp = sndReadLoopCtrl('#schLoop', '#schLoopCount');
  var schObj = Object.assign({ key: key }, dr);
  if (lp > 1) schObj.loopCount = lp;
  var storedVal = (dr.dateMode === 'forever' && lp <= 1) ? key : JSON.stringify(schObj);
  if (e0) {
    busy(this, async function () {
      await call('saveSound', { row: e0.row, type: 'เวลา', code: $('#schTime').value, label: 'เล่นเสียงรหัส ' + key, value: storedVal, status: st });
      $('#schModal').classList.add('hidden'); toast('บันทึกแล้ว');
      await sndReload();
    });
    return;
  }
  var pending = $('#schTimeAdd').value.trim();
  if (pending) { sndPushSchTime(pending); $('#schTimeAdd').value = ''; }
  if (!SND.schTimes.length) { toast('กรุณาเลือกเวลาที่จะประกาศอย่างน้อย 1 เวลา', true); $('#schTimeAdd').focus(); return; }
  var existing = SND.all.filter(function (x) { return x.type === 'เวลา'; }).map(function (x) { return x.code; });
  var dups = SND.schTimes.filter(function (t) { return existing.indexOf(t) >= 0; });
  if (dups.length) { toast('เวลานี้มีในตารางแล้ว: ' + dups.join(', ') + ' (กรุณาลบออกหรือแก้ไขรายการเดิม)', true); return; }
  var times = SND.schTimes.slice();
  busy(this, async function () {
    for (var i = 0; i < times.length; i++) {
      await call('saveSound', { row: 0, type: 'เวลา', code: times[i], label: 'เล่นเสียงรหัส ' + key, value: storedVal, status: st });
    }
    $('#schModal').classList.add('hidden');
    toast('เพิ่มประกาศแล้ว ' + times.length + ' เวลา');
    await sndReload();
  });
});
$('#sAddBtn').addEventListener('click', function () { sndOpenEdit(null, 'ปุ่ม'); });
$('#sAddTimed').addEventListener('click', function () { sndOpenEdit(null, 'เสียงตามเวลา'); });
$('#sFilter').addEventListener('change', sndRenderAdmin);
$('#sRecvCopy').addEventListener('click', function () { copyField('#sRecv', 'คัดลอกลิงก์แล้ว'); });
/* ----- ตัวออกแบบหน้าจอ TV และพรีวิว ----- */
initTvDesigner();
function sndRow(r) { return SND.all.filter(function (x) { return x.row === Number(r); })[0]; }

$('#st-sound').addEventListener('click', async function (e) {
  var b = e.target.closest('button[data-a]'); if (!b) return;
  if (b.dataset.a === 'play') {
    b.disabled = true;
    try { var d = await call('adminSoundAudio', b.dataset.i); new Audio(d).play(); } catch (err) { toast(err.message, true); }
    b.disabled = false;
  } else if (b.dataset.a === 'editRep') {
    var rp = sndRepeatRows().filter(function (x) { return x.id === b.dataset.id; })[0];
    if (rp) sndOpenRep(rp);
  } else if (b.dataset.a === 'delRep') {
    var rd = sndRepeatRows().filter(function (x) { return x.id === b.dataset.id; })[0];
    if (!rd) return;
    if (!confirm('ลบรายการประกาศซ้ำนี้?\n\nช่วงเวลา ' + rd.start + '–' + rd.end + ' น. · ทุก ' + rd.interval + ' นาที')) return;
    try {
      await call('deleteSound', rd.row, rd.code);
      if (rd.legacy) {
        var extra = SND.all.filter(function (x) { return x.type === 'ตั้งค่า' && (x.code === 'daytimeKey' || x.code === 'daytimeStart' || x.code === 'daytimeEnd' || x.code === 'daytimeDate'); });
        for (var j = 0; j < extra.length; j++) { try { await call('deleteSound', extra[j].row, extra[j].code); } catch (_) {} }
      }
      toast('ลบรายการประกาศซ้ำแล้ว'); await sndReload();
    } catch (err) { toast(err.message, true); }
  } else if (b.dataset.a === 'edit') { var rx = sndRow(b.dataset.r); if (rx && rx.type === 'เวลา') sndOpenSch(rx); else sndOpenEdit(rx); }
  else if (b.dataset.a === 'del') {
    var x = sndRow(b.dataset.r); if (!x) return;
    if (!confirm('ลบรายการนี้?\n\n' + x.type + ' · ' + x.code + (x.label ? ' (' + x.label + ')' : '') + '\n\n(ไฟล์เสียงจะถูกลบถาวร)')) return;
    try { await call('deleteSound', x.row, x.code); toast('ลบแล้ว'); await sndReload(); }
    catch (err) { toast(err.message, true); }
  }
});
function sndSupportsLoop(t) { return t === 'ปุ่ม' || t === 'เสียงตามเวลา'; }
function sndTypeUi() {
  var t = $('#sdType').value;
  $('#sdHint').textContent = SND_HINT[t] || '';
  var need = sndNeedFile(t);
  var hasLoop = sndSupportsLoop(t);
  $('#sdFileRow').classList.toggle('hidden', !need);
  if ($('#sdAllBranchesRow')) $('#sdAllBranchesRow').classList.toggle('hidden', !need);
  if ($('#sdLoopRow')) $('#sdLoopRow').classList.toggle('hidden', !hasLoop);
  if ($('#sdValueWrap')) $('#sdValueWrap').classList.toggle('hidden', hasLoop);
}
$('#sdType').addEventListener('change', sndTypeUi);
function sndOpenEdit(x, preset) {
  SND.edit = x || null;
  $('#sdTitle').textContent = x ? 'แก้ไข: ' + x.type + ' ' + x.code : 'เพิ่มรายการ';
  $('#sdType').value = x ? x.type : (preset || $('#sFilter').value || 'ปุ่ม');
  $('#sdCode').value = x ? x.code : ''; $('#sdLabel').value = x ? x.label : '';
  $('#sdValue').value = x ? x.value : ''; $('#sdStatus').value = x && !x.on ? 'ปิด' : 'ใช้งาน';
  sndSetLoopCtrl('#sdLoop', '#sdLoopCount', x ? sndParseLoop(x.value) : 1);
  $('#sdFile').value = '';
  $('#sdCur').textContent = x && x.id ? 'ไฟล์ปัจจุบัน: ' + x.file + ' (เลือกไฟล์ใหม่เพื่อเปลี่ยน)' : '';
  if ($('#sdAllBranches')) $('#sdAllBranches').checked = !!(x && x.allBranches);
  sndTypeUi();
  $('#sndModal').classList.remove('hidden');
  $('#sdCode').focus();
}
$('#sAdd').addEventListener('click', function () { sndOpenEdit(null); });
$('#sdCancel').addEventListener('click', function () { $('#sndModal').classList.add('hidden'); });
function sndReadFile(f) {
  return new Promise(function (res, rej) {
    var fr = new FileReader();
    fr.onerror = function () { rej(new Error('อ่านไฟล์ไม่ได้')); };
    fr.onload = function () { res({ name: f.name, mime: f.type || 'audio/mpeg', data: String(fr.result).split(',')[1] }); };
    fr.readAsDataURL(f);
  });
}
$('#sdSave').addEventListener('click', function () {
  var t = $('#sdType').value;
  var val = $('#sdValue').value.trim();
  if (sndSupportsLoop(t)) {
    var lp = sndReadLoopCtrl('#sdLoop', '#sdLoopCount');
    val = lp > 1 ? JSON.stringify({ loop: true, loopCount: lp }) : '';
  }
  var p = { row: SND.edit ? SND.edit.row : 0, type: t, code: $('#sdCode').value.trim(), label: $('#sdLabel').value.trim(),
            value: val, status: $('#sdStatus').value,
            allBranches: sndNeedFile(t) && !!($('#sdAllBranches') && $('#sdAllBranches').checked) };
  var f = sndNeedFile(p.type) ? $('#sdFile').files[0] : null;
  busy(this, async function () {
    if (f) { if (f.size > 8 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 8 MB'); p.file = await sndReadFile(f); }
    await call('saveSound', p);
    $('#sndModal').classList.add('hidden'); toast('บันทึกแล้ว');
    await sndReload();
  });
});
$('#sImport').addEventListener('click', async function () {
  if (!confirm('นำเข้าไฟล์เสียงเดิมจากเว็บ GitHub เข้าระบบ?\n(เฉพาะรายการที่ยังไม่มีไฟล์ ใช้เวลาหลายนาที กรุณาอย่าปิดหน้านี้)')) return;
  this.disabled = true; var done = 0, miss = [], r;
  try {
    do {
      $('#sImpMsg').textContent = 'กำลังนำเข้า… สำเร็จแล้ว ' + done + ' ไฟล์';
      r = await call('soundImportLegacy'); done += r.done; miss = r.missing;
    } while (r.remaining > 0);
    $('#sImpMsg').textContent = 'นำเข้าเสร็จ: สำเร็จ ' + done + ' ไฟล์' + (miss.length ? ' · ไม่พบไฟล์ ' + miss.length + ' รายการ (' + miss.join(', ') + ') ให้อัปโหลดเอง' : '');
    await sndReload();
  } catch (e) { toast(e.message, true); $('#sImpMsg').textContent = ''; }
  this.disabled = false;
});


$('#muAVol').addEventListener('input', function () { MU.avDrag = true; $('#muAVolTxt').textContent = this.value + '%'; });
$('#muAVol').addEventListener('change', async function () {
  var v = Number(this.value);
  try { var r = await call('musicSetAnnounceVolume', v); MU.avol = r.avol; toast('ตั้งความดังเสียงประกาศ ' + r.avol + '%'); muNotify(); }
  catch (e) { toast(e.message, true); }
  MU.avDrag = false;
});

/* ============================ ประวัติการใช้งาน ============================ */
var HI = { cat: 'all', cats: [], rows: [] };
function openHistory() { HI.cat = 'all'; $('#hiQ').value = ''; loadHistory(); }
async function loadHistory() {
  $('#hiBody').innerHTML = '<tr><td colspan="5" class="muted">กำลังโหลด…</td></tr>';
  try {
    var r = await call('getActivity', HI.cat, 300);
    HI.cats = r.cats; HI.rows = r.rows; renderHistory();
  } catch (e) { $('#hiBody').innerHTML = '<tr><td colspan="5" class="muted">' + esc(e.message) + '</td></tr>'; toast(e.message, true); }
}
function renderHistory() {
  $('#hiNav').innerHTML = HI.cats.map(function (c) {
    return '<button class="' + (c.key === HI.cat ? 'on' : '') + '" data-hc="' + esc(c.key) + '">' + esc(c.label) + ' (' + c.count + ')</button>';
  }).join('');
  var q = $('#hiQ').value.trim().toLowerCase();
  var rows = HI.rows.filter(function (r) { return !q || [r.who, r.g, r.cat, r.action, r.detail].join(' ').toLowerCase().indexOf(q) >= 0; });
  $('#hiCount').textContent = 'แสดง ' + rows.length + (q ? ' / ' + HI.rows.length : '') + ' รายการ';
  $('#hiBody').innerHTML = rows.map(function (r) {
    return '<tr><td class="hirow-time">' + (r.ts ? fmt(r.ts) : '') + '</td><td>' + esc(r.who) + '</td><td>' + esc(r.g) + (r.cat ? ' / ' + esc(r.cat) : '') +
      '</td><td>' + esc(r.action) + '</td><td>' + esc(r.detail) + '</td></tr>';
  }).join('') || '<tr><td colspan="5" class="muted">ยังไม่มีประวัติ</td></tr>';
}
$('#hiNav').addEventListener('click', function (e) { var b = e.target.closest('button[data-hc]'); if (b) { HI.cat = b.dataset.hc; loadHistory(); } });
$('#hiQ').addEventListener('input', renderHistory);
$('#hiReload').addEventListener('click', loadHistory);
$('#hiClear').addEventListener('click', async function () {
  if (!S.me || S.me.role !== 'admin') return;
  var c = HI.cats.filter(function (x) { return x.key === HI.cat; })[0], label = c ? c.label : 'ทั้งหมด';
  var all = HI.cat === 'all';
  if (!confirm('ล้างประวัติการใช้งาน' + (all ? 'ทั้งหมด' : 'หมวด "' + label + '"') + ' ?\n\n(ลบแล้วกู้คืนไม่ได้)')) return;
  var btn = $('#hiClear'); btn.disabled = true;
  try {
    var r = await call('clearActivity', HI.cat);
    toast('ล้างประวัติแล้ว ' + r.removed + ' รายการ');
    await loadHistory();
  } catch (e) { toast(e.message, true); }
  btn.disabled = false;
});


/* ============================ เริ่มต้น ============================ */
function linkParams() {
  return new Promise(function (res) {
    try { google.script.url.getLocation(function (l) { res((l && l.parameter) || {}); }); }
    catch (e) { res({}); }
  });
}
(async function init() {
  var q = await linkParams();
  if (q.u && q.k) {                               // เข้าด้วยลิงก์ที่ Admin ออกให้
    try {
      var r = await call('loginByLink', q.u, q.k);
      S.token = r.token;
      try { sessionStorage.setItem('pm_tok', r.token); } catch (e) {}
      await startApp(r); return;
    } catch (e) { showLogin(e.message); return; }
  }
  if (S.token) {                                  // กู้เซสชันเดิมทันทีโดยไม่กะพริบหน้าล็อกอิน
    try { var me = await call('whoami'); await startApp(me); return; }
    catch (e) { showLogin(e.message); return; }
  }
  showLogin('');
})();

if (window.CMUCOOP_SYNC) {
  window.CMUCOOP_SYNC.on('portal', function () {
    if (S.me && !$('#st-cards').classList.contains('hidden')) stCardsLoad();
  }, { canRefresh: function () { return !window.CMUCOOP_SYNC.isEditing(); } });
  window.CMUCOOP_SYNC.on('users', function () {
    if (S.me && !$('#st-users').classList.contains('hidden')) loadUsers();
  }, { canRefresh: function () { return !window.CMUCOOP_SYNC.isEditing(); } });
  window.CMUCOOP_SYNC.on('sound', function () {
    if (S.me && !$('#st-sound').classList.contains('hidden')) sndLoadAdmin();
  }, {
    branch: function () { return window.CMUCOOP_MEDIA_BRANCH || 'center'; },
    canRefresh: function () { return !window.CMUCOOP_SYNC.isEditing(); }
  });
  window.CMUCOOP_SYNC.on('tv', function () {
    if (S.me && !$('#st-tv').classList.contains('hidden')) {
      if (typeof TVC !== 'undefined' && !TVC.dirty && !TVC.saving) tvLoad(true);
      loadBanners();
    }
  }, {
    branch: function () { return window.CMUCOOP_MEDIA_BRANCH || 'center'; },
    canRefresh: function () { return !window.CMUCOOP_SYNC.isEditing(); }
  });
  window.CMUCOOP_SYNC.on(['activity', 'users', 'portal', 'tv', 'sound', 'music', 'expiry', 'barcode', 'stock', 'market', 'assets'], function () {
    if (S.me && !$('#st-history').classList.contains('hidden')) loadHistory();
  }, { debounce: 600 });
}

/* ----- สำรอง / ย้ายข้อมูลแบบเลือกรายการได้ (Export / Import ระหว่าง GitHub <-> PHP) ----- */
(function initFullBackupUi() {
  var expBtn = $('#bkExportBtn'), expSt = $('#bkExportStatus'), incFiles = $('#bkIncludeFiles');
  var expList = $('#bkExportChecklist'), expAllBtn = $('#bkExpAll'), expNoneBtn = $('#bkExpNone');
  var impInput = $('#bkImportFile'), impBtn = $('#bkImportBtn'), impPrev = $('#bkImportPreview'), impSt = $('#bkImportStatus');
  var impBox = $('#bkImportBox'), impList = $('#bkImportChecklist'), impAllBtn = $('#bkImpAll'), impNoneBtn = $('#bkImpNone');
  if (!expBtn || !impBtn) return;

  var BK_CATS = [
    { id: 'users', label: 'ผู้ใช้งานและสิทธิ์', desc: 'บัญชีผู้ใช้, สิทธิ์, ลิงก์เข้าสู่ระบบ', tables: ['users', 'user_login_links'], kvRe: /^(ADMIN_RECOVERY|CSZ:)/ },
    { id: 'cards', label: 'การ์ดเมนูหลัก', desc: 'ลำดับการ์ด, ชื่อการ์ด, การ์ดกำหนดเอง', tables: [], kvRe: /^(CARD_|CUSTOM_CARDS|HIDDEN_CARDS)/ },
    { id: 'barcode', label: 'บาร์โค้ดสินค้า', desc: 'รายการบาร์เดี่ยว-บาร์แพ็ค, หมวดหมู่, ชุดสำรอง', tables: ['barcode_items', 'barcode_cats', 'backups', 'barcode_backup_items', 'barcode_backup_cats'], kvRe: /^BC_/ },
    { id: 'products', label: 'ฐานข้อมูลสินค้า', tables: [], kvRe: /^PRODUCT_DB_/ },
    { id: 'stock', label: 'สินค้าค้างสต็อก', desc: 'ข้อมูลสต็อก, หมวด, แท็ก, โน้ต, ประวัติ', tables: ['stock_data', 'stock_grp'], kvRe: /^(STOCK_|REV_stock)/ },
    { id: 'market', label: 'สำรวจราคาตลาด', desc: 'ข้อมูลสำรวจและเปรียบเทียบราคา', tables: ['market_data'], kvRe: /^MARKET_/ },
    { id: 'expiry', label: 'วันหมดอายุ', desc: 'ล็อตสินค้า, หมวดหมู่, สถานที่, ประวัติตรวจ', tables: ['expiry_lots', 'expiry_events', 'expiry_item_links', 'expiry_groups', 'expiry_locations', 'expiry_branch_groups'], kvRe: /^EXPIRY_/ },
    { id: 'assets', label: 'ทะเบียนสินทรัพย์', desc: 'รายการสินทรัพย์, ประวัติ และรูปภาพสินทรัพย์', tables: ['asset_items', 'asset_events'], kvRe: /^ASSETS_/, hasFiles: true },
    { id: 'sound', label: 'เสียงประกาศ', desc: 'ปุ่มเสียง, ตารางเวลา และไฟล์เสียงประกาศ', tables: ['sounds'], kvRe: /^(S1:)?(ANN_|SOUND_)/, hasFiles: true },
    { id: 'banners', label: 'หน้าแสดงผล TV / โฆษณา', desc: 'ตั้งค่าจอ TV และรูปแบนเนอร์โฆษณา', tables: ['banners'], kvRe: /^(S1:)?(TV_|BANNER_)/, hasFiles: true },
    { id: 'music', label: 'เพลงและคิวเพลง', desc: 'คิวเพลง, ความดัง, การตั้งค่าเพลง', tables: ['music_queue'], kvRe: /^(S1:)?MUSIC_/ },
    { id: 'log', label: 'ประวัติการใช้งานระบบ', desc: 'บันทึกการใช้งาน (Audit Log)', tables: ['log'], kvRe: null }
  ];

  function extractFidFromUrl(url) {
    var m = String(url || '').match(/(?:\/file\/|[?&](?:file|media)=)([a-zA-Z0-9._-]+)/);
    return m ? m[1] : '';
  }

  function collectCatFids(catId, tables) {
    var set = {};
    if (catId === 'banners') {
      (tables.banners || []).forEach(function (r) { if (r && r.id) set[String(r.id)] = true; });
    } else if (catId === 'sound') {
      (tables.sounds || []).forEach(function (r) { if (r && r.fid) set[String(r.fid)] = true; });
    } else if (catId === 'assets') {
      (tables.asset_items || []).forEach(function (r) {
        var fid = extractFidFromUrl(r && (r.image_url || r.imageUrl));
        if (fid) set[fid] = true;
      });
    }
    return Object.keys(set);
  }

  function matchKvRow(row, cat) {
    if (!cat.kvRe || !row) return false;
    var k = String(row.k != null ? row.k : (row.key != null ? row.key : ''));
    return cat.kvRe.test(k);
  }

  function countCatInTables(cat, tables, filesMap) {
    var rows = 0;
    cat.tables.forEach(function (t) { if (Array.isArray(tables[t])) rows += tables[t].length; });
    if (cat.kvRe && Array.isArray(tables.kv)) {
      tables.kv.forEach(function (r) { if (matchKvRow(r, cat)) rows++; });
    }
    var fCount = 0;
    if (cat.hasFiles) {
      var fids = collectCatFids(cat.id, tables);
      if (filesMap) {
        fids.forEach(function (fid) { if (filesMap[fid]) fCount++; });
      } else {
        fCount = fids.length;
      }
    }
    return { rows: rows, files: fCount };
  }

  function buildFilteredPayload(srcTables, srcFiles, selectedIds) {
    var selSet = {};
    selectedIds.forEach(function (id) { selSet[id] = true; });
    var allSelected = BK_CATS.every(function (c) { return !!selSet[c.id]; });
    var outTables = {};
    var outFiles = {};
    if (allSelected) {
      Object.keys(srcTables || {}).forEach(function (t) { outTables[t] = srcTables[t]; });
      Object.keys(srcFiles || {}).forEach(function (fid) { outFiles[fid] = srcFiles[fid]; });
      return { tables: outTables, files: outFiles, partial: false, fids: Object.keys(outFiles) };
    }
    var selectedCats = BK_CATS.filter(function (c) { return !!selSet[c.id]; });
    selectedCats.forEach(function (cat) {
      cat.tables.forEach(function (t) {
        if (Array.isArray(srcTables[t])) outTables[t] = srcTables[t];
      });
    });
    if (Array.isArray(srcTables.kv)) {
      var kvRows = srcTables.kv.filter(function (r) {
        return selectedCats.some(function (cat) { return matchKvRow(r, cat); });
      });
      if (kvRows.length) outTables.kv = kvRows;
    }
    if (Array.isArray(srcTables.kv_chunks)) {
      var kvcRows = srcTables.kv_chunks.filter(function (r) {
        return selectedCats.some(function (cat) { return matchKvRow(r, cat); });
      });
      if (kvcRows.length) outTables.kv_chunks = kvcRows;
    }
    var fidSet = {};
    selectedCats.forEach(function (cat) {
      if (!cat.hasFiles) return;
      collectCatFids(cat.id, srcTables).forEach(function (fid) { fidSet[fid] = true; });
    });
    var fids = Object.keys(fidSet);
    if (srcFiles) {
      fids.forEach(function (fid) { if (srcFiles[fid]) outFiles[fid] = srcFiles[fid]; });
    }
    return { tables: outTables, files: outFiles, partial: true, fids: fids };
  }

  function getSelectedIds(container) {
    if (!container) return BK_CATS.map(function (c) { return c.id; });
    var out = [];
    container.querySelectorAll('input[type=checkbox][data-bk-cat]:checked').forEach(function (cb) {
      out.push(cb.dataset.bkCat);
    });
    return out;
  }

  function renderExportChecklist() {
    if (!expList) return;
    expList.innerHTML = BK_CATS.map(function (c) {
      return '<label class="bk-cat-item"><input type="checkbox" data-bk-cat="' + esc(c.id) + '" checked/><span class="bk-cat-meta"><span class="bk-cat-name">' + esc(c.label) + '</span><span class="bk-cat-sub">' + esc(c.desc) + '</span></span></label>';
    }).join('');
  }
  renderExportChecklist();

  if (expAllBtn) expAllBtn.addEventListener('click', function () {
    expList.querySelectorAll('input[type=checkbox]').forEach(function (cb) { cb.checked = true; });
  });
  if (expNoneBtn) expNoneBtn.addEventListener('click', function () {
    expList.querySelectorAll('input[type=checkbox]').forEach(function (cb) { cb.checked = false; });
  });

  var parsedBackup = null;

  function updateImpBtnState() {
    if (!parsedBackup) { impBtn.disabled = true; return; }
    var sel = getSelectedIds(impList);
    impBtn.disabled = sel.length === 0;
    impBtn.textContent = sel.length === BK_CATS.length ? 'นำเข้าข้อมูลทั้งหมด' : 'นำเข้าข้อมูลที่เลือก (' + sel.length + ' หมวด)';
  }

  function renderImportChecklist(obj) {
    if (!impList || !impBox) return;
    var tables = obj.tables || {};
    var filesMap = obj.files && typeof obj.files === 'object' ? obj.files : {};
    impList.innerHTML = BK_CATS.map(function (c) {
      var cnt = countCatInTables(c, tables, filesMap);
      var hasData = cnt.rows > 0 || cnt.files > 0;
      var sub = hasData
        ? cnt.rows.toLocaleString('th-TH') + ' รายการ' + (cnt.files ? ' · ' + cnt.files.toLocaleString('th-TH') + ' ไฟล์สื่อ' : '')
        : 'ไม่มีข้อมูลในไฟล์สำรองนี้';
      return '<label class="bk-cat-item' + (hasData ? '' : ' is-empty') + '"><input type="checkbox" data-bk-cat="' + esc(c.id) + '"' + (hasData ? ' checked' : ' disabled') + '/><span class="bk-cat-meta"><span class="bk-cat-name">' + esc(c.label) + '</span><span class="bk-cat-sub">' + esc(sub) + '</span></span></label>';
    }).join('');
    impBox.classList.remove('hidden');
    impList.querySelectorAll('input[type=checkbox]').forEach(function (cb) {
      cb.addEventListener('change', updateImpBtnState);
    });
    updateImpBtnState();
  }

  if (impAllBtn) impAllBtn.addEventListener('click', function () {
    impList.querySelectorAll('input[type=checkbox]:not(:disabled)').forEach(function (cb) { cb.checked = true; });
    updateImpBtnState();
  });
  if (impNoneBtn) impNoneBtn.addEventListener('click', function () {
    impList.querySelectorAll('input[type=checkbox]:not(:disabled)').forEach(function (cb) { cb.checked = false; });
    updateImpBtnState();
  });

  expBtn.addEventListener('click', async function () {
    if (!S.me || S.me.role !== 'admin') return;
    var selIds = getSelectedIds(expList);
    if (!selIds.length) { toast('กรุณาเลือกอย่างน้อย 1 รายการที่จะส่งออก', true); return; }
    expBtn.disabled = true;
    expSt.textContent = 'กำลังดึงข้อมูลจากฐานข้อมูล…';
    try {
      var data = await call('exportAllData');
      var allTables = data.tables || {};
      var filtered = buildFilteredPayload(allTables, null, selIds);
      var allFids = Array.isArray(data.fileIds) ? data.fileIds : [];
      var targetFids = filtered.partial ? filtered.fids : allFids;
      var files = {};
      if (incFiles && incFiles.checked && targetFids.length) {
        for (var i = 0; i < targetFids.length; i++) {
          expSt.textContent = 'กำลังส่งออกไฟล์สื่อ ' + (i + 1) + ' / ' + targetFids.length + '…';
          try {
            var f = await call('exportFileChunk', targetFids[i]);
            if (f && f.b64) files[f.fid] = { mime: f.mime, b64: f.b64 };
          } catch (_) {}
        }
      }
      var bundle = {
        format: data.format || 'cmucoop-full-backup-v1',
        runtime: data.runtime || 'unknown',
        exportedAt: data.exportedAt || Date.now(),
        exportedBy: data.exportedBy || (S.me ? S.me.name : ''),
        selectedCategories: selIds,
        tables: filtered.tables,
        files: files
      };
      var blob = new Blob([JSON.stringify(bundle)], { type: 'application/json;charset=utf-8' });
      var d = new Date();
      var stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      var fname = (filtered.partial ? 'cmucoop-backup-partial-' : 'cmucoop-backup-') + stamp + '.json';
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      var rowSum = Object.keys(bundle.tables).reduce(function (acc, k) { return acc + (Array.isArray(bundle.tables[k]) ? bundle.tables[k].length : 0); }, 0);
      var fCount = Object.keys(files).length;
      expSt.textContent = 'ส่งออกเรียบร้อยแล้ว: ' + fname + ' (' + selIds.length + ' หมวด · ' + rowSum.toLocaleString('th-TH') + ' แถว · ' + fCount + ' ไฟล์สื่อ)';
      toast('ส่งออกข้อมูลสำรองเรียบร้อยแล้ว');
    } catch (e) {
      expSt.textContent = 'ส่งออกไม่สำเร็จ: ' + e.message;
      toast(e.message, true);
    } finally {
      expBtn.disabled = false;
    }
  });

  impInput.addEventListener('change', function () {
    parsedBackup = null;
    impBtn.disabled = true;
    impSt.textContent = '';
    if (impBox) impBox.classList.add('hidden');
    var file = impInput.files && impInput.files[0];
    if (!file) { impPrev.textContent = ''; return; }
    impPrev.textContent = 'กำลังอ่านไฟล์สำรอง…';
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var obj = JSON.parse(String(reader.result || ''));
        if (!obj || obj.format !== 'cmucoop-full-backup-v1' || !obj.tables) {
          throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรองข้อมูลของระบบ CMUCOOP SUPPORT');
        }
        parsedBackup = obj;
        var rowSum = Object.keys(obj.tables).reduce(function (acc, k) { return acc + (Array.isArray(obj.tables[k]) ? obj.tables[k].length : 0); }, 0);
        var fCount = obj.files ? Object.keys(obj.files).length : 0;
        var dt = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString('th-TH') : '-';
        impPrev.textContent = 'ต้นทาง: ' + (obj.runtime || '-') + ' · ส่งออกเมื่อ: ' + dt + ' · รวมในไฟล์ ' + rowSum.toLocaleString('th-TH') + ' แถว · ' + fCount + ' ไฟล์สื่อ';
        renderImportChecklist(obj);
      } catch (e) {
        impPrev.textContent = 'อ่านไฟล์ไม่สำเร็จ: ' + e.message;
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  impBtn.addEventListener('click', async function () {
    if (!parsedBackup || !S.me || S.me.role !== 'admin') return;
    var selIds = getSelectedIds(impList);
    if (!selIds.length) { toast('กรุณาเลือกอย่างน้อย 1 รายการที่จะนำเข้า', true); return; }
    var selLabels = BK_CATS.filter(function (c) { return selIds.indexOf(c.id) >= 0; }).map(function (c) { return c.label; });
    var isFull = selIds.length === BK_CATS.length;
    var msg = isFull
      ? 'ยืนยันการนำเข้าข้อมูลทั้งหมด? ข้อมูลเดิมในฐานข้อมูลปัจจุบันจะถูกแทนที่ด้วยข้อมูลจากไฟล์สำรองนี้'
      : 'ยืนยันการนำเข้าเฉพาะหมวดที่เลือก (' + selLabels.length + ' หมวด)?\n\n• ' + selLabels.join('\n• ') + '\n\n(หมวดอื่นที่ไม่ได้เลือกจะคงข้อมูลเดิมไว้ ไม่ถูกลบ)';
    if (!confirm(msg)) return;
    impBtn.disabled = true;
    impSt.textContent = 'กำลังนำเข้าตารางข้อมูลที่เลือก…';
    try {
      var filtered = buildFilteredPayload(parsedBackup.tables || {}, parsedBackup.files || {}, selIds);
      var res = await call('importAllData', {
        format: parsedBackup.format,
        runtime: parsedBackup.runtime,
        exportedAt: parsedBackup.exportedAt,
        partial: filtered.partial,
        selectedLabels: selLabels,
        tables: filtered.tables
      });
      var files = filtered.files && typeof filtered.files === 'object' ? filtered.files : {};
      var fids = Object.keys(files);
      for (var i = 0; i < fids.length; i++) {
        var fid = fids[i], f = files[fid];
        if (!f || !f.b64) continue;
        impSt.textContent = 'กำลังนำเข้าไฟล์สื่อ ' + (i + 1) + ' / ' + fids.length + '…';
        await call('importFileChunk', fid, f.mime || 'application/octet-stream', f.b64);
      }
      impSt.textContent = 'นำเข้าข้อมูลเรียบร้อยแล้ว (' + selLabels.length + ' หมวด · ' + (res.importedRows || 0).toLocaleString('th-TH') + ' แถว · ' + fids.length + ' ไฟล์สื่อ) — กำลังรีเฟรชหน้า…';
      toast('นำเข้าข้อมูลที่เลือกเรียบร้อยแล้ว');
      setTimeout(function () { location.reload(); }, 1200);
    } catch (e) {
      impSt.textContent = 'นำเข้าไม่สำเร็จ: ' + e.message;
      toast(e.message, true);
      updateImpBtnState();
    }
  });
})();

/* ==================== ฐานข้อมูลสินค้ากลาง (st-products) ==================== */
(function () {
  var fileEl = $('#pdbFile');
  var modeEl = $('#pdbMode');
  var impBtn = $('#pdbImportBtn');
  var clrBtn = $('#pdbClearBtn');
  var prevMeta = $('#pdbPreviewMeta');
  var prevWrap = $('#pdbPreviewWrap');
  var prevBody = $('#pdbPreviewBody');
  var stEl = $('#pdbStatus');
  var srcExp = $('#pdbSrcExpiry');
  var srcBc = $('#pdbSrcBarcode');
  var effExp = $('#pdbEffExpiry');
  var effBc = $('#pdbEffBarcode');
  var saveCfgBtn = $('#pdbSaveCfgBtn');
  var cfgSt = $('#pdbCfgStatus');
  var useAllBtn = $('#pdbUseAllBtn');
  var useLegBtn = $('#pdbUseLegacyAllBtn');
  var sInput = $('#pdbSearchInput');
  var sBranch = $('#pdbSearchBranch');
  var sBtn = $('#pdbSearchBtn');
  var sMeta = $('#pdbSearchMeta');
  var sBody = $('#pdbSearchBody');
  if (!fileEl || !impBtn) return;

  var parsedRows = [];
  var parsedFileName = '';
  var xlsxPromise = null;

  function loadXlsxLib() {
    if (typeof XLSX !== 'undefined') return Promise.resolve();
    if (xlsxPromise) return xlsxPromise;
    xlsxPromise = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = 'assets/vendor/xlsx.full.min.js';
      sc.onload = function () { resolve(); };
      sc.onerror = function () { xlsxPromise = null; reject(new Error('โหลดไลบรารีอ่านไฟล์ Excel ไม่สำเร็จ')); };
      document.head.appendChild(sc);
    });
    return xlsxPromise;
  }

  function cleanNum(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    var s = String(v).replace(/,/g, '').trim();
    if (!s || s === '-') return 0;
    var n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }

  function normHeader(s) {
    return String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function detectColumns(grid) {
    var hdrRowIdx = -1;
    var cols = { group: -1, code: -1, name: -1, branch: -1, qty: -1, cost: -1, price: -1, status: -1, note: -1 };
    var maxScan = Math.min(grid.length, 15);
    for (var i = 0; i < maxScan; i++) {
      var row = grid[i];
      if (!Array.isArray(row)) continue;
      var found = { group: -1, code: -1, name: -1, branch: -1, qty: -1, cost: -1, price: -1, status: -1, note: -1 };
      for (var c = 0; c < row.length; c++) {
        var h = normHeader(row[c]);
        if (!h) continue;
        if (found.group < 0 && (h === 'กลุ่ม' || h === 'หมวด' || h === 'group' || h === 'category')) found.group = c;
        else if (found.code < 0 && (h === 'รหัส' || h === 'รหัสสินค้า' || h === 'บาร์โค้ด' || h === 'barcode' || h === 'code' || h === 'sku')) found.code = c;
        else if (found.name < 0 && (h === 'ชื่อสินค้า' || h === 'รายการ' || h === 'ชื่อรายการ' || h === 'name' || h === 'product')) found.name = c;
        else if (found.branch < 0 && (h === 'สาขา' || h === 'branch')) found.branch = c;
        else if (found.qty < 0 && (h === 'คงเหลือ' || h === 'จำนวน' || h === 'qty' || h === 'stock')) found.qty = c;
        else if (found.cost < 0 && (h === 'ต้นทุน' || h === 'cost')) found.cost = c;
        else if (found.price < 0 && (h === 'ราคา' || h === 'ราคาขาย' || h === 'price')) found.price = c;
        else if (found.status < 0 && (h === 'สถานะ' || h === 'status')) found.status = c;
        else if (found.note < 0 && (h === 'หมายเหตุ' || h === 'note' || h === 'remark')) found.note = c;
      }
      if (found.code >= 0 && found.name >= 0) {
        hdrRowIdx = i;
        cols = found;
        break;
      }
    }
    return { hdrRowIdx: hdrRowIdx, cols: cols };
  }

  function extractFromGrid(grid) {
    var det = detectColumns(grid);
    if (det.hdrRowIdx < 0) {
      throw new Error('ไม่พบหัวคอลัมน์ "รหัส" และ "ชื่อสินค้า" ในไฟล์นี้');
    }
    var cols = det.cols;
    var out = [];
    for (var i = det.hdrRowIdx + 1; i < grid.length; i++) {
      var r = grid[i];
      if (!Array.isArray(r) || !r.length) continue;
      var code = String(r[cols.code] == null ? '' : r[cols.code]).replace(/\s+/g, '').trim();
      var name = String(r[cols.name] == null ? '' : r[cols.name]).replace(/\s+/g, ' ').trim();
      if (!code && !name) continue;
      if (code === 'รหัส' && name === 'ชื่อสินค้า') continue;
      var group = cols.group >= 0 ? String(r[cols.group] == null ? '' : r[cols.group]).replace(/\s+/g, ' ').trim() : '';
      var branch = cols.branch >= 0 ? String(r[cols.branch] == null ? '' : r[cols.branch]).replace(/\s+/g, ' ').trim() : '';
      var qty = cols.qty >= 0 ? cleanNum(r[cols.qty]) : 0;
      var cost = cols.cost >= 0 ? cleanNum(r[cols.cost]) : 0;
      var price = cols.price >= 0 ? cleanNum(r[cols.price]) : 0;
      var status = cols.status >= 0 ? String(r[cols.status] == null ? '' : r[cols.status]).trim() : '';
      var note = cols.note >= 0 ? String(r[cols.note] == null ? '' : r[cols.note]).trim() : '';
      out.push([group, code, name, branch, qty, cost, price, status, note]);
    }
    return out;
  }

  async function parseProductFile(file) {
    var buf = await file.arrayBuffer();
    var headBytes = new Uint8Array(buf.slice(0, 2048));
    var headStr = new TextDecoder('utf-8', { fatal: false }).decode(headBytes).trim().toLowerCase();
    // ไฟล์ .xls ที่ส่งออกจากระบบ POS เป็นตาราง HTML (เช่น PStkall_*.xls)
    if (headStr.indexOf('<html') >= 0 || headStr.indexOf('<table') >= 0 || headStr.indexOf('<!doctype') >= 0) {
      var htmlText = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      var doc = new DOMParser().parseFromString(htmlText, 'text/html');
      var tbl = doc.querySelector('table');
      if (!tbl) throw new Error('ไม่พบตารางข้อมูลในไฟล์ HTML-Excel นี้');
      var grid = [];
      tbl.querySelectorAll('tr').forEach(function (tr) {
        var cells = tr.querySelectorAll('th,td');
        if (!cells.length) return;
        var row = [];
        cells.forEach(function (td) { row.push((td.textContent || '').trim()); });
        grid.push(row);
      });
      return extractFromGrid(grid);
    }
    // ไฟล์ .xlsx / .xls ไบนารี / .csv
    await loadXlsxLib();
    var wb = XLSX.read(buf, { type: 'array', raw: false });
    if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('ไม่พบชีตข้อมูลในไฟล์');
    var firstErr = null;
    for (var s = 0; s < wb.SheetNames.length; s++) {
      var sheet = wb.Sheets[wb.SheetNames[s]];
      var grid2 = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      try {
        var rows = extractFromGrid(grid2);
        if (rows.length) return rows;
      } catch (e) {
        if (!firstErr) firstErr = e;
      }
    }
    throw firstErr || new Error('ไม่พบรายการสินค้าในไฟล์นี้');
  }

  function fmtNum(n, dec) {
    var num = Number(n) || 0;
    return num.toLocaleString('th-TH', dec ? { minimumFractionDigits: dec, maximumFractionDigits: dec } : {});
  }

  function renderEffBadge(el, effective, configured, hasData) {
    if (!el) return;
    if (effective === 'product_db') {
      el.className = 'pdb-badge on';
      el.textContent = 'ใช้งานจริง: ฐานข้อมูลสินค้ากลาง';
    } else if (configured === 'product_db' && !hasData) {
      el.className = 'pdb-badge legacy';
      el.textContent = 'ใช้งานจริง: สินค้าค้างสต็อก (รอการนำเข้าฐานข้อมูลสินค้า)';
    } else {
      el.className = 'pdb-badge legacy';
      el.textContent = 'ใช้งานจริง: สินค้าค้างสต็อก (ระบบเดิม)';
    }
  }

  function renderPdbInfo(info) {
    var meta = (info && info.meta) || {};
    var cfg = (info && info.cfg) || { expiry: 'product_db', barcode: 'product_db' };
    var eff = (info && info.effective) || { expiry: 'legacy', barcode: 'legacy' };
    var hasData = !!(info && info.hasData);

    $('#pdbStatRows').textContent = (meta.totalRows || 0).toLocaleString('th-TH');
    $('#pdbStatCodes').textContent = (meta.uniqueCodes || 0).toLocaleString('th-TH');
    var brs = Array.isArray(meta.branches) ? meta.branches : [];
    $('#pdbStatBranches').textContent = brs.length ? brs.length + ' สาขา' : '0';
    $('#pdbStatUpdated').textContent = meta.updatedAt ? new Date(meta.updatedAt).toLocaleString('th-TH') : 'ยังไม่มีข้อมูล';
    $('#pdbStatFile').textContent = meta.fileName ? (meta.fileName + (meta.updatedBy ? ' · ' + meta.updatedBy : '')) : '';

    if (srcExp) srcExp.value = cfg.expiry === 'legacy' ? 'legacy' : 'product_db';
    if (srcBc) srcBc.value = cfg.barcode === 'legacy' ? 'legacy' : 'product_db';
    renderEffBadge(effExp, eff.expiry, cfg.expiry, hasData);
    renderEffBadge(effBc, eff.barcode, cfg.barcode, hasData);

    if (sBranch) {
      var prev = sBranch.value;
      sBranch.innerHTML = '<option value="">ทุกสาขา</option>' + brs.map(function (b) {
        return '<option value="' + esc(b) + '">' + esc(b) + '</option>';
      }).join('');
      if (prev && brs.indexOf(prev) >= 0) sBranch.value = prev;
    }
    if (clrBtn) clrBtn.disabled = !hasData;
  }

  async function pdbSearch() {
    if (!S.me || S.me.role !== 'admin') return;
    if (sMeta) sMeta.textContent = 'กำลังค้นหา…';
    try {
      var res = await call('productDbSearch', sInput ? sInput.value : '', sBranch ? sBranch.value : '', 60);
      var rows = (res && Array.isArray(res.rows)) ? res.rows : [];
      var total = (res && Number(res.total)) || 0;
      if (sMeta) {
        sMeta.textContent = total > 0
          ? 'พบ ' + total.toLocaleString('th-TH') + ' รายการ' + (total > rows.length ? ' (แสดง ' + rows.length + ' รายการแรก)' : '')
          : 'ไม่พบรายการสินค้าในฐานข้อมูล';
      }
      if (sBody) {
        sBody.innerHTML = rows.length
          ? rows.map(function (r) {
              return '<tr><td>' + esc(r.group || '-') + '</td><td><code>' + esc(r.code || '-') + '</code></td><td>' + esc(r.name || '-') + '</td><td>' + esc(r.branch || '-') + '</td><td class="num">' + fmtNum(r.qty) + '</td><td class="num">' + fmtNum(r.cost, 2) + '</td><td class="num">' + fmtNum(r.price, 2) + '</td></tr>';
            }).join('')
          : '<tr><td colspan="7" class="muted" style="text-align:center;padding:16px">ยังไม่มีข้อมูล</td></tr>';
      }
    } catch (e) {
      if (sMeta) sMeta.textContent = 'ค้นหาไม่สำเร็จ: ' + e.message;
    }
  }

  window.pdbLoadPanel = async function () {
    if (!S.me || S.me.role !== 'admin') return;
    try {
      var info = await call('productDbInfo');
      renderPdbInfo(info);
      await pdbSearch();
    } catch (e) {
      toast('โหลดฐานข้อมูลสินค้าไม่สำเร็จ: ' + e.message, true);
    }
  };

  fileEl.addEventListener('change', async function () {
    parsedRows = [];
    parsedFileName = '';
    impBtn.disabled = true;
    prevMeta.textContent = '';
    if (prevWrap) prevWrap.classList.add('hidden');
    stEl.textContent = '';
    var file = fileEl.files && fileEl.files[0];
    if (!file) return;
    parsedFileName = file.name;
    prevMeta.textContent = 'กำลังอ่านไฟล์ ' + file.name + '…';
    try {
      var rows = await parseProductFile(file);
      if (!rows.length) throw new Error('ไม่พบแถวข้อมูลสินค้าในไฟล์นี้');
      parsedRows = rows;
      var codeSet = {}, brSet = {};
      rows.forEach(function (r) {
        var ck = String(r[1] || '').replace(/^[pP](?=\d)/, '');
        if (ck) codeSet[ck] = 1;
        if (r[3]) brSet[r[3]] = 1;
      });
      var brList = Object.keys(brSet).sort();
      prevMeta.textContent = 'พร้อมนำเข้า ' + rows.length.toLocaleString('th-TH') + ' แถว · ' + Object.keys(codeSet).length.toLocaleString('th-TH') + ' รหัสสินค้า · สาขา: ' + (brList.join(', ') || '-') + ' (ตัวอย่าง 5 แถวแรก)';
      if (prevBody && prevWrap) {
        prevBody.innerHTML = rows.slice(0, 5).map(function (r) {
          return '<tr><td>' + esc(r[0] || '-') + '</td><td><code>' + esc(r[1] || '-') + '</code></td><td>' + esc(r[2] || '-') + '</td><td>' + esc(r[3] || '-') + '</td><td class="num">' + fmtNum(r[4]) + '</td><td class="num">' + fmtNum(r[5], 2) + '</td><td class="num">' + fmtNum(r[6], 2) + '</td></tr>';
        }).join('');
        prevWrap.classList.remove('hidden');
      }
      impBtn.disabled = false;
    } catch (e) {
      prevMeta.textContent = 'อ่านไฟล์ไม่สำเร็จ: ' + e.message;
    }
  });

  impBtn.addEventListener('click', async function () {
    if (!parsedRows.length || !S.me || S.me.role !== 'admin') return;
    var mode = modeEl ? modeEl.value : 'replace';
    var msg = mode === 'replace'
      ? 'ยืนยันนำเข้า ' + parsedRows.length.toLocaleString('th-TH') + ' แถว และแทนที่ฐานข้อมูลสินค้าเดิมทั้งหมด?'
      : 'ยืนยันเพิ่มข้อมูลอีก ' + parsedRows.length.toLocaleString('th-TH') + ' แถว ต่อจากฐานข้อมูลสินค้าเดิม?';
    if (!confirm(msg)) return;
    impBtn.disabled = true;
    try {
      var BATCH = 1500;
      var totalBatches = Math.max(1, Math.ceil(parsedRows.length / BATCH));
      var nextPartIdx = 0;
      for (var b = 0; b < totalBatches; b++) {
        var slice = parsedRows.slice(b * BATCH, (b + 1) * BATCH);
        var isLast = b === totalBatches - 1;
        stEl.textContent = 'กำลังนำเข้าชุดที่ ' + (b + 1) + ' / ' + totalBatches + ' (' + Math.min(parsedRows.length, (b + 1) * BATCH).toLocaleString('th-TH') + ' / ' + parsedRows.length.toLocaleString('th-TH') + ' แถว)…';
        var res = await call('productDbSave', {
          mode: b === 0 ? mode : 'append',
          partIndex: b === 0 ? 0 : nextPartIdx,
          rows: slice,
          finalize: isLast,
          fileName: parsedFileName
        });
        if (res && typeof res.nextPartIndex === 'number') nextPartIdx = res.nextPartIndex;
      }
      stEl.textContent = 'นำเข้าฐานข้อมูลสินค้าสำเร็จ (' + parsedRows.length.toLocaleString('th-TH') + ' แถว)';
      toast('นำเข้าฐานข้อมูลสินค้าสำเร็จ');
      parsedRows = [];
      fileEl.value = '';
      if (prevWrap) prevWrap.classList.add('hidden');
      prevMeta.textContent = '';
      await window.pdbLoadPanel();
    } catch (e) {
      stEl.textContent = 'นำเข้าไม่สำเร็จ: ' + e.message;
      toast('นำเข้าไม่สำเร็จ: ' + e.message, true);
      impBtn.disabled = false;
    }
  });

  if (clrBtn) {
    clrBtn.addEventListener('click', async function () {
      if (!S.me || S.me.role !== 'admin') return;
      if (!confirm('ยืนยันล้างฐานข้อมูลสินค้ากลางทั้งหมด? (ระบบอื่นจะกลับไปใช้ข้อมูลสินค้าค้างสต็อกอัตโนมัติ)')) return;
      clrBtn.disabled = true;
      try {
        await call('productDbClear');
        toast('ล้างฐานข้อมูลสินค้าแล้ว');
        stEl.textContent = 'ล้างฐานข้อมูลสินค้าเรียบร้อยแล้ว';
        await window.pdbLoadPanel();
      } catch (e) {
        toast('ล้างข้อมูลไม่สำเร็จ: ' + e.message, true);
        clrBtn.disabled = false;
      }
    });
  }

  async function savePdbCfg() {
    if (!S.me || S.me.role !== 'admin') return;
    if (saveCfgBtn) saveCfgBtn.disabled = true;
    if (cfgSt) cfgSt.textContent = 'กำลังบันทึก…';
    try {
      var res = await call('productDbSaveConfig', {
        expiry: srcExp ? srcExp.value : 'product_db',
        barcode: srcBc ? srcBc.value : 'product_db'
      });
      if (cfgSt) cfgSt.textContent = 'บันทึกการตั้งค่าแหล่งข้อมูลแล้ว';
      toast('บันทึกแหล่งข้อมูลสินค้าแล้ว');
      var info = await call('productDbInfo');
      renderPdbInfo(info);
    } catch (e) {
      if (cfgSt) cfgSt.textContent = 'บันทึกไม่สำเร็จ: ' + e.message;
      toast('บันทึกไม่สำเร็จ: ' + e.message, true);
    } finally {
      if (saveCfgBtn) saveCfgBtn.disabled = false;
    }
  }

  if (saveCfgBtn) saveCfgBtn.addEventListener('click', savePdbCfg);
  if (useAllBtn) useAllBtn.addEventListener('click', function () {
    if (srcExp) srcExp.value = 'product_db';
    if (srcBc) srcBc.value = 'product_db';
    savePdbCfg();
  });
  if (useLegBtn) useLegBtn.addEventListener('click', function () {
    if (srcExp) srcExp.value = 'legacy';
    if (srcBc) srcBc.value = 'legacy';
    savePdbCfg();
  });

  if (sBtn) sBtn.addEventListener('click', pdbSearch);
  if (sBranch) sBranch.addEventListener('change', pdbSearch);
  if (sInput) sInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); pdbSearch(); } });
})();
