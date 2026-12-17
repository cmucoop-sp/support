(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dateFmt = new Intl.DateTimeFormat('th-TH-u-nu-latn', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Bangkok' });
  const timeFmt = new Intl.DateTimeFormat('th-TH-u-nu-latn', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  const numFmt = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 3 });
  const date = iso => dateFmt.format(new Date(iso + 'T00:00:00Z'));
  const time = ts => timeFmt.format(new Date(ts));
  const ranges = [
    ['all', 'รายการที่รอตรวจสอบจุดวาง', 'ทุกช่วงเวลา'], ['expired', 'หมดอายุแล้ว', 'เลยวันหมดอายุ'],
    ['week', 'ภายใน 7 วัน', 'รวมวันนี้'], ['month', 'ภายใน 1 เดือน', 'เกิน 7 วัน'],
    ['m3', '1–3 เดือน', 'เกิน 1 ถึง 3 เดือน'], ['m6', '3–6 เดือน', 'เกิน 3 ถึง 6 เดือน'], ['m12', '6 เดือน–ไม่ถึง 1 ปี', 'เกิน 6 เดือน'], ['later', '1 ปีขึ้นไป', 'ตั้งแต่ 1 ปี']
  ];
  const labels = Object.fromEntries(ranges.map(([key, title]) => [key, title]));
  const statusLabels = { active: 'รอตรวจสอบจุดวาง', acknowledged: 'รอตรวจสอบจุดวาง', closed: 'ตรวจสอบจุดวางแล้ว' };
  let token = '', user = null, data = null, bucket = 'all', page = 1, loadSeq = 0, lookupSeq = 0, historySeq = 0, timer, searchTimer, toastTimer, formState = null, saving = false;
  let formLocked = false, catalog = null, catalogError = '', matches = [], productSelection = null, manualMode = false, lookupTimer, cameraMode = 'lot', inspectSeq = 0, inspectRows = [];
  const pad = n => String(n).padStart(2, '0');
  const currentYear = () => new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { year:'numeric', timeZone:'Asia/Bangkok' }).format(new Date());
  function expiryIso(day, month, year) {
    const d=Number(day),m=Number(month),y=Number(year);
    if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y) || d<1 || d>31 || m<1 || m>12 || y<1900 || y>2200) return '';
    const result=new Date(Date.UTC(y,m-1,d));
    return result.getUTCFullYear()===y && result.getUTCMonth()===m-1 && result.getUTCDate()===d ? result.toISOString().slice(0,10) : '';
  }
  for (const [id, max] of [['expiryDay',31],['expiryMonth',12]]) {
    for (let n=1;n<=max;n++) $('#' + id).add(new Option(pad(n),pad(n)));
  }
  for (let n=1900;n<=2200;n++) $('#expiryYear').add(new Option(String(n),String(n)));
  function setExpiryDate(value) {
    $('#expires').value = value;
    const parts = value.split('-');
    $('#expiryYear').value = parts[0] || currentYear(); $('#expiryMonth').value = parts[1] || ''; $('#expiryDay').value = parts[2] || '';
    $('#expiryDay').setCustomValidity('');
  }
  function syncExpiryDate() {
    const day = $('#expiryDay'), month = $('#expiryMonth').value, year = $('#expiryYear').value;
    const value = day.value && month && year ? expiryIso(day.value,month,year) : '';
    day.setCustomValidity(day.value && month && year && !value ? 'วันที่ไม่มีอยู่จริง กรุณาตรวจวัน เดือน และปี' : '');
    $('#expires').value = value;
    if (!value) { $('#lotForm').reportValidity(); return false; }
    return true;
  }
  for (const id of ['expiryDay','expiryMonth','expiryYear']) $('#' + id).addEventListener('change', () => {
    $('#dateInfo').textContent = 'วันที่ที่เลือก: ' + $('#expiryDay').value + '/' + $('#expiryMonth').value + '/' + $('#expiryYear').value + ' · ตรวจสอบให้ตรงกับฉลาก';
    syncExpiryDate();
  });
  function toast(message, error = false) {
    if (message === 'SESSION_CHANGED') return;
    const el = $('#toast'); el.textContent = message; el.classList.toggle('error-toast', error); el.setAttribute('role', error ? 'alert' : 'status'); el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, error ? 10000 : 5000);
  }
  function call(fn, ...args) {
    const requestToken = token;
    if (fn !== 'login') args.unshift(requestToken);
    return new Promise((resolve, reject) => {
      const r = google.script.run.withSuccessHandler(result => {
        if (fn !== 'login' && requestToken !== token) { reject(new Error('SESSION_CHANGED')); return; }
        resolve(result);
      }).withFailureHandler(error => {
        const message = error && error.message || String(error);
        if (fn !== 'login' && requestToken !== token) { reject(new Error('SESSION_CHANGED')); return; }
        if (message === 'SESSION_EXPIRED') showLogin('หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง');
        reject(new Error(message));
      });
      r[fn](...args);
    });
  }
  function storageGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  function storageSet(key, value) { try { localStorage.setItem(key, value); } catch (_) {} }
  const draftPrefix = () => 'cmucoop_expiry_pending:' + encodeURIComponent(user.user) + ':';
  const draftKey = requestId => draftPrefix() + requestId;
  function pendingDraft() {
    try {
      const prefix = draftPrefix();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i); if (!key.startsWith(prefix)) continue;
        try { const p = JSON.parse(localStorage.getItem(key)); if (p && p.requestId && p.name && p.expires) return p; } catch (_) {}
      }
    } catch (_) {}
    return null;
  }
  function clearDraft(requestId) { try { localStorage.removeItem(draftKey(requestId)); } catch (_) {} }
  function showLogin(message = '') {
    closeCamera(); catalog = null; catalogError = ''; productSelection = null; matches = [];
    token = ''; user = null; data = null; formState = null; loadSeq++; lookupSeq++; historySeq++; clearInterval(timer);
    try { sessionStorage.removeItem('pm_tok'); sessionStorage.removeItem('pm_me'); } catch (_) {}
    $('#workspace').hidden = true; $('#loginPanel').hidden = false; $('#logout').hidden = true; $('#me').textContent = '';
    $('#productResults').innerHTML = ''; $('#branch').innerHTML = '<option value="">เลือกสาขา</option>'; $('#productSearch').value = '';
    $('#rows').innerHTML = ''; $('#stats').innerHTML = ''; $('#historyContent').innerHTML = ''; $('#lotForm').reset(); $('#password').value = '';
    $('#lotDialog').close(); $('#inspectDialog').close(); $('#analyticsDialog').close(); $('#historyDialog').close(); $('#loginError').textContent = message;
  }
  async function startApp() {
    const me = await call('whoami');
    if (me.role !== 'admin' && !(me.perms && me.perms.expiry)) { showLogin('บัญชีนี้ยังไม่มีสิทธิ์ระบบแจ้งเตือนสินค้าหมดอายุ กรุณาให้ Admin เปิดสิทธิ์ในหน้าตั้งค่า'); return; }
    user = me;
    try { sessionStorage.setItem('pm_tok', token); } catch (_) {}
    $('#loginPanel').hidden = true; $('#workspace').hidden = false; $('#logout').hidden = false; $('#me').textContent = me.name + (me.role === 'admin' ? ' · Admin' : '');
    $('#addLot').hidden = !(me.role === 'admin' || me.perms.expiry_edit);
    await load(); clearInterval(timer);
    timer = setInterval(() => { if (token && !document.hidden) load(true); }, 60000);
  }
  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault(); const button = $('#loginButton'); button.disabled = true; $('#loginError').textContent = '';
    try {
      const me = await call('login', $('#username').value.trim(), $('#password').value);
      token = me.token; await startApp();
    } catch (e) { $('#loginError').textContent = e.message; }
    finally { $('#password').value = ''; button.disabled = false; }
  });
  $('#logout').addEventListener('click', async () => { try { await call('logout'); } catch (_) {} showLogin(); });
  function options() { return { page, bucket, q: $('#search').value.trim(), branch: $('#branchFilter').value, state: $('#stateFilter').value, sort: $('#sortFilter').value }; }
  async function load(quiet = false) {
    if (!token || !user) return;
    const seq = ++loadSeq, requestToken = token, request = { ...options(), refreshId: seq };
    if (!quiet) { $('#refresh').disabled = true; $('#resultInfo').textContent = 'กำลังโหลดรายการ…'; }
    try {
      const [result, source] = await Promise.all([
        call('expiryList', request),
        (quiet && catalog ? Promise.resolve({ value: catalog }) : call('expiryCatalog').then(value => ({ value }), error => ({ error: error.message })))
      ]);
      if (seq !== loadSeq || requestToken !== token) return;
      data = result; catalog = source.value || null; catalogError = source.error || '';
      $('#catalogNotice').textContent = catalog ? 'เชื่อมข้อมูลสินค้าและสาขาจากระบบสินค้าค้างสต็อกแล้ว · ค้นหาด้วยรหัส ชื่อ หรือกล้องสแกนบาร์โค้ด' : 'โหลดสินค้า / สาขาไม่สำเร็จ: ' + catalogError + ' · ล็อตเดิมยังเปิดดูได้ กรุณาโหลดข้อมูลล่าสุดก่อนเพิ่มล็อต';
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      if (page > pages) { page = pages; return load(quiet); }
      $('#loadError').hidden = true; render();
    } catch (e) {
      if (seq !== loadSeq || requestToken !== token) return;
      $('#loadError').textContent = 'โหลดข้อมูลไม่สำเร็จ: ' + e.message + ' · ข้อมูลที่เห็นอาจยังไม่ใช่ข้อมูลล่าสุด'; $('#loadError').hidden = false;
      if (!quiet) toast(e.message, true);
    } finally { if (seq === loadSeq) $('#refresh').disabled = false; }
  }
  function render() {
    const counts = data.counts, urgent = counts.expired + counts.week;
    $('#urgent').textContent = urgent ? 'มี ' + numFmt.format(urgent) + ' รายการที่หมดอายุแล้วหรือจะหมดอายุภายใน 7 วัน กรุณาตรวจสอบรายการ' : 'ยังไม่มีรายการที่หมดอายุแล้วหรือจะหมดอายุภายใน 7 วัน';
    $('#urgent').classList.toggle('calm', !urgent);
    $('#stats').innerHTML = ranges.map(([key, title, desc]) => '<button type="button" class="stat ' + key + '" data-bucket="' + key + '" aria-pressed="' + (bucket === key) + '"><span>' + title + '</span><strong>' + numFmt.format(key === 'all' ? counts.total : counts[key]) + '</strong><small>รายการ · ' + desc + '</small></button>').join('');
    const selected = $('#branchFilter').value, branches = [...new Set([...data.branches, ...(catalog ? catalog.branches : [])])].sort();
    if (selected && !branches.includes(selected)) branches.push(selected);
    $('#branchFilter').innerHTML = '<option value="">ทุกสาขา</option>' + branches.map(b => '<option value="' + esc(b) + '">' + esc(b) + '</option>').join(''); $('#branchFilter').value = selected;
    $('#rows').innerHTML = data.rows.length ? data.rows.map(rowHtml).join('') : '<tr><td colspan="7" class="empty"><strong>' + (data.counts.total === 0 && $('#stateFilter').value === 'open' && !$('#search').value ? 'ยังไม่มีรายการที่รอตรวจสอบจุดวาง' : 'ไม่พบรายการตามตัวกรอง') + '</strong>เพิ่มล็อตใหม่ หรือเปลี่ยนช่วงเวลา สาขา และคำค้นหา</td></tr>';
    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    $('#pageInfo').textContent = 'หน้า ' + page + ' / ' + numFmt.format(pages); $('#prev').disabled = page <= 1; $('#next').disabled = page >= pages;
    $('#resultInfo').textContent = numFmt.format(data.total) + ' รายการ · ' + labels[bucket] + ' · ' + ($('#stateFilter').selectedOptions[0].textContent);
    $('#listTitle').textContent = bucket === 'all' ? 'รายการล็อต' : labels[bucket];
    $('#later').hidden = true; $('#later').textContent = 'ดูรายการที่เหลือเกิน 12 เดือน (' + numFmt.format(counts.later) + ' รายการ)';
    $('#updated').textContent = 'โหลดล่าสุด ' + time(Date.now()); $('#addLot').hidden = !data.me.edit;
  }
  function rowHtml(r) {
    const dayText = r.days < 0 ? 'เลยกำหนด ' + numFmt.format(-r.days) + ' วัน' : r.days === 0 ? 'หมดอายุวันนี้' : 'อีก ' + numFmt.format(r.days) + ' วัน';
    const quantity = r.quantity === null ? '<span class="muted">ไม่ระบุ</span>' : numFmt.format(r.quantity) + ' ' + esc(r.unit);
    const action = (label, name, extra = '') => '<button type="button" class="action ' + extra + '" data-action="' + name + '" data-id="' + r.id + '">' + label + '</button>';
    let actions = action('ประวัติ', 'history');
    if (data.me.edit) {
      actions = action('แก้ไข', 'edit') + actions;
      actions += r.status === 'closed' ? action('เปิดอีกครั้ง', 'active') : action('ตรวจสอบจุดวางแล้ว', 'closed', 'checked');
      actions += action('ลบรายการ', 'delete', 'delete');
    }
    return '<tr><td data-label="ล็อต"><span class="lot-number">' + esc(r.lot) + '</span><small>' + time(r.createdTs) + '</small><small>' + esc(r.createdBy) + '</small></td>' +
      '<td data-label="สินค้า"><div class="product">' + esc(r.name) + '</div><small class="barcode">' + esc(r.barcode || 'ไม่ได้ระบุบาร์โค้ด') + '</small>' + (r.note ? '<small>' + esc(r.note.slice(0, 70)) + '</small>' : '') + '</td>' +
      '<td data-label="สาขา / จุดวาง">' + esc(r.branch) + '<small>' + esc(r.location || 'ไม่ระบุจุดวาง') + '</small></td>' +
      '<td data-label="วันหมดอายุ">' + date(r.expires) + '<small><span class="badge ' + r.bucket + '">' + dayText + '</span></small></td>' +
      '<td data-label="จำนวน">' + quantity + '</td><td data-label="สถานะ"><span class="badge ' + (r.status === 'closed' ? 'closed' : 'active') + '">' + (statusLabels[r.status] || 'รอตรวจสอบจุดวาง') + '</span></td>' +
      '<td data-label="จัดการ"><div class="actions">' + actions + '</div></td></tr>';
  }
  function selectBucket(key) { bucket = key; page = 1; $('#stateFilter').value = 'open'; load(); }
  $('#stats').addEventListener('click', e => { const b = e.target.closest('[data-bucket]'); if (b) selectBucket(b.dataset.bucket); });
  $('#later').addEventListener('click', () => selectBucket('later'));
  $('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page = 1; load(); }, 250); });
  $('#branchFilter').addEventListener('change', () => { page = 1; load(); });
  $('#stateFilter').addEventListener('change', () => { page = 1; bucket = 'all'; load(); });
  $('#sortFilter').addEventListener('change', () => { page = 1; load(); });
  $('#refresh').addEventListener('click', () => load()); $('#prev').addEventListener('click', () => { page--; load(); }); $('#next').addEventListener('click', () => { page++; load(); });
  let locationBusy=false,locationSequence=0;
  function renderLocations(selected=$('#location').value) {
    const branch=$('#branch').value;
    const names=[...new Set((data && data.locations || []).filter(r=>r.branch===branch).map(r=>r.name))];
    if(selected && !names.includes(selected)) names.push(selected);
    names.sort((a,b)=>a.localeCompare(b,'th'));
    $('#location').innerHTML='<option value="">ไม่ระบุจุดวาง</option>'+names.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join('');
    $('#location').value=selected;
  }
  function resetLocationAdder() {
    locationSequence++;locationBusy=false;$('#locationAdder').hidden=true;$('#newLocation').value='';$('#locationInfo').textContent='';$('#saveLocation').disabled=false;$('#cancelLocation').disabled=false;
  }
  $('#addLocation').addEventListener('click',()=>{
    if(saving || formLocked) return;
    if(!$('#branch').value) { $('#locationInfo').textContent='เลือกสาขาก่อนเพิ่มจุดวาง';$('#branch').focus();return; }
    $('#locationAdder').hidden=false;$('#newLocation').focus();
  });
  $('#cancelLocation').addEventListener('click',resetLocationAdder);
  $('#newLocation').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$('#saveLocation').click();}});
  $('#saveLocation').addEventListener('click',async()=>{
    if(locationBusy || saving || formLocked) return;
    const branch=$('#branch').value,name=$('#newLocation').value.trim().replace(/\s+/g,' '),state=formState,seq=++locationSequence;
    if(!name) { $('#locationInfo').textContent='กรุณาระบุชื่อจุดวางสินค้า';$('#newLocation').focus();return; }
    locationBusy=true;$('#saveLocation').disabled=true;$('#cancelLocation').disabled=true;$('#locationInfo').textContent='กำลังเพิ่มจุดวาง…';
    try {
      const result=await call('expiryLocationAdd',{branch,name});
      if(data) { data.locations=data.locations || [];if(!data.locations.some(r=>r.branch===branch && r.name===result.location.name)) data.locations.push(result.location); }
      if(seq!==locationSequence || state!==formState || !$('#lotDialog').open || branch!==$('#branch').value) return;
      renderLocations(result.location.name);$('#locationAdder').hidden=true;$('#newLocation').value='';$('#locationInfo').textContent='เพิ่มจุดวางแล้ว: '+result.location.name;
    }catch(error){if(seq===locationSequence) $('#locationInfo').textContent=error.message;}
    finally{if(seq===locationSequence){locationBusy=false;$('#saveLocation').disabled=false;$('#cancelLocation').disabled=false;}}
  });
  function currentFields() {
    return { barcode: $('#barcode').value.trim(), name: $('#productName').value.trim(), branch: $('#branch').value.trim(), location: $('#location').value.trim(), expires: $('#expires').value,
      quantity: $('#quantity').value === '' ? null : Number($('#quantity').value), unit: $('#unit').value.trim(), note: $('#note').value.trim(), stockSource: !manualMode, manualEntry: manualMode };
  }
  function fillForm(r) {
    setManualMode(r.manualEntry === true);
    populateBranches(r.branch || '', !!(r.branch && (formState && formState.id || r.requestId)));
    $('#barcode').value = r.barcode || ''; $('#productName').value = r.name || ''; $('#branch').value = r.branch || ''; renderLocations(r.location || ''); resetLocationAdder();
    setExpiryDate(r.expires || ''); $('#quantity').value = r.quantity == null ? '' : r.quantity; $('#unit').value = r.unit || ''; $('#note').value = r.note || '';
  }
  function lockForm(locked) { formLocked = locked; $('#lotFields').disabled = locked; $('#pendingNotice').hidden = !locked; }
  function populateBranches(selected = '', keepOld = false) {
    const list = catalog ? catalog.branches.slice() : [];
    let legacy = '';
    if (selected && !list.includes(selected)) { if (keepOld) { list.push(selected); legacy = selected; } else selected = ''; }
    $('#branch').innerHTML = '<option value="">เลือกสาขา</option>' + list.map(value => '<option value="' + esc(value) + '">' + esc(value) + (value === legacy ? ' (ข้อมูลเดิม)' : '') + '</option>').join('');
    $('#branch').value = selected || (list.length === 1 && !keepOld ? list[0] : '');
  }
  function setManualMode(enabled) {
    manualMode = enabled; $('#barcode').readOnly = !enabled; $('#productName').readOnly = !enabled;
    $('#barcode').required = !enabled; $('#selectedProduct').classList.toggle('manual-mode', enabled);
    $('#barcodeLabel').textContent = enabled ? 'รหัสสินค้า / บาร์โค้ด (ถ้ามี)' : 'รหัสสินค้าจากระบบ';
    $('#barcode').placeholder = enabled ? 'กรอกรหัส หรือเว้นว่างได้' : 'เติมเมื่อเลือกสินค้า';
    $('#productName').placeholder = enabled ? 'กรอกชื่อสินค้า' : 'เติมเมื่อเลือกสินค้า';
  }
  function clearResults() { matches = []; $('#productResults').innerHTML = ''; $('#productResults').hidden = true; $('#manualEntry').hidden = true; }
  function resetProduct() { setManualMode(false); productSelection = null; $('#barcode').value = ''; $('#productName').value = ''; }
  function prepareLookup() {
    lookupSeq++; clearTimeout(lookupTimer); clearResults(); closeCamera();
    $('#productSearch').value = ''; $('#lookup').disabled = false;
    $('#lookupInfo').textContent = catalogError || 'เลือกสาขา แล้วค้นหาชื่อ / รหัสสินค้า หรือกดเปิดกล้องสแกน';
  }
  function openNew(continuation = null) {
    if (!user || !data || !data.me.edit) return;
    const pending = pendingDraft();
    if (!pending && (!catalog || !catalog.branches.length)) { toast(catalogError || 'ยังไม่มีสาขาในระบบสินค้าค้างสต็อก กรุณาเพิ่มสาขาหรือนำเข้าข้อมูลที่หน้าสินค้าค้างสต็อกก่อน', true); return; }
    $('#lotForm').reset(); $('#formError').textContent = ''; prepareLookup(); resetProduct();
    $('#formTitle').textContent = 'เพิ่มรายการแจ้งเตือน'; $('#formEyebrow').textContent = 'สร้างล็อตใหม่ · เลขล็อตอัตโนมัติ'; $('#saveNext').hidden = false; $('#save').textContent = 'บันทึกล็อต';
    formState = { id: null, groupId: continuation && continuation.groupId || 0, requestId: crypto.randomUUID().replace(/-/g, ''), payload: null };
    $('#formHelp').textContent = continuation ? 'ล็อต ' + continuation.groupLot + ' · สินค้าลำดับถัดไป (ระบบกำหนดลำดับเมื่อบันทึก)' : 'เริ่มล็อตใหม่ · สินค้ารายการแรกเป็นลำดับ -1 · บันทึกและเพิ่มถัดไปเพื่อต่อล็อตเดิม';
    $('#dateInfo').textContent = 'ปีเริ่มต้นเป็นปีปัจจุบัน · เลือกวันและเดือนตามฉลาก';
    if (pending && pending.requestId && pending.name && pending.expires) { formState.requestId = pending.requestId; formState.groupId = pending.groupId || 0; formState.payload = pending; fillForm(pending); $('#barcode').required = false; lockForm(true); }
    else { fillForm({ location: continuation && continuation.location || '', branch: continuation && continuation.branch || $('#branchFilter').value || storageGet('cmucoop_expiry_branch:' + user.user) || '' }); lockForm(false); }
    if (!$('#lotDialog').open) $('#lotDialog').showModal();
    $('#lotScroll').scrollTop = 0;
    if (!formLocked) ($('#branch').value ? $('#productSearch') : $('#branch')).focus(); else $('#save').focus();
  }
  function openEdit(row) {
    formState = { id: row.id, version: row.version, payload: null };
    $('#lotForm').reset(); prepareLookup(); fillForm(row); lockForm(false); $('#barcode').required = false; $('#formError').textContent = '';
    productSelection = { code: row.barcode, name: row.name, branch: row.branch };
    $('#lookupInfo').textContent = 'เก็บชื่อและรหัสตามล็อตเดิม หากต้องการเปลี่ยนสินค้าให้ค้นหาแล้วเลือกรายการใหม่';
    $('#formTitle').textContent = 'แก้ไข ' + row.lot; $('#formEyebrow').textContent = 'แก้ไขเฉพาะล็อตนี้'; $('#saveNext').hidden = true; $('#save').textContent = 'บันทึกการแก้ไข';
    $('#formHelp').textContent = 'แก้ไขเฉพาะรายการนี้ · ตรวจแก้วัน เดือน และปีได้ด้วยตัวเลข';
    $('#lotDialog').showModal(); $('#expiryDay').focus();
  }
  $('#addLot').addEventListener('click', () => openNew());
  function closeForm() { if (!saving) { closeCamera(); $('#lotDialog').close(); lookupSeq++; clearTimeout(lookupTimer); } }
  $('#closeForm').addEventListener('click', closeForm); $('#cancelForm').addEventListener('click', closeForm);
  $('#lotDialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  $('#lotDialog').addEventListener('close', () => { lookupSeq++; clearTimeout(lookupTimer); closeCamera(); });
  function chooseProduct(row) {
    setManualMode(false); productSelection = row; $('#barcode').value = row.code; $('#productName').value = row.name; $('#branch').value = row.branch;
    $('#barcode').required = true; clearResults();
    $('#lookupInfo').textContent = 'เลือกแล้ว: ' + row.code + ' · ' + row.name + ' · ' + row.branch;
  }
  async function lookup() {
    clearTimeout(lookupTimer);
    const query = $('#productSearch').value.trim(), branch = $('#branch').value;
    if (formLocked || saving) return;
    const seq = ++lookupSeq, activeForm = formState; clearResults();
    if (query.length < 2) { $('#lookup').disabled = false; $('#lookupInfo').textContent = 'พิมพ์รหัสหรือชื่อสินค้าอย่างน้อย 2 ตัวอักษร'; return; }
    $('#lookup').disabled = true; $('#lookupInfo').textContent = 'กำลังค้นหาในระบบสินค้าค้างสต็อก…';
    try {
      const result = await call('expiryLookup', query, branch);
      if (seq !== lookupSeq || activeForm !== formState || !$('#lotDialog').open || query !== $('#productSearch').value.trim() || branch !== $('#branch').value) return;
      matches = result.rows;
      if (matches.length === 1) { chooseProduct(matches[0]); return; }
      $('#productResults').innerHTML = matches.map((r, i) => '<button type="button" class="product-choice" data-product="' + i + '"><strong>' + esc(r.name) + '</strong><span>' + esc(r.code) + ' · ' + esc(r.branch) + ' · หมวด ' + esc(r.category) + '</span></button>').join('');
      $('#productResults').hidden = !matches.length;
      $('#manualEntry').hidden = !!matches.length;
      $('#lookupInfo').textContent = matches.length ? (result.more ? 'พบมากกว่า 30 รายการ แสดง 30 รายการแรก พิมพ์เพิ่มเพื่อค้นหาให้แคบลง' : 'พบ ' + matches.length + ' รายการ กรุณาเลือกสินค้าที่ต้องการ') : 'ไม่พบสินค้าในสาขาที่เลือก กด “กรอกสินค้าเอง” เพื่อระบุชื่อและรหัสสินค้าได้';
    } catch (e) { if (seq === lookupSeq) $('#lookupInfo').textContent = e.message; }
    finally { if (seq === lookupSeq) $('#lookup').disabled = false; }
  }
  $('#productResults').addEventListener('click', event => { const button = event.target.closest('[data-product]'); if (button && matches[Number(button.dataset.product)]) { chooseProduct(matches[Number(button.dataset.product)]); $('#expiryDay').focus(); } });
  $('#manualEntry').addEventListener('click', () => {
    if (formLocked || saving || !$('#lotDialog').open) return;
    if (!$('#branch').value) { $('#lookupInfo').textContent = 'เลือกสาขาก่อน แล้วกด “กรอกสินค้าเอง”'; $('#branch').focus(); return; }
    const query = $('#productSearch').value.trim();
    clearResults(); productSelection = null; setManualMode(true);
    const isCode = /^[pP]?\d{4,64}$/.test(query);
    $('#barcode').value = isCode ? query : ''; $('#productName').value = isCode ? '' : query.slice(0, 200);
    $('#lookupInfo').textContent = 'กรอกสินค้าเอง · ระบุชื่อสินค้า รหัสเว้นว่างได้ · บันทึกเป็นล็อตตามปกติ';
    $('#productName').focus();
  });
  $('#lookup').addEventListener('click', lookup);
  $('#productSearch').addEventListener('input', () => { resetProduct(); lookupSeq++; clearTimeout(lookupTimer); clearResults(); $('#lookup').disabled = false; lookupTimer = setTimeout(lookup, 450); });
  $('#productSearch').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); lookup().then(() => { if ($('#lotDialog').open && !formLocked && productSelection) $('#expiryDay').focus(); }); } });
  $('#branch').addEventListener('change', () => { if (formState && !formState.id && formState.groupId) { formState.groupId = 0; $('#formHelp').textContent = 'เปลี่ยนสาขาแล้ว · ระบบจะสร้างเลขล็อตใหม่ของสาขานี้เมื่อบันทึก'; } renderLocations(''); resetLocationAdder(); resetProduct(); lookupSeq++; clearResults(); if ($('#productSearch').value.trim()) lookup(); });
  const scanner = new window.CMUBarcodeScanner($('#cameraVideo'), (message, error = false) => { $('#cameraStatus').textContent = message; $('#cameraStatus').classList.toggle('error', error); }, code => {
    closeCamera();
    if (cameraMode === 'inspect') {
      if (!$('#inspectDialog').open) return;
      $('#inspectInput').value = code;
      runInspect();
      return;
    }
    if (!$('#lotDialog').open || formLocked || saving) return;
    resetProduct(); $('#productSearch').value = code; lookup().then(() => { if ($('#lotDialog').open && productSelection) $('#expiryDay').focus(); });
  });
  scanner.controls = { zoom: $('#cameraZoom'), zoomContainer: $('#zoomControl'), torch: $('#cameraTorch') };
  function closeCamera() { if (typeof scanner !== 'undefined') scanner.stop(); if ($('#cameraDialog').open) $('#cameraDialog').close(); }
  $('#openCamera').addEventListener('click', () => { if (formLocked || saving || !$('#lotDialog').open) return; cameraMode = 'lot'; $('#cameraDialog').showModal(); scanner.start(); });
  $('#retryCamera').addEventListener('click', () => scanner.start());
  $('#closeCamera').addEventListener('click', closeCamera); $('#cancelCamera').addEventListener('click', () => { closeCamera(); (cameraMode === 'inspect' ? $('#inspectInput') : $('#productSearch')).focus(); });
  $('#cameraDialog').addEventListener('close', () => scanner.stop());
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeCamera(); });
  window.addEventListener('pagehide', closeCamera);
  $('#lotForm').addEventListener('submit', async event => {
    event.preventDefault(); if (saving || !formState || !user) return;
    if (locationBusy) { $('#formError').textContent='กรุณารอให้เพิ่มจุดวางเสร็จก่อนบันทึก';return; }
    const next = event.submitter && event.submitter.dataset.next === 'yes', state = formState, owner = user.user;
    if (!state.payload && (!syncExpiryDate() || !$('#lotForm').reportValidity())) return;
    if (!state.payload && !manualMode && (!productSelection || productSelection.code !== $('#barcode').value || productSelection.name !== $('#productName').value || productSelection.branch !== $('#branch').value)) { $('#formError').textContent = 'กรุณาค้นหาและเลือกสินค้า หรือกดกรอกสินค้าเองเมื่อค้นหาไม่พบ'; return; }
    const payload = state.payload || currentFields();
    if (!state.id) { payload.requestId = state.requestId; if (state.groupId) payload.groupId = state.groupId; state.payload = payload; storageSet(draftKey(state.requestId), JSON.stringify(payload)); }
    saving = true; $('#formError').textContent = ''; $('#save').disabled = true; $('#saveNext').disabled = true; $('#closeForm').disabled = true; $('#cancelForm').disabled = true; $('#lotFields').disabled = true;
    try {
      const result = state.id ? await call('expiryUpdate', state.id, state.version, payload) : await call('expiryCreate', payload);
      if (!user || user.user !== owner || state !== formState) return;
      if (!state.id) clearDraft(state.requestId); storageSet('cmucoop_expiry_branch:' + owner, payload.branch);
      $('#lotDialog').close(); toast((result.lot.deleted ? 'รายการเดิมถูกลบแล้ว: ' : result.replayed ? 'รายการเดิมบันทึกแล้ว: ' : state.id ? 'แก้ไขแล้ว: ' : 'เพิ่มรายการแล้ว: ') + result.lot.lot);
      page = 1;
      if (!state.id) { bucket = 'all'; $('#stateFilter').value = 'open'; $('#search').value = ''; $('#branchFilter').value = ''; }
      await load();
      if (next && !state.id && !result.lot.deleted) openNew({ groupId: result.lot.groupId, groupLot: result.lot.groupLot, branch: payload.branch, location: payload.location });
    } catch (e) {
      if (!user || user.user !== owner) return;
      $('#formError').textContent = e.message;
      if (!state.id) {
        if (/^(กรุณา|จำนวนต้อง|วันหมดอายุไม่ถูกต้อง|รหัสคำขอไม่ถูกต้อง)/.test(e.message)) { state.payload = null; clearDraft(state.requestId); lockForm(false); }
        else lockForm(true);
      } else { await load(true); }
    } finally {
      saving = false; $('#save').disabled = false; $('#saveNext').disabled = false; $('#closeForm').disabled = false; $('#cancelForm').disabled = false; $('#lotFields').disabled = formLocked;
    }
  });
  $('#rows').addEventListener('click', async event => {
    const button = event.target.closest('[data-action]'); if (!button || !data) return;
    const row = data.rows.find(r => r.id === Number(button.dataset.id)); if (!row) return;
    const action = button.dataset.action;
    if (action === 'edit') { openEdit(row); return; }
    if (action === 'history') { await showHistory(row); return; }
    if (action === 'delete') {
      if (!confirm('ลบรายการ ' + row.lot + ' (' + row.name + ')?\nลบเฉพาะสินค้ารายการนี้ รายการอื่นในล็อตยังอยู่')) return;
      button.disabled = true;
      try { await call('expiryDelete', row.id, row.version); toast('ลบ ' + row.lot + ' แล้ว'); await load(); }
      catch (e) { toast(e.message, true); await load(true); }
      finally { button.disabled = false; }
      return;
    }
    if (action === 'closed' && !confirm('ยืนยันว่าไม่พบสินค้าล็อตนี้บนจุดวางแล้ว ' + row.lot + ' (' + row.name + ')?\nหากยังมีสินค้าอยู่บนจุดวางให้กดยกเลิก (ล็อตที่กดแล้วสามารถดูย้อนหลังหรือเปิดอีกครั้งได้)')) return;
    button.disabled = true;
    try { await call('expirySetStatus', row.id, row.version, action); toast(action === 'closed' ? 'ทำเครื่องหมายตรวจสอบจุดวางแล้ว: ' + row.lot : 'เปิดแจ้งเตือนอีกครั้งแล้ว'); await load(); }
    catch (e) { toast(e.message, true); await load(true); }
    finally { button.disabled = false; }
  });
  function openInspect() {
    if (!user || !data) return;
    const branches = [...new Set([...(data.branches || []), ...(catalog ? catalog.branches : [])])].sort();
    const curBr = $('#branchFilter').value || '';
    if (curBr && !branches.includes(curBr)) branches.push(curBr);
    $('#inspectBranch').innerHTML = '<option value="">ทุกสาขา</option>' + branches.map(b => '<option value="' + esc(b) + '">' + esc(b) + '</option>').join('');
    $('#inspectBranch').value = curBr;
    $('#inspectInput').value = '';
    $('#inspectSummary').hidden = true;
    $('#inspectSummary').innerHTML = '';
    $('#inspectResults').innerHTML = '<div class="inspect-empty">กด <strong>เปิดกล้องสแกน</strong> หรือพิมพ์บาร์โค้ด / ชื่อสินค้า แล้วกดค้นหา</div>';
    inspectRows = [];
    $('#inspectDialog').showModal();
    $('#inspectInput').focus();
  }
  async function runInspect() {
    const q = $('#inspectInput').value.trim(), br = $('#inspectBranch').value;
    if (!q) { $('#inspectResults').innerHTML = '<div class="inspect-empty">กรุณาสแกนบาร์โค้ด หรือพิมพ์รหัส / ชื่อสินค้าที่ต้องการตรวจสอบ</div>'; $('#inspectSummary').hidden = true; $('#inspectInput').focus(); return; }
    const seq = ++inspectSeq;
    $('#inspectSearchBtn').disabled = true;
    $('#inspectSummary').hidden = true;
    $('#inspectResults').innerHTML = '<div class="inspect-empty">กำลังตรวจสอบข้อมูลล็อต…</div>';
    try {
      const res = await call('expiryInspect', q, br);
      if (seq !== inspectSeq || !$('#inspectDialog').open) return;
      inspectRows = res.rows || [];
      const s = res.summary || { total: 0, open: 0, closed: 0, expired: 0, week: 0, month: 0 };
      if (!inspectRows.length) {
        $('#inspectSummary').hidden = true;
        $('#inspectResults').innerHTML = '<div class="inspect-empty"><strong>ไม่พบการนำเข้าสินค้ารายการนี้</strong>ยังไม่มีล็อตของ “' + esc(q) + '”' + (br ? ' ในสาขา ' + esc(br) : '') + ' ในระบบแจ้งเตือนวันหมดอายุ</div>';
        return;
      }
      const uniqueNames = [...new Set(inspectRows.map(r => r.name))];
      const headerTitle = uniqueNames.length === 1 ? uniqueNames[0] : 'พบ ' + uniqueNames.length + ' สินค้าที่ตรงกับ “' + q + '”';
      const urgentCount = s.expired + s.week;
      $('#inspectSummary').hidden = false;
      $('#inspectSummary').innerHTML =
        '<div class="inspect-prod"><strong>' + esc(headerTitle) + '</strong>' + (uniqueNames.length === 1 && inspectRows[0].barcode ? '<small class="barcode">' + esc(inspectRows[0].barcode) + '</small>' : '') + '</div>' +
        '<div class="inspect-kpis">' +
          '<div><span>นำเข้าทั้งหมด</span><strong>' + numFmt.format(s.total) + ' ล็อต</strong></div>' +
          '<div><span>รอตรวจสอบจุดวาง</span><strong>' + numFmt.format(s.open) + ' ล็อต</strong></div>' +
          '<div><span>ตรวจสอบจุดวางแล้ว</span><strong>' + numFmt.format(s.closed) + ' ล็อต</strong></div>' +
          (urgentCount ? '<div class="warn"><span>หมดอายุ / ≤ 7 วัน</span><strong>' + numFmt.format(urgentCount) + ' ล็อต</strong></div>' : '') +
        '</div>';
      $('#inspectResults').innerHTML = inspectRows.map(r => {
        const dayText = r.days < 0 ? 'เลยกำหนด ' + numFmt.format(-r.days) + ' วัน' : r.days === 0 ? 'หมดอายุวันนี้' : 'อีก ' + numFmt.format(r.days) + ' วัน';
        const qtyText = r.quantity === null ? 'ไม่ระบุจำนวน' : numFmt.format(r.quantity) + ' ' + esc(r.unit);
        const stBadge = '<span class="badge ' + (r.status === 'closed' ? 'closed' : 'active') + '">' + (statusLabels[r.status] || 'รอตรวจสอบจุดวาง') + '</span>';
        let btns = '<button type="button" class="action" data-iact="history" data-id="' + r.id + '">ประวัติ</button>';
        if (data.me.edit) {
          btns += r.status === 'closed'
            ? '<button type="button" class="action" data-iact="active" data-id="' + r.id + '">เปิดอีกครั้ง</button>'
            : '<button type="button" class="action checked" data-iact="closed" data-id="' + r.id + '">ตรวจสอบจุดวางแล้ว</button>';
        }
        return '<div class="inspect-card">' +
          '<div class="inspect-card-top"><span class="lot-number">' + esc(r.lot) + '</span>' + stBadge + '</div>' +
          (uniqueNames.length > 1 ? '<div class="inspect-card-name">' + esc(r.name) + ' <small class="barcode">' + esc(r.barcode || '') + '</small></div>' : '') +
          '<div class="inspect-card-exp"><strong>หมดอายุ ' + date(r.expires) + '</strong> <span class="badge ' + r.bucket + '">' + dayText + '</span></div>' +
          '<div class="inspect-card-meta">' + esc(r.branch) + ' · ' + esc(r.location || 'ไม่ระบุจุดวาง') + ' · ' + qtyText + ' · บันทึก ' + time(r.createdTs) + '</div>' +
          (r.note ? '<div class="inspect-card-meta">หมายเหตุ: ' + esc(r.note) + '</div>' : '') +
          '<div class="inspect-card-acts">' + btns + '</div>' +
        '</div>';
      }).join('');
    } catch (e) {
      if (seq === inspectSeq) $('#inspectResults').innerHTML = '<div class="error">' + esc(e.message) + '</div>';
    } finally {
      if (seq === inspectSeq) $('#inspectSearchBtn').disabled = false;
    }
  }
  $('#inspectBtn').addEventListener('click', openInspect);

  /* ==================== วิเคราะห์ข้อมูลสินค้าหมดอายุ (KPI + รายเดือน + ส่งออก/พิมพ์) ==================== */
  let analyticsSeq = 0, analyticsRows = [], analyticsLoadedAt = 0;
  const thShortMonths = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];

  function bangkokTodayIso() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const m = Object.fromEntries(parts.map(p => [p.type, p.value]));
    return m.year + '-' + m.month + '-' + m.day;
  }

  function formatMonthLabel(ym) {
    const [y, mo] = ym.split('-').map(Number);
    return thShortMonths[mo - 1] + ' ' + String((y + 543) % 100).padStart(2, '0');
  }

  function populateAnalyticsBranches() {
    const sel = $('#analyticsBranch');
    if (!sel) return;
    const prev = sel.value;
    const branches = [...new Set([
      ...((data && data.branches) || []),
      ...((catalog && catalog.branches) || []),
      ...analyticsRows.map(r => r.branch).filter(Boolean)
    ])].sort();
    sel.innerHTML = '<option value="">ทุกสาขา</option>' + branches.map(b => '<option value="' + esc(b) + '">' + esc(b) + '</option>').join('');
    if (prev && branches.includes(prev)) sel.value = prev;
  }

  async function loadAnalyticsData(force = false) {
    if (!token || !user) return;
    const seq = ++analyticsSeq;
    const statusEl = $('#analyticsStatus');
    const refreshBtn = $('#analyticsRefreshBtn');
    if (refreshBtn) refreshBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'กำลังโหลดข้อมูลทั้งหมดเพื่อวิเคราะห์…';
    try {
      const all = [];
      let p = 1, totalPages = 1;
      while (p <= totalPages && p <= 40) {
        const res = await call('expiryList', { page: p, bucket: 'all', q: '', branch: '', state: 'all', sort: 'expires_asc' });
        if (seq !== analyticsSeq) return;
        const rows = Array.isArray(res.rows) ? res.rows : [];
        all.push(...rows);
        const ps = res.pageSize || 50;
        totalPages = Math.max(1, Math.ceil((res.total || rows.length) / ps));
        if (rows.length === 0) break;
        p++;
      }
      analyticsRows = all;
      analyticsLoadedAt = Date.now();
      populateAnalyticsBranches();
      renderAnalytics();
    } catch (e) {
      if (seq === analyticsSeq && statusEl) statusEl.textContent = 'โหลดข้อมูลวิเคราะห์ไม่สำเร็จ: ' + e.message;
    } finally {
      if (seq === analyticsSeq && refreshBtn) refreshBtn.disabled = false;
    }
  }

  function analyticsStateText(state) {
    if (state === 'open') return 'ยังมีสินค้าบนจุดวาง';
    if (state === 'closed') return 'ไม่มีสินค้าแล้ว (กดตรวจแล้ว)';
    return 'ทุกสถานะ (ไม่รวมหมดอายุที่ตรวจแล้ว)';
  }

  function computeAnalytics() {
    const branch = $('#analyticsBranch') ? $('#analyticsBranch').value : '';
    const state = $('#analyticsState') ? $('#analyticsState').value : 'open';
    const monthsCount = Number($('#analyticsMonths') ? $('#analyticsMonths').value : 12) || 12;

    const rawBranchRows = analyticsRows.filter(r => !branch || r.branch === branch);
    // รายการที่หมดอายุแล้วและกดตรวจสอบจุดวางแล้ว (ไม่มีสินค้าแล้ว) จะไม่นำมาวิเคราะห์
    const excludedExpiredClosed = rawBranchRows.filter(r => r.status === 'closed' && r.days < 0).length;
    const branchRows = rawBranchRows.filter(r => !(r.status === 'closed' && r.days < 0));

    const filtered = branchRows.filter(r => {
      if (state === 'open') return r.status !== 'closed';
      if (state === 'closed') return r.status === 'closed';
      return true;
    });

    const openTotal = branchRows.filter(r => r.status !== 'closed').length;
    const closedTotal = branchRows.filter(r => r.status === 'closed').length;
    const openInFilter = filtered.filter(r => r.status !== 'closed').length;
    const closedInFilter = filtered.filter(r => r.status === 'closed').length;

    const expiredCount = filtered.filter(r => r.days < 0).length;
    const within30Count = filtered.filter(r => r.days >= 0 && r.days <= 30).length;
    const urgent30Count = expiredCount + within30Count;

    const d31to60Count = filtered.filter(r => r.days >= 31 && r.days <= 60).length;
    const d61to90Count = filtered.filter(r => r.days >= 61 && r.days <= 90).length;
    const warn31to90Count = d31to60Count + d61to90Count;

    let qtySum = 0, qtyItems = 0;
    for (const r of filtered) {
      if (r.quantity !== null && r.quantity !== undefined && !Number.isNaN(Number(r.quantity))) {
        qtySum += Number(r.quantity);
        qtyItems++;
      }
    }

    const today = bangkokTodayIso();
    const [ty, tm] = today.split('-').map(Number);
    const monthKeys = [];
    for (let i = 0; i < monthsCount; i++) {
      const d = new Date(Date.UTC(ty, tm - 1 + i, 1));
      monthKeys.push(d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'));
    }
    const firstYm = monthKeys[0];
    const lastYm = monthKeys[monthKeys.length - 1];

    const overdue = { key: 'overdue', label: 'หมดอายุแล้ว', total: 0, open: 0, closed: 0, qty: 0 };
    const monthMap = new Map(monthKeys.map(k => [k, { key: k, label: formatMonthLabel(k), total: 0, open: 0, closed: 0, qty: 0 }]));
    const beyond = { key: 'beyond', label: 'เกิน ' + monthsCount + ' เดือน', total: 0, open: 0, closed: 0, qty: 0 };

    for (const r of filtered) {
      const ym = String(r.expires || '').slice(0, 7);
      const q = (r.quantity !== null && r.quantity !== undefined && !Number.isNaN(Number(r.quantity))) ? Number(r.quantity) : 0;
      const isClosed = r.status === 'closed';
      let bucketObj = null;
      if (r.days < 0 || (ym && ym < firstYm)) bucketObj = overdue;
      else if (monthMap.has(ym)) bucketObj = monthMap.get(ym);
      else bucketObj = beyond;
      bucketObj.total++;
      if (isClosed) bucketObj.closed++; else bucketObj.open++;
      bucketObj.qty += q;
    }

    const series = [];
    if (overdue.total > 0) series.push(overdue);
    for (const k of monthKeys) series.push(monthMap.get(k));

    return {
      branch, state, monthsCount, today,
      filtered,
      openTotal, closedTotal, openInFilter, closedInFilter, excludedExpiredClosed,
      expiredCount, within30Count, urgent30Count,
      d31to60Count, d61to90Count, warn31to90Count,
      qtySum, qtyItems,
      series, overdue, beyond, lastYm
    };
  }

  function renderAnalytics() {
    const m = computeAnalytics();
    const stateLabel = analyticsStateText(m.state);
    const branchLabel = m.branch || 'ทุกสาขา';
    const exclNote = m.excludedExpiredClosed > 0
      ? ' · ไม่รวมหมดอายุที่ตรวจแล้ว ' + numFmt.format(m.excludedExpiredClosed) + ' รายการ'
      : '';
    $('#analyticsStatus').textContent = 'ข้อมูล ณ ' + time(analyticsLoadedAt || Date.now()) + ' · ' + branchLabel + ' · ' + stateLabel + ' (' + numFmt.format(m.filtered.length) + ' รายการ)' + exclNote;

    const kpi1Title = m.state === 'open' ? 'ยังมีสินค้าบนจุดวาง' : m.state === 'closed' ? 'ไม่มีสินค้าแล้ว (ยังไม่หมดอายุ)' : 'รายการตามตัวกรอง';
    const kpi1Sub = m.state === 'open'
      ? 'เฉพาะล็อตที่ยังไม่ได้กดตรวจสอบจุดวาง'
      : 'ยังมีบนจุดวาง ' + numFmt.format(m.openInFilter) + ' · ไม่มีสินค้าแล้ว ' + numFmt.format(m.closedInFilter);

    $('#analyticsKpis').innerHTML =
      '<div class="akpi"><span class="akpi-label">' + kpi1Title + '</span><strong class="akpi-val">' + numFmt.format(m.filtered.length) + '</strong><span class="akpi-sub">' + kpi1Sub + '</span></div>' +
      '<div class="akpi' + (m.urgent30Count > 0 ? ' danger' : '') + '"><span class="akpi-label">เร่งด่วน (≤ 30 วัน)</span><strong class="akpi-val">' + numFmt.format(m.urgent30Count) + '</strong><span class="akpi-sub">หมดอายุแล้ว ' + numFmt.format(m.expiredCount) + ' · ภายใน 30 วัน ' + numFmt.format(m.within30Count) + '</span></div>' +
      '<div class="akpi' + (m.warn31to90Count > 0 ? ' warn' : '') + '"><span class="akpi-label">ใกล้หมดอายุ (31–90 วัน)</span><strong class="akpi-val">' + numFmt.format(m.warn31to90Count) + '</strong><span class="akpi-sub">31–60 วัน ' + numFmt.format(m.d31to60Count) + ' · 61–90 วัน ' + numFmt.format(m.d61to90Count) + '</span></div>' +
      '<div class="akpi"><span class="akpi-label">ยอดรวมจำนวนสินค้า</span><strong class="akpi-val">' + numFmt.format(m.qtySum) + '</strong><span class="akpi-sub">จาก ' + numFmt.format(m.qtyItems) + ' รายการที่ระบุจำนวน</span></div>';

    const maxVal = Math.max(1, ...m.series.map(s => s.total));
    $('#analyticsChartSub').textContent = 'แสดงแนวโน้ม ' + m.monthsCount + ' เดือนข้างหน้า (' + branchLabel + ' · ' + stateLabel + ')';
    $('#analyticsChart').innerHTML = m.series.map(s => {
      const pct = s.total > 0 ? Math.max(6, Math.round((s.total / maxVal) * 100)) : 2;
      const cls = s.total === 0 ? 'zero' : (s.key === 'overdue' ? 'overdue' : '');
      const title = s.label + ': ' + s.total + ' ล็อต (ยังมีบนจุดวาง ' + s.open + ', ไม่มีสินค้าแล้ว ' + s.closed + (s.qty > 0 ? ', รวม ' + numFmt.format(s.qty) + ' ชิ้น' : '') + ')';
      return '<div class="achart-col" title="' + esc(title) + '">' +
        '<span class="achart-count">' + (s.total > 0 ? numFmt.format(s.total) : '0') + '</span>' +
        '<div class="achart-track"><div class="achart-fill ' + cls + '" style="height:' + pct + '%"></div></div>' +
        '<span class="achart-label">' + esc(s.label) + '</span>' +
      '</div>';
    }).join('');

    const rangeNote = m.beyond.total > 0
      ? 'มีอีก ' + numFmt.format(m.beyond.total) + ' รายการที่หมดอายุเกิน ' + m.monthsCount + ' เดือนข้างหน้า'
      : 'ครอบคลุมรายการทั้งหมดในช่วงเวลาที่เลือกแล้ว';
    $('#analyticsExtraNote').textContent = rangeNote + ' · รายการที่หมดอายุและกดตรวจสอบจุดวางแล้ว (ไม่มีสินค้าแล้ว) จะไม่ถูกนำมาวิเคราะห์';

    const tableRows = [...m.series, ...(m.beyond.total > 0 ? [m.beyond] : [])];
    $('#analyticsMonthlyBody').innerHTML = tableRows.map(s =>
      '<tr><td>' + esc(s.label) + '</td><td><strong>' + numFmt.format(s.total) + '</strong></td><td>' + numFmt.format(s.open) + '</td><td>' + numFmt.format(s.closed) + '</td><td>' + (s.qty > 0 ? numFmt.format(s.qty) : '—') + '</td></tr>'
    ).join('');
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportAnalyticsCsv() {
    const m = computeAnalytics();
    const stateLabel = analyticsStateText(m.state);
    const branchLabel = m.branch || 'ทุกสาขา';
    const lines = [
      ['รายงานวิเคราะห์สินค้าหมดอายุ CMUCOOP SUPPORT'],
      ['สาขา', branchLabel, 'สถานะ', stateLabel, 'วันที่ออกรายงาน', time(Date.now())],
      ['หมายเหตุ', 'รายการที่หมดอายุแล้วและกดตรวจสอบจุดวางแล้ว (ไม่มีสินค้าแล้ว) จะไม่ถูกนำมาวิเคราะห์ (' + m.excludedExpiredClosed + ' รายการถูกตัดออก)'],
      [],
      ['สรุปภาพรวม (KPI)'],
      ['รายการตามตัวกรอง', m.filtered.length, 'เร่งด่วน (<= 30 วัน)', m.urgent30Count, 'ใกล้หมดอายุ (31-90 วัน)', m.warn31to90Count, 'ยอดรวมจำนวนสินค้า', m.qtySum],
      [],
      ['สรุปรายเดือน (' + m.monthsCount + ' เดือนข้างหน้า)'],
      ['ช่วงเดือน', 'ทั้งหมด (ล็อต)', 'ยังมีบนจุดวาง', 'ไม่มีสินค้าแล้ว', 'จำนวนชิ้นรวม'],
      ...[...m.series, ...(m.beyond.total > 0 ? [m.beyond] : [])].map(s => [s.label, s.total, s.open, s.closed, s.qty]),
      [],
      ['รายละเอียดรายการทั้งหมดตามตัวกรอง'],
      ['เลขล็อต', 'บาร์โค้ด', 'ชื่อสินค้า', 'สาขา', 'จุดวาง', 'วันหมดอายุ', 'เหลือ(วัน)', 'จำนวน', 'หน่วย', 'สถานะ', 'หมายเหตุ'],
      ...m.filtered.map(r => [r.lot, r.barcode || '', r.name, r.branch, r.location || '', date(r.expires), r.days, r.quantity == null ? '' : r.quantity, r.unit || '', statusLabels[r.status] || r.status, r.note || ''])
    ];
    const csv = '\uFEFF' + lines.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'วิเคราะห์สินค้าหมดอายุ_' + m.today + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('ส่งออกไฟล์ Excel (.csv) เรียบร้อยแล้ว');
  }

  function printAnalyticsReport() {
    const m = computeAnalytics();
    const stateLabel = analyticsStateText(m.state);
    const branchLabel = m.branch || 'ทุกสาขา';
    const tableRows = [...m.series, ...(m.beyond.total > 0 ? [m.beyond] : [])];
    const maxVal = Math.max(1, ...m.series.map(s => s.total));
    const barsHtml = m.series.map(s => {
      const pct = s.total > 0 ? Math.max(6, Math.round((s.total / maxVal) * 100)) : 2;
      const color = s.total === 0 ? '#d4d4d8' : (s.key === 'overdue' ? '#dc2626' : '#6b3fa0');
      return '<div class="col"><div class="cnt">' + numFmt.format(s.total) + '</div><div class="trk"><div class="bar" style="height:' + pct + '%;background:' + color + '"></div></div><div class="lbl">' + esc(s.label) + '</div></div>';
    }).join('');
    const w = window.open('', '_blank', 'width=960,height=760');
    if (!w) { toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาตป๊อปอัป', true); return; }
    w.document.write('<!doctype html><html lang="th"><head><meta charset="utf-8"><title>รายงานวิเคราะห์สินค้าหมดอายุ</title><style>' +
      '@page{size:A4;margin:14mm}body{font-family:"TH Sarabun New",Sarabun,Tahoma,sans-serif;color:#18181b;margin:0;padding:18px;font-size:15px}' +
      'h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:18px 0 8px}.meta{color:#52525b;font-size:14px;margin-bottom:14px}' +
      '.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}.kpi{border:1px solid #d4d4d8;border-radius:8px;padding:10px 12px}.kpi span{display:block;font-size:13px;color:#52525b}.kpi strong{display:block;font-size:22px;margin:2px 0}.kpi small{font-size:12px;color:#71717a}' +
      '.chart{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:6px;align-items:end;height:170px;border-bottom:1px solid #d4d4d8;padding:10px 4px 4px}.col{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}.cnt{font-size:13px;font-weight:700}.trk{width:28px;height:110px;display:flex;align-items:flex-end}.bar{width:100%;border-radius:4px 4px 0 0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.lbl{font-size:12px;margin-top:4px;white-space:nowrap}' +
      'table{width:100%;border-collapse:collapse;margin-top:8px;font-size:14px}th,td{border:1px solid #d4d4d8;padding:6px 8px;text-align:left}th{background:#f4f4f5;-webkit-print-color-adjust:exact;print-color-adjust:exact}th:not(:first-child),td:not(:first-child){text-align:right}' +
      '</style></head><body>' +
      '<h1>รายงานวิเคราะห์สินค้าหมดอายุ · CMUCOOP SUPPORT</h1>' +
      '<div class="meta">สาขา: ' + esc(branchLabel) + ' · สถานะ: ' + esc(stateLabel) + (m.excludedExpiredClosed > 0 ? ' · ไม่รวมหมดอายุที่ตรวจแล้ว ' + numFmt.format(m.excludedExpiredClosed) + ' รายการ' : '') + ' · พิมพ์เมื่อ ' + esc(time(Date.now())) + '</div>' +
      '<div class="kpis">' +
      '<div class="kpi"><span>' + (m.state === 'open' ? 'ยังมีสินค้าบนจุดวาง' : 'รายการตามตัวกรอง') + '</span><strong>' + numFmt.format(m.filtered.length) + '</strong><small>ยังมีบนจุดวาง ' + numFmt.format(m.openInFilter) + ' · ไม่มีสินค้าแล้ว ' + numFmt.format(m.closedInFilter) + '</small></div>' +
      '<div class="kpi"><span>เร่งด่วน (≤ 30 วัน)</span><strong>' + numFmt.format(m.urgent30Count) + '</strong><small>หมดอายุแล้ว ' + numFmt.format(m.expiredCount) + ' · ภายใน 30 วัน ' + numFmt.format(m.within30Count) + '</small></div>' +
      '<div class="kpi"><span>ใกล้หมดอายุ (31–90 วัน)</span><strong>' + numFmt.format(m.warn31to90Count) + '</strong><small>31–60 วัน ' + numFmt.format(m.d31to60Count) + ' · 61–90 วัน ' + numFmt.format(m.d61to90Count) + '</small></div>' +
      '<div class="kpi"><span>ยอดรวมจำนวนสินค้า</span><strong>' + numFmt.format(m.qtySum) + '</strong><small>จาก ' + numFmt.format(m.qtyItems) + ' รายการที่ระบุ</small></div>' +
      '</div>' +
      '<h2>แนวโน้มสินค้าหมดอายุรายเดือน (' + m.monthsCount + ' เดือนข้างหน้า)</h2>' +
      '<div class="chart">' + barsHtml + '</div>' +
      '<h2>ตารางสรุปรายเดือน</h2>' +
      '<table><thead><tr><th>ช่วงเดือน</th><th>ทั้งหมด (ล็อต)</th><th>ยังมีบนจุดวาง</th><th>ไม่มีสินค้าแล้ว</th><th>จำนวนชิ้นรวม</th></tr></thead><tbody>' +
      tableRows.map(s => '<tr><td>' + esc(s.label) + '</td><td>' + numFmt.format(s.total) + '</td><td>' + numFmt.format(s.open) + '</td><td>' + numFmt.format(s.closed) + '</td><td>' + (s.qty > 0 ? numFmt.format(s.qty) : '—') + '</td></tr>').join('') +
      '</tbody></table>' +
      '<script>window.onload=function(){window.print();};</script></body></html>');
    w.document.close();
  }

  function openAnalytics() {
    populateAnalyticsBranches();
    if ($('#analyticsBranch') && $('#branchFilter').value) $('#analyticsBranch').value = $('#branchFilter').value;
    $('#analyticsDialog').showModal();
    loadAnalyticsData(true);
  }

  if ($('#analyticsBtn')) $('#analyticsBtn').addEventListener('click', openAnalytics);
  if ($('#closeAnalytics')) $('#closeAnalytics').addEventListener('click', () => $('#analyticsDialog').close());
  if ($('#cancelAnalytics')) $('#cancelAnalytics').addEventListener('click', () => $('#analyticsDialog').close());
  if ($('#analyticsBranch')) $('#analyticsBranch').addEventListener('change', renderAnalytics);
  if ($('#analyticsState')) $('#analyticsState').addEventListener('change', renderAnalytics);
  if ($('#analyticsMonths')) $('#analyticsMonths').addEventListener('change', renderAnalytics);
  if ($('#analyticsRefreshBtn')) $('#analyticsRefreshBtn').addEventListener('click', () => loadAnalyticsData(true));
  if ($('#analyticsExportBtn')) $('#analyticsExportBtn').addEventListener('click', exportAnalyticsCsv);
  if ($('#analyticsPrintBtn')) $('#analyticsPrintBtn').addEventListener('click', printAnalyticsReport);

  $('#closeInspect').addEventListener('click', () => { closeCamera(); $('#inspectDialog').close(); });
  $('#cancelInspect').addEventListener('click', () => { closeCamera(); $('#inspectDialog').close(); });
  $('#inspectSearchBtn').addEventListener('click', runInspect);
  $('#inspectBranch').addEventListener('change', () => { if ($('#inspectInput').value.trim()) runInspect(); });
  $('#inspectInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runInspect(); } });
  $('#inspectScanBtn').addEventListener('click', () => { cameraMode = 'inspect'; $('#cameraDialog').showModal(); scanner.start(); });
  $('#inspectResults').addEventListener('click', async e => {
    const b = e.target.closest('[data-iact]'); if (!b) return;
    const row = inspectRows.find(r => r.id === Number(b.dataset.id)); if (!row) return;
    const act = b.dataset.iact;
    if (act === 'history') { await showHistory(row); return; }
    if (act === 'closed' && !confirm('ยืนยันว่าไม่พบสินค้าล็อตนี้บนจุดวางแล้ว ' + row.lot + ' (' + row.name + ')?\n(หากยังมีสินค้าอยู่ไม่ต้องกด)')) return;
    b.disabled = true;
    try {
      await call('expirySetStatus', row.id, row.version, act);
      toast(act === 'closed' ? 'ทำเครื่องหมายตรวจสอบจุดวางแล้ว: ' + row.lot : 'เปิดแจ้งเตือนอีกครั้งแล้ว');
      await Promise.all([runInspect(), load(true)]);
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });
  async function showHistory(row) {
    const seq = ++historySeq;
    $('#historyTitle').textContent = 'ประวัติ ' + row.lot; $('#historyContent').textContent = 'กำลังโหลด…'; $('#historyDialog').showModal();
    try {
      const result = await call('expiryHistory', row.id); if (seq !== historySeq || !$('#historyDialog').open) return;
      const r = result.lot;
      $('#historyContent').innerHTML = '<div class="history-meta"><div><strong>' + esc(r.name) + '</strong><br>' + esc(r.barcode || 'ไม่มีบาร์โค้ด') + '</div><div>' + esc(r.branch) + ' · ' + esc(r.location || 'ไม่ระบุจุดวาง') + '</div><div>หมดอายุ ' + date(r.expires) + '</div><div>จำนวน: ' + (r.quantity == null ? 'ไม่ระบุ' : numFmt.format(r.quantity) + ' ' + esc(r.unit)) + '</div><div>สถานะ: ' + statusLabels[r.status] + '</div><div>หมายเหตุ: ' + esc(r.note || '—') + '</div></div><p class="helper">แสดงประวัติล่าสุดไม่เกิน 100 รายการ</p>' +
        result.events.map(e => '<div class="history-event"><strong>' + esc(e.action) + '</strong><small>' + time(e.ts) + ' · ' + esc(e.who) + ' · รุ่น ' + e.version + '</small><details><summary>รายละเอียดการบันทึก</summary><pre>' + esc(historyDetail(e.detail)) + '</pre></details></div>').join('');
    } catch (e) { if (seq === historySeq) $('#historyContent').textContent = e.message; }
  }
  function historyDetail(raw) {
    try {
      const d = JSON.parse(raw), names = { barcode: 'บาร์โค้ด', name: 'สินค้า', branch: 'สาขา', location: 'จุดวาง', expires: 'วันหมดอายุ', quantity: 'จำนวน', unit: 'หน่วย', note: 'หมายเหตุ', status: 'สถานะ' };
      const show = value => value == null || value === '' ? 'ไม่ระบุ' : String(value);
      if (d.from) return statusLabels[d.from] + ' → ' + statusLabels[d.to];
      const after = d.after || d, before = d.before;
      return Object.keys(names).filter(k => Object.hasOwn(after, k) && (!before || before[k] !== after[k])).map(k => names[k] + ': ' + (before ? show(before[k]) + ' → ' : '') + show(after[k])).join('\n');
    } catch (_) { return String(raw); }
  }
  $('#closeHistory').addEventListener('click', () => { historySeq++; $('#historyDialog').close(); });
  $('#historyDialog').addEventListener('close', () => { historySeq++; });
  (async function init() {
    const hash = new URLSearchParams(location.hash.slice(1));
    try { token = hash.get('t') || sessionStorage.getItem('pm_tok') || ''; } catch (_) { token = hash.get('t') || ''; }
    if (hash.has('t')) history.replaceState(null, '', location.pathname + location.search);
    if (!token) { $('#username').focus(); return; }
    try { await startApp(); } catch (e) { showLogin(e.message === 'SESSION_EXPIRED' ? 'กรุณาเข้าสู่ระบบอีกครั้ง' : e.message); }
  })();

if (window.CMUCOOP_SYNC) {
    window.CMUCOOP_SYNC.on('expiry', function () {
      if (token && user) load(true);
    }, {
      canRefresh: function () { return !window.CMUCOOP_SYNC.isEditing(); }
    });
  }
})();
