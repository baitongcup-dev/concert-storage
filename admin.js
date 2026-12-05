/* Admin panel */
(function () {
  'use strict';

  const {
    sb, esc, cleanX, baht, timeAgo, fmtTime, fmtDateTime, toast, copyText,
    compressImage, uploadImage, ticketUrl, shareMessage, SIZE_INFO,
    uuid, spotUrl, sizeLabel, sizeShort, statusPill,
  } = window.App;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const SLOT_PRESETS = ['หลังคอนเลิกทันที', 'ภายใน 1 ชม. หลังคอนเลิก'];

  const state = {
    started: false, wired: false, channel: null,
    settings: null, bookings: [], options: [], formOptions: [],
    optEdits: [], optDeleted: [], status: 'open',
    tab: 'active', search: '', allEvents: false,
    // form
    editing: null, size: null, payment: 'unpaid', slotMode: '',
    newPhoto: null, removePhoto: false, saving: false,
    // detail
    detailId: null, justCreatedId: null,
    // settings
    locPhoto: undefined, // undefined = ไม่เปลี่ยน, null = ลบ, Blob = รูปใหม่
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignore */ } },
  };

  const show = (sel) => $(sel).classList.remove('hidden');
  const hide = (sel) => $(sel).classList.add('hidden');
  const findB = (id) => state.bookings.find((b) => b.id === id);
  const sum = (arr) => arr.reduce((t, b) => t + Number(b.price || 0), 0);

  // =============================================================
  // Boot & auth
  // =============================================================
  async function boot() {
    if (!sb) { show('#setup-warning'); return; }
    state.allEvents = !!store.get('allEvents', false);
    $('#all-events').checked = state.allEvents;
    bindUI();

    sb.auth.onAuthStateChange((event, session) => {
      // อย่า await คำสั่ง supabase ใน callback นี้ตรง ๆ (อาจค้าง) — เลื่อนไปทำทีหลัง
      if (session && !state.started) setTimeout(start, 0);
      if (event === 'SIGNED_OUT') { state.started = false; showLogin(); }
    });

    const { data } = await sb.auth.getSession();
    if (data.session) start(); else showLogin();
  }

  function showLogin() {
    hide('#app-view');
    show('#login-view');
  }

  async function start() {
    if (state.started) return;
    state.started = true;
    hide('#login-view');
    show('#app-view');
    await refreshAll();
    subscribe();
    if (!state.wired) {
      state.wired = true;
      setInterval(renderLocation, 30000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && state.started) refreshAll();
      });
    }
  }

  async function onLogin(e) {
    e.preventDefault();
    const btn = $('#login-btn');
    const err = $('#login-error');
    err.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'กำลังเข้าสู่ระบบ…';
    const { error } = await sb.auth.signInWithPassword({
      email: $('#login-email').value.trim(),
      password: $('#login-password').value,
    });
    btn.disabled = false;
    btn.textContent = 'เข้าสู่ระบบ';
    if (error) {
      err.textContent = /invalid/i.test(error.message) ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' : error.message;
      err.classList.remove('hidden');
    }
  }

  async function logout() {
    if (!confirm('ออกจากระบบ?')) return;
    if (state.channel) { sb.removeChannel(state.channel); state.channel = null; }
    await sb.auth.signOut();
  }

  // =============================================================
  // Data
  // =============================================================
  async function refreshAll() {
    await Promise.all([loadSettings(), loadOptions()]);
    await loadBookings();
  }

  async function loadOptions() {
    const { data, error } = await sb.from('price_options').select('*').order('sort', { ascending: true });
    if (error) { toast('โหลดประเภทของไม่สำเร็จ: ' + error.message, 'error'); return; }
    state.options = data || [];
  }

  async function loadSettings() {
    const { data, error } = await sb.from('shop_settings').select('*').eq('id', 1).maybeSingle();
    if (error) { toast('โหลดการตั้งค่าไม่สำเร็จ: ' + error.message, 'error'); return; }
    state.settings = data || { id: 1, event_name: '', current_location: '' };
    renderLocation();
  }

  async function loadBookings() {
    let q = sb.from('bookings').select('*').order('created_at', { ascending: false }).limit(2000);
    if (!state.allEvents && state.settings && state.settings.event_name) {
      q = q.eq('event_name', state.settings.event_name);
    }
    const { data, error } = await q;
    if (error) { toast('โหลดรายการไม่สำเร็จ: ' + error.message, 'error'); return; }
    state.bookings = data || [];
    renderList();
    if (state.detailId) renderDetail();
  }

  // ฐานข้อมูลห้ามแท็กซ้ำที่ยังฝากอยู่ในงานเดียวกัน (unique index)
  function isDupTagError(err) {
    return !!err && (err.code === '23505' || /bookings_one_active_tag/.test(err.message || ''));
  }

  function upsertLocal(row) {
    const i = state.bookings.findIndex((b) => b.id === row.id);
    if (i >= 0) state.bookings[i] = row; else state.bookings.unshift(row);
  }

  async function updateBooking(id, patch, okMsg) {
    const { data, error } = await sb.from('bookings').update(patch).eq('id', id).select().single();
    if (error) {
      toast(isDupTagError(error)
        ? 'ทำไม่ได้: แท็กนี้มีรายการอื่นที่กำลังฝากอยู่ในงานนี้'
        : 'บันทึกไม่สำเร็จ: ' + error.message, 'error');
      return null;
    }
    upsertLocal(data);
    renderList();
    if (state.detailId) renderDetail();
    if (okMsg) toast(okMsg, 'success');
    return data;
  }

  let reloadTimer;
  function subscribe() {
    if (state.channel) return;
    state.channel = sb.channel('admin-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(loadBookings, 500);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'shop_settings' }, (p) => {
        const prevEvent = state.settings && state.settings.event_name;
        state.settings = Object.assign({}, state.settings, p.new);
        renderLocation();
        if (p.new.event_name !== prevEvent) loadBookings();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_options' }, () => loadOptions())
      .subscribe();
  }

  // =============================================================
  // Render: header / location / stats / list
  // =============================================================
  function renderLocation() {
    const s = state.settings;
    if (!s) return;
    $('#event-name').textContent = s.event_name || '— ยังไม่ตั้งชื่ออีเวนต์ —';
    $('#location-text').textContent = s.current_location || 'ยังไม่ได้ตั้งจุดนัด';
    $('#location-updated').textContent = s.updated_at ? `อัปเดต ${fmtTime(s.updated_at)} · ${timeAgo(s.updated_at)}` : '';
    $('#location-status').innerHTML = statusPill(s.shop_status);
    const img = $('#location-thumb');
    if (s.location_image_url) {
      if (img.getAttribute('src') !== s.location_image_url) img.src = s.location_image_url;
      img.classList.remove('hidden');
    } else {
      img.classList.add('hidden');
      img.removeAttribute('src');
    }
  }

  function payPill(b) {
    return b.payment_status === 'paid'
      ? '<span class="text-emerald-400">ชำระแล้ว</span>'
      : '<span class="text-red-400 font-semibold">ยังไม่ชำระ</span>';
  }

  function statusText(b) {
    if (b.status === 'stored') return '🟢 กำลังฝากอยู่';
    if (b.status === 'returned') return `⚪ รับคืนแล้ว ${fmtDateTime(b.returned_at)}`;
    return '⛔ ยกเลิกแล้ว';
  }

  function renderList() {
    const all = state.bookings;
    const live = all.filter((b) => b.status !== 'cancelled');
    const active = all.filter((b) => b.status === 'stored');

    $('#stat-active').textContent = active.length;
    $('#stat-paid').textContent = baht(sum(live.filter((b) => b.payment_status === 'paid')));
    $('#stat-unpaid').textContent = baht(sum(active.filter((b) => b.payment_status === 'unpaid')));
    $('#count-active').textContent = `(${active.length})`;
    $('#count-returned').textContent = `(${all.length - active.length})`;
    $$('.tab').forEach((t) => t.classList.toggle('tab-on', t.dataset.tab === state.tab));

    let rows = state.tab === 'active'
      ? active.slice()
      : all.filter((b) => b.status !== 'stored')
        .sort((a, b) => new Date(b.returned_at || b.created_at) - new Date(a.returned_at || a.created_at));

    const term = state.search.trim().toLowerCase().replace(/^[@#]/, '');
    if (term) {
      rows = rows.filter((b) => [b.tag_number, b.customer_name, b.x_account]
        .some((v) => String(v || '').toLowerCase().includes(term)));
      const exact = normTag(term).toLowerCase();
      rows.sort((a, b) => (String(b.tag_number).toLowerCase() === exact) - (String(a.tag_number).toLowerCase() === exact));
    }

    const list = $('#list');
    if (!rows.length) {
      list.innerHTML = `<div class="text-center text-zinc-500 py-12">${
        term ? 'ไม่พบรายการที่ค้นหา' : state.tab === 'active' ? 'ยังไม่มีของฝากอยู่ — กด “＋ รับฝากใหม่”' : 'ยังไม่มีรายการรับคืน'
      }</div>`;
      return;
    }
    list.innerHTML = rows.map(cardHTML).join('');
  }

  function cardHTML(b) {
    const stored = b.status === 'stored';
    const unpaid = b.payment_status === 'unpaid';
    const alert = stored && unpaid;
    return `
    <article class="card ${alert ? 'card-alert' : ''}" data-id="${esc(b.id)}">
      <button type="button" class="card-main" data-act="open">
        <span class="tag-badge ${alert ? 'tag-badge-alert' : stored ? '' : 'tag-badge-muted'}">#${esc(b.tag_number)}</span>
        <span class="flex-1 min-w-0">
          <span class="block font-semibold truncate">${esc(b.customer_name)} <span class="font-normal text-zinc-400">@${esc(b.x_account)}</span></span>
          <span class="block text-sm text-zinc-400 mt-0.5">${esc(sizeShort(b))} · ${baht(b.price)}฿ · ${payPill(b)}</span>
          ${b.pickup_time_slot ? `<span class="block text-xs text-zinc-500 mt-0.5">🕒 ${esc(b.pickup_time_slot)}</span>` : ''}
          ${!stored ? `<span class="block text-xs text-zinc-500 mt-0.5">${esc(statusText(b))}</span>` : ''}
          ${state.allEvents ? `<span class="block text-xs text-amber-300/80 mt-0.5">🎤 ${esc(b.event_name)}</span>` : ''}
        </span>
        ${b.image_url ? `<img src="${esc(b.image_url)}" alt="" loading="lazy" class="w-14 h-14 rounded-lg object-cover flex-none bg-zinc-800">` : ''}
      </button>
      ${stored ? `
      <div class="card-actions">
        <button type="button" class="mini-btn" data-act="copy">📋 คัดลอกข้อความ</button>
        ${unpaid ? '<button type="button" class="mini-btn mini-btn-pay" data-act="paid">💰 รับเงินแล้ว</button>' : ''}
        <button type="button" class="mini-btn mini-btn-done" data-act="handover">✅ ส่งคืน</button>
      </div>` : ''}
    </article>`;
  }

  // =============================================================
  // Actions
  // =============================================================
  function doAction(act, b) {
    switch (act) {
      case 'open': return openDetail(b.id);
      case 'copy': return copyShare(b);
      case 'paid': return updateBooking(b.id, { payment_status: 'paid' }, `#${b.tag_number} ชำระเงินแล้ว`);
      case 'unpaid':
        if (!confirm(`เปลี่ยนแท็ก #${b.tag_number} เป็น "ยังไม่ชำระ"?`)) return;
        return updateBooking(b.id, { payment_status: 'unpaid' }, 'เปลี่ยนเป็นยังไม่ชำระแล้ว');
      case 'handover': return handover(b);
      case 'undo':
        if (!confirm(`ย้อนแท็ก #${b.tag_number} กลับเป็น "กำลังฝากอยู่"?`)) return;
        return updateBooking(b.id, { status: 'stored', returned_at: null }, 'ย้อนสถานะแล้ว');
      case 'cancel':
        if (!confirm(`ยกเลิกรายการแท็ก #${b.tag_number} (${b.customer_name})?\nรายการจะไม่ถูกนับในยอดเงิน`)) return;
        return updateBooking(b.id, { status: 'cancelled' }, 'ยกเลิกรายการแล้ว');
      case 'edit':
        closeSheet('#detail-sheet');
        return openForm(b);
      case 'open-ticket':
        return window.open(ticketUrl(b.id), '_blank', 'noopener');
      default: return null;
    }
  }

  function copyShare(b) {
    copyText(shareMessage(b)).then((ok) => toast(
      ok ? 'คัดลอกแล้ว — วางส่งใน X DM / LINE ได้เลย' : 'คัดลอกไม่สำเร็จ ลองกดค้างที่ลิงก์เพื่อคัดลอกเอง',
      ok ? 'success' : 'error'
    ));
  }

  function handover(b) {
    const msg = b.payment_status === 'unpaid'
      ? `💰 แท็ก #${b.tag_number} (${b.customer_name}) ยังค้างชำระ ${baht(b.price)} บาท\n\nเก็บเงินเรียบร้อยแล้ว และส่งคืนของให้ลูกค้า?`
      : `ยืนยันส่งคืนแท็ก #${b.tag_number} ให้ ${b.customer_name}?`;
    if (!confirm(msg)) return null;
    return updateBooking(b.id, {
      status: 'returned',
      returned_at: new Date().toISOString(),
      payment_status: 'paid',
    }, `ส่งคืน #${b.tag_number} เรียบร้อย ✅`);
  }

  // =============================================================
  // Detail sheet
  // =============================================================
  function openDetail(id, justCreated = false) {
    state.detailId = id;
    state.justCreatedId = justCreated ? id : null;
    renderDetail();
    openSheet('#detail-sheet');
  }

  function infoRow(label, value, raw = false) {
    if (value === null || value === undefined || value === '') return '';
    return `<dt>${esc(label)}</dt><dd>${raw ? value : esc(value)}</dd>`;
  }

  function renderDetail() {
    const b = findB(state.detailId);
    if (!b) { closeSheet('#detail-sheet'); return; }
    const stored = b.status === 'stored';
    const unpaid = b.payment_status === 'unpaid';
    const url = ticketUrl(b.id);
    const size = sizeLabel(b);

    $('#detail-title').textContent = `แท็ก #${b.tag_number}`;
    $('#detail-body').innerHTML = `
      ${state.justCreatedId === b.id ? `
        <div class="rounded-xl bg-emerald-500/15 border border-emerald-500/40 p-3 text-emerald-200 text-sm">
          ✅ บันทึกแล้ว! กด <b>คัดลอกข้อความ</b> แล้วส่งให้ลูกค้าทาง X DM หรือ LINE
        </div>` : ''}

      <div class="flex items-center gap-3">
        <span class="tag-badge ${stored && unpaid ? 'tag-badge-alert' : stored ? '' : 'tag-badge-muted'} !text-3xl !px-4 !py-3">#${esc(b.tag_number)}</span>
        <div class="flex flex-col gap-1.5 items-start">
          <span class="pill ${stored ? 'pill-green' : b.status === 'cancelled' ? 'pill-red' : 'pill-gray'}">${esc(statusText(b))}</span>
          <span class="pill ${unpaid ? 'pill-red' : 'pill-green'}">${unpaid ? '⏳ ยังไม่ชำระ' : '✅ ชำระแล้ว'} · ${baht(b.price)} บาท</span>
        </div>
      </div>

      ${b.image_url
        ? `<img data-zoom src="${esc(b.image_url)}" alt="รูปถุงที่ซีลแล้ว" class="w-full rounded-2xl max-h-96 object-contain bg-black">`
        : '<div class="rounded-2xl border border-dashed border-zinc-700 p-6 text-center text-zinc-500">ไม่มีรูปถุง — กด “แก้ไข” เพื่อเพิ่มรูป</div>'}

      <button type="button" data-act="copy" class="btn btn-primary w-full text-lg">📋 คัดลอกข้อความส่งลูกค้า</button>
      <div class="grid grid-cols-2 gap-2">
        <a href="https://x.com/${encodeURIComponent(b.x_account)}" target="_blank" rel="noopener" class="btn btn-secondary text-sm">𝕏 เปิด @${esc(b.x_account)}</a>
        <button type="button" data-act="open-ticket" class="btn btn-secondary text-sm">🎫 ดูหน้าตั๋วลูกค้า</button>
      </div>

      ${stored ? `
      <div class="grid grid-cols-2 gap-2">
        ${unpaid
          ? '<button type="button" data-act="paid" class="btn btn-paid">💰 รับเงินแล้ว</button>'
          : '<button type="button" data-act="unpaid" class="btn btn-secondary text-sm">↩︎ เปลี่ยนเป็นยังไม่ชำระ</button>'}
        <button type="button" data-act="handover" class="btn btn-success">✅ ส่งคืนของ</button>
      </div>` : `
      <button type="button" data-act="undo" class="btn btn-secondary w-full text-sm">↩︎ ย้อนกลับเป็น “กำลังฝากอยู่”</button>`}

      <div class="panel">
        <dl class="info-list">
          ${infoRow('ชื่อเล่น', b.customer_name)}
          ${infoRow('บัญชี X', '@' + b.x_account)}
          ${b.phone ? infoRow('เบอร์โทร', `<a href="tel:${esc(b.phone.replace(/[^\d+]/g, ''))}">${esc(b.phone)}</a>`, true) : ''}
          ${infoRow('ติดต่ออื่น', b.other_contact)}
          ${infoRow('ประเภท', size)}
          ${infoRow('รายละเอียด', b.item_description)}
          ${infoRow('เวลารับคืน', b.pickup_time_slot)}
          ${infoRow('อีเวนต์', b.event_name)}
          ${infoRow('ฝากเมื่อ', fmtDateTime(b.created_at))}
          ${infoRow('รับคืนเมื่อ', b.returned_at ? fmtDateTime(b.returned_at) : '')}
        </dl>
      </div>

      <p class="text-xs text-zinc-500 break-all select-all">${esc(url)}</p>

      <div class="grid grid-cols-2 gap-2 pt-2">
        <button type="button" data-act="edit" class="btn btn-secondary">✏️ แก้ไข</button>
        ${stored ? '<button type="button" data-act="cancel" class="btn btn-danger">ยกเลิกรายการ</button>' : ''}
      </div>
    `;
  }

  // =============================================================
  // Booking form
  // =============================================================
  function normTag(v) {
    let s = String(v || '').trim().replace(/^#/, '');
    if (/^\d{1,2}$/.test(s)) s = s.padStart(3, '0');
    return s.toUpperCase();
  }

  // ปุ่มประเภทของในฟอร์ม: ดึงจาก price_options (เฉพาะที่เปิดใช้)
  // extra = ประเภทของรายการที่กำลังแก้ ถ้าไม่มีในรายการปัจจุบัน (เช่น S/M/L แบบเก่า)
  function renderOptionButtons(extra) {
    const opts = state.options
      .filter((o) => o.active)
      .map((o) => ({ label: o.label, desc: o.description || '', price: Number(o.price) }));
    if (extra && extra.label && !opts.some((o) => o.label === extra.label)) opts.push(extra);
    state.formOptions = opts;
    $('#size-group').innerHTML = opts.length
      ? opts.map((o, i) => `
      <button type="button" data-opt="${i}" class="size-btn">
        <span class="text-base font-bold leading-tight text-center">${esc(o.label)}</span>
        ${o.desc ? `<span class="text-[11px] text-zinc-400 leading-tight text-center">${esc(o.desc)}</span>` : ''}
        <span class="font-semibold text-amber-300 mt-0.5">${baht(o.price)}฿</span>
      </button>`).join('')
      : '<p class="col-span-2 text-sm text-zinc-400">ยังไม่มีประเภทของ — เพิ่มได้ที่ ⚙️ ตั้งค่า</p>';
  }

  function setSize(label, price) {
    state.size = label;
    $$('#size-group [data-opt]').forEach((el) => {
      const o = state.formOptions[Number(el.dataset.opt)];
      el.classList.toggle('size-on', !!o && o.label === label);
    });
    const input = $('#f-price');
    if (!label) {
      input.value = '';
      input.disabled = true;
      $('#price-hint').textContent = 'เลือกประเภทของก่อน';
      return;
    }
    const opt = state.formOptions.find((o) => o.label === label);
    input.value = price !== undefined && price !== null ? price : (opt ? opt.price : '');
    input.disabled = false;
    $('#price-hint').textContent = 'ราคาตั้งต้นตามประเภท แก้เฉพาะรายการนี้ได้';
  }

  function setPayment(p) {
    state.payment = p;
    $$('[data-pay]').forEach((el) => {
      el.classList.toggle('pay-on-paid', p === 'paid' && el.dataset.pay === 'paid');
      el.classList.toggle('pay-on-unpaid', p === 'unpaid' && el.dataset.pay === 'unpaid');
    });
  }

  function setSlotMode(mode, value) {
    state.slotMode = mode;
    $$('#slot-group [data-slot]').forEach((el) => el.classList.toggle('chip-on', el.dataset.slot === mode));
    $('#slot-custom-wrap').classList.toggle('hidden', mode !== '__custom');
    if (mode === '__custom') {
      const m = String(value || '').match(/(\d{1,2}):(\d{2})/);
      $('#f-slot-time').value = m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
    }
  }

  function getSlot() {
    if (state.slotMode === '__custom') {
      const t = $('#f-slot-time').value;
      return t ? `ประมาณ ${t} น.` : '';
    }
    return state.slotMode || '';
  }

  function setPhotoPreview(src) {
    const wrap = $('#photo-preview-wrap');
    const img = $('#photo-preview');
    if (img.dataset.blobUrl) { URL.revokeObjectURL(img.dataset.blobUrl); delete img.dataset.blobUrl; }
    if (src) {
      img.src = src;
      if (src.startsWith('blob:')) img.dataset.blobUrl = src;
      wrap.classList.remove('hidden');
    } else {
      img.removeAttribute('src');
      wrap.classList.add('hidden');
    }
  }

  function openForm(b = null) {
    state.editing = b;
    state.draftId = b ? null : uuid();
    state.newPhoto = null;
    state.removePhoto = false;
    $('#booking-form').reset();
    $('#form-title').textContent = b ? `แก้ไขแท็ก #${b.tag_number}` : 'รับฝากใหม่';
    $('#form-submit').textContent = b ? 'บันทึกการแก้ไข' : 'บันทึก & สร้างลิงก์ตั๋ว';
    $('#form-event').textContent = '🎤 ' + (b ? b.event_name : (state.settings && state.settings.event_name) || '');
    $('#f-tag').value = b ? b.tag_number : '';
    $('#f-name').value = b ? b.customer_name : '';
    $('#f-x').value = b ? b.x_account : '';
    $('#f-phone').value = (b && b.phone) || '';
    $('#f-other').value = (b && b.other_contact) || '';
    $('#f-desc').value = (b && b.item_description) || '';
    $('#photo-info').textContent = '';
    hide('#tag-warning');
    renderOptionButtons(b ? {
      label: b.bag_size,
      desc: SIZE_INFO[b.bag_size] ? SIZE_INFO[b.bag_size].desc : '',
      price: Number(b.price),
    } : null);
    setSize(b ? b.bag_size : null, b ? b.price : undefined);
    setPayment(b ? b.payment_status : 'unpaid');
    const slot = (b && b.pickup_time_slot) || '';
    setSlotMode(!slot ? '' : SLOT_PRESETS.includes(slot) ? slot : '__custom', slot);
    setPhotoPreview(b && b.image_url ? b.image_url : null);
    openSheet('#form-sheet');
  }

  async function onPhotoPicked(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('#photo-info').textContent = 'กำลังบีบอัดรูป…';
    try {
      const blob = await compressImage(file);
      state.newPhoto = blob;
      state.removePhoto = false;
      setPhotoPreview(URL.createObjectURL(blob));
      $('#photo-info').textContent = `บีบอัดแล้ว ${(file.size / 1024 / 1024).toFixed(1)} MB → ${Math.round(blob.size / 1024)} KB ✓`;
    } catch (err) {
      $('#photo-info').textContent = '';
      toast(err.message, 'error');
    }
  }

  let dupSeq = 0;
  async function checkDuplicate() {
    const tag = normTag($('#f-tag').value);
    const warn = $('#tag-warning');
    if (!tag) { warn.classList.add('hidden'); return null; }
    const seq = ++dupSeq;
    const ev = state.editing ? state.editing.event_name : state.settings && state.settings.event_name;
    let q = sb.from('bookings')
      .select('id, customer_name, x_account')
      .eq('event_name', ev || '')
      .eq('tag_number', tag)
      .eq('status', 'stored');
    if (state.editing) q = q.neq('id', state.editing.id);
    const { data, error } = await q;
    if (seq !== dupSeq) return null;
    if (error || !data || !data.length) { warn.classList.add('hidden'); return null; }
    const html = `⛔ แท็ก <b>#${esc(tag)}</b> มีรายการที่กำลังฝากอยู่แล้วในงานนี้ (${esc(data[0].customer_name)} @${esc(data[0].x_account)})<br>` +
      `บันทึกซ้ำไม่ได้ — ถ้าจะเปลี่ยนข้อมูล ให้แก้ที่รายการเดิม ` +
      `<button type="button" data-open-dup="${esc(data[0].id)}" class="underline font-semibold text-red-200">เปิดรายการเดิม ›</button>`;
    // วาดใหม่เฉพาะเมื่อข้อความเปลี่ยน ไม่ให้ปุ่มหายระหว่างกด
    if (warn.dataset.html !== html) { warn.innerHTML = html; warn.dataset.html = html; }
    warn.classList.remove('hidden');
    return data[0];
  }

  function setSaving(on, label) {
    state.saving = on;
    const btn = $('#form-submit');
    btn.disabled = on;
    clearTimeout(state.slowTimer);
    if (on) {
      btn.textContent = label;
      state.slowTimer = setTimeout(() => {
        if (state.saving) btn.textContent = 'เน็ตช้า กำลังส่ง… อย่าปิดหน้านี้';
      }, 8000);
    } else {
      btn.textContent = state.editing ? 'บันทึกการแก้ไข' : 'บันทึก & สร้างลิงก์ตั๋ว';
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (state.saving) return;
    // ล็อกปุ่มทันทีที่กด (ก่อนเช็กแท็กผ่านเน็ต) กันกดซ้ำแล้วได้ 2 รายการ
    setSaving(true, 'กำลังตรวจสอบ…');
    try {
      await submitBooking();
    } finally {
      setSaving(false);
    }
  }

  async function submitBooking() {

    const tag = normTag($('#f-tag').value);
    $('#f-tag').value = tag;
    const name = $('#f-name').value.trim();
    const x = cleanX($('#f-x').value);
    $('#f-x').value = x;
    const price = Number($('#f-price').value);
    const fail = (msg, sel) => { toast(msg, 'error'); if (sel) $(sel).focus(); };

    if (!tag) return fail('กรุณากรอกเลขแท็ก', '#f-tag');
    if (!state.size) return fail('กรุณาเลือกประเภทของ');
    if ($('#f-price').value === '' || !Number.isFinite(price) || price < 0) return fail('ราคาไม่ถูกต้อง', '#f-price');
    if (!name) return fail('กรุณากรอกชื่อเล่นลูกค้า', '#f-name');
    if (!x) return fail('กรุณากรอกบัญชี X ของลูกค้า', '#f-x');
    if (!state.editing && !(state.settings && state.settings.event_name)) return fail('กรุณาตั้งชื่ออีเวนต์ก่อน (ปุ่ม ⚙️)');
    if (!/^[a-z0-9_]{1,15}$/.test(x) &&
        !confirm(`บัญชี X "@${x}" ดูไม่เหมือนชื่อบัญชีปกติ (a-z, 0-9, _ ไม่เกิน 15 ตัว)\n\nบันทึกต่อหรือไม่?`)) return;

    const dup = await checkDuplicate();
    if (dup) return fail(`แท็ก #${tag} มีรายการอยู่แล้ว — แก้ที่รายการเดิมแทน`, '#f-tag');

    const hasPhoto = !!state.newPhoto || (state.editing && state.editing.image_url && !state.removePhoto);
    if (!hasPhoto && !confirm('ยังไม่มีรูปถุงที่ซีลแล้ว — บันทึกโดยไม่มีรูป?')) return;

    setSaving(true, state.newPhoto ? 'กำลังอัปโหลดรูป…' : 'กำลังบันทึก…');
    try {
      let imageUrl = state.editing ? state.editing.image_url : null;
      if (state.removePhoto) imageUrl = null;
      if (state.newPhoto) imageUrl = await uploadImage(state.newPhoto, 'bags');
      setSaving(true, 'กำลังบันทึก…');

      const row = {
        tag_number: tag,
        customer_name: name,
        x_account: x,
        phone: $('#f-phone').value.trim() || null,
        other_contact: $('#f-other').value.trim() || null,
        bag_size: state.size,
        price,
        payment_status: state.payment,
        item_description: $('#f-desc').value.trim() || null,
        image_url: imageUrl,
        pickup_time_slot: getSlot() || null,
      };

      const wasEditing = !!state.editing;
      const res = wasEditing
        ? await sb.from('bookings').update(row).eq('id', state.editing.id).select().single()
        // id ของฟอร์มนี้สร้างไว้ตั้งแต่เปิดฟอร์ม: ส่งซ้ำกี่ครั้งก็ได้รายการเดียว
        : await sb.from('bookings')
          .upsert(Object.assign({ id: state.draftId, event_name: state.settings.event_name }, row))
          .select().single();
      if (res.error) throw res.error;

      upsertLocal(res.data);
      state.newPhoto = null;
      closeSheet('#form-sheet');
      if (wasEditing) {
        toast('บันทึกการแก้ไขแล้ว', 'success');
        renderList();
        openDetail(res.data.id);
      } else {
        state.tab = 'active';
        state.search = '';
        $('#search').value = '';
        renderList();
        openDetail(res.data.id, true);
      }
    } catch (err) {
      if (isDupTagError(err)) {
        await checkDuplicate();
        toast('แท็กนี้มีรายการที่กำลังฝากอยู่แล้ว — แก้ที่รายการเดิมแทน', 'error');
      } else {
        toast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  // =============================================================
  // Settings
  // =============================================================
  function setLocPreview(src) {
    const wrap = $('#loc-preview-wrap');
    const img = $('#loc-preview');
    if (img.dataset.blobUrl) { URL.revokeObjectURL(img.dataset.blobUrl); delete img.dataset.blobUrl; }
    if (src) {
      img.src = src;
      if (src.startsWith('blob:')) img.dataset.blobUrl = src;
      wrap.classList.remove('hidden');
    } else {
      img.removeAttribute('src');
      wrap.classList.add('hidden');
    }
  }

  function renderRecentLocations() {
    const list = store.get('recentLocations', []);
    $('#recent-locations').innerHTML = list.length
      ? '<span class="text-xs text-zinc-500 w-full">จุดที่เคยใช้:</span>' +
        list.map((l) => `<button type="button" class="chip text-left" data-recent="${esc(l)}">${esc(l)}</button>`).join('')
      : '';
  }

  function pushRecentLocation(loc) {
    if (!loc) return;
    const list = store.get('recentLocations', []).filter((l) => l !== loc);
    list.unshift(loc);
    store.set('recentLocations', list.slice(0, 6));
  }

  function setStatus(st) {
    state.status = ['open', 'break', 'closed'].includes(st) ? st : 'open';
    $$('#status-group [data-status]').forEach((el) => {
      ['open', 'break', 'closed'].forEach((k) => el.classList.toggle('on-' + k, el.dataset.status === state.status && k === state.status));
    });
  }

  // ---------- ตัวแก้ไขประเภทของ & ราคา ----------
  function renderOptEditor() {
    const n = state.optEdits.length;
    $('#opt-list').innerHTML = n ? state.optEdits.map((o, i) => `
      <div class="opt-row" data-i="${i}">
        <div class="flex items-center gap-2">
          <input class="input !py-2 flex-1 font-semibold" data-f="label" value="${esc(o.label)}" placeholder="ชื่อประเภท เช่น ของมีค่าชิ้นเล็ก" aria-label="ชื่อประเภท">
          <input class="input !py-2 !w-24 text-right font-bold" data-f="price" type="number" inputmode="numeric" min="0" step="1" value="${esc(o.price)}" aria-label="ราคา (บาท)">
        </div>
        <input class="input !py-2 text-sm" data-f="description" value="${esc(o.description || '')}" placeholder="คำอธิบาย เช่น กล้องดิจิทัล, iPad" aria-label="คำอธิบาย">
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-2 text-sm text-zinc-300 flex-1"><input type="checkbox" data-f="active" class="w-5 h-5 accent-emerald-500" ${o.active ? 'checked' : ''}> แสดงให้ลูกค้า/ใช้ในฟอร์ม</label>
          <button type="button" class="opt-mini" data-opt-act="up" aria-label="เลื่อนขึ้น" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="opt-mini" data-opt-act="down" aria-label="เลื่อนลง" ${i === n - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="opt-mini opt-del" data-opt-act="del">ลบ</button>
        </div>
      </div>`).join('')
      : '<p class="text-sm text-zinc-500">ยังไม่มีประเภทของ — กด “＋ เพิ่มประเภทของ”</p>';
  }

  function onOptInput(e) {
    const row = e.target.closest('[data-i]');
    const f = e.target.dataset.f;
    if (!row || !f) return;
    const o = state.optEdits[Number(row.dataset.i)];
    if (!o) return;
    o[f] = f === 'active' ? e.target.checked : e.target.value;
  }

  function onOptClick(e) {
    const btn = e.target.closest('[data-opt-act]');
    if (!btn) return;
    const i = Number(btn.closest('[data-i]').dataset.i);
    const list = state.optEdits;
    const act = btn.dataset.optAct;
    if (act === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    if (act === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
    if (act === 'del') {
      const o = list[i];
      if (!confirm(`ลบประเภท "${o.label || 'ไม่มีชื่อ'}"?\n(รายการฝากที่บันทึกไปแล้วไม่เปลี่ยน)`)) return;
      if (!o._new) state.optDeleted.push(o.id);
      list.splice(i, 1);
    }
    renderOptEditor();
  }

  function addOption() {
    state.optEdits.push({ id: uuid(), _new: true, label: '', description: '', price: '', active: true });
    renderOptEditor();
    const inputs = $$('#opt-list [data-f="label"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }

  function spotMessage() {
    const s = state.settings || {};
    return [
      `📍 รับฝากของ${s.event_name ? ' — ' + s.event_name : ''}`,
      s.current_location ? `ตอนนี้อยู่: ${s.current_location}` : null,
      s.announcement ? s.announcement : null,
      '',
      'ดูจุดล่าสุด ราคา และช่องทางติดต่อ:',
      spotUrl(),
    ].filter((v) => v !== null).join('\n');
  }

  function openSettings(focusLocation) {
    const s = state.settings || {};
    $('#s-event').value = s.event_name || '';
    $('#s-location').value = s.current_location || '';
    $('#s-phone').value = s.contact_phone || '';
    $('#s-x').value = s.contact_x_url || '';
    $('#s-line').value = s.contact_line_url || '';
    $('#s-map').value = s.map_url || '';
    $('#s-announce').value = s.announcement || '';
    setStatus(s.shop_status);
    state.optEdits = state.options.map((o) => Object.assign({}, o));
    state.optDeleted = [];
    renderOptEditor();
    state.locPhoto = undefined;
    setLocPreview(s.location_image_url || null);
    renderRecentLocations();
    openSheet('#settings-sheet');
    if (focusLocation) setTimeout(() => $('#s-location').focus(), 50);
  }

  function normUrl(v, kind) {
    let s = String(v || '').trim();
    if (!s) return '';
    if (kind === 'x' && /^@?[A-Za-z0-9_]{1,15}$/.test(s)) return 'https://x.com/' + s.replace('@', '');
    if (kind === 'line' && /^@[\w.-]+$/.test(s)) return 'https://line.me/R/ti/p/' + s.replace('@', '%40');
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    return s;
  }

  async function onLocPhotoPicked(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const blob = await compressImage(file);
      state.locPhoto = blob;
      setLocPreview(URL.createObjectURL(blob));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function onSaveSettings(e) {
    e.preventDefault();
    const s = state.settings || {};
    const patch = {
      event_name: $('#s-event').value.trim(),
      current_location: $('#s-location').value.trim(),
      contact_phone: $('#s-phone').value.trim(),
      contact_x_url: normUrl($('#s-x').value, 'x'),
      contact_line_url: normUrl($('#s-line').value, 'line'),
      map_url: normUrl($('#s-map').value, 'map'),
      announcement: $('#s-announce').value.trim(),
      shop_status: state.status,
    };
    if (!patch.event_name) { toast('กรุณาใส่ชื่ออีเวนต์', 'error'); $('#s-event').focus(); return; }

    const optRows = state.optEdits.map((o, i) => ({
      id: o.id,
      label: String(o.label || '').trim(),
      description: String(o.description || '').trim(),
      price: o.price === '' || o.price === null ? NaN : Number(o.price),
      active: !!o.active,
      sort: i,
    }));
    const badOpt = optRows.findIndex((o) => !o.label || !Number.isFinite(o.price) || o.price < 0);
    if (badOpt >= 0) {
      toast(`ประเภทของรายการที่ ${badOpt + 1}: ใส่ชื่อและราคาให้ครบ`, 'error');
      const row = $(`#opt-list [data-i="${badOpt}"] [data-f="${optRows[badOpt].label ? 'price' : 'label'}"]`);
      if (row) row.focus();
      return;
    }
    const eventChanged = patch.event_name !== s.event_name;
    if (eventChanged && s.event_name &&
        !confirm(`เปลี่ยนอีเวนต์เป็น "${patch.event_name}"?\n\nรายการฝากใหม่จะอยู่ในอีเวนต์นี้ ส่วนรายการของ "${s.event_name}" จะถูกซ่อนจากหน้าหลัก (ดูได้ด้วย "แสดงทุกอีเวนต์")`)) return;

    const btn = $('#settings-submit');
    btn.disabled = true;
    btn.textContent = state.locPhoto instanceof Blob ? 'กำลังอัปโหลดรูป…' : 'กำลังบันทึก…';
    try {
      if (state.locPhoto instanceof Blob) patch.location_image_url = await uploadImage(state.locPhoto, 'locations');
      else if (state.locPhoto === null) patch.location_image_url = null;

      const { data, error } = await sb.from('shop_settings').update(patch).eq('id', 1).select().single();
      if (error) throw error;
      state.settings = data;

      if (optRows.length) {
        const r = await sb.from('price_options').upsert(optRows);
        if (r.error) throw r.error;
      }
      if (state.optDeleted.length) {
        const r = await sb.from('price_options').delete().in('id', state.optDeleted);
        if (r.error) throw r.error;
        state.optDeleted = [];
      }
      await loadOptions();
      pushRecentLocation(patch.current_location);
      renderLocation();
      closeSheet('#settings-sheet');
      toast('บันทึกแล้ว — หน้าตั๋วลูกค้าอัปเดตทันที', 'success');
      if (eventChanged) loadBookings();
    } catch (err) {
      toast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึก';
    }
  }

  async function touchLocation() {
    // ส่ง updated_at ไป trigger ในฐานข้อมูลจะแทนเป็นเวลาเซิร์ฟเวอร์
    const { data, error } = await sb.from('shop_settings')
      .update({ updated_at: new Date().toISOString() }).eq('id', 1).select().single();
    if (error) { toast('อัปเดตไม่สำเร็จ: ' + error.message, 'error'); return; }
    state.settings = data;
    renderLocation();
    toast('รีเฟรชเวลาแล้ว — ลูกค้าเห็นว่ายังอยู่จุดเดิม', 'success');
  }

  // =============================================================
  // Sheets
  // =============================================================
  function openSheet(sel) {
    const el = $(sel);
    el.classList.remove('hidden');
    el.classList.remove('open');
    void el.offsetWidth;
    el.classList.add('open');
    el.scrollTop = 0;
    document.body.classList.add('overflow-hidden');
  }

  function closeSheet(sel) {
    const el = $(sel);
    el.classList.add('hidden');
    el.classList.remove('open');
    if (sel === '#detail-sheet') { state.detailId = null; state.justCreatedId = null; }
    if (!document.querySelector('.sheet:not(.hidden)')) document.body.classList.remove('overflow-hidden');
  }

  // =============================================================
  // Wire up
  // =============================================================
  function bindUI() {

    $('#login-form').addEventListener('submit', onLogin);
    $('#btn-logout').addEventListener('click', logout);
    $('#btn-refresh').addEventListener('click', () => refreshAll().then(() => toast('อัปเดตข้อมูลแล้ว')));
    $('#btn-settings').addEventListener('click', () => openSettings(false));
    $('#location-card').addEventListener('click', () => openSettings(true));
    $('#btn-new').addEventListener('click', () => openForm(null));

    let searchTimer;
    $('#search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.search = e.target.value; renderList(); }, 120);
    });
    $$('.tab').forEach((t) => t.addEventListener('click', () => { state.tab = t.dataset.tab; renderList(); }));
    $('#all-events').addEventListener('change', (e) => {
      state.allEvents = e.target.checked;
      store.set('allEvents', state.allEvents);
      loadBookings();
    });

    $('#list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const card = btn.closest('[data-id]');
      const b = card && findB(card.dataset.id);
      if (b) doAction(btn.dataset.act, b);
    });
    $('#detail-body').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const b = findB(state.detailId);
      if (b) doAction(btn.dataset.act, b);
    });

    const savingBlocksClose = (id) => {
      if (id === 'form-sheet' && state.saving) { toast('กำลังบันทึก รอสักครู่…'); return true; }
      return false;
    };
    $$('[data-close]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const id = btn.closest('.sheet').id;
        if (!savingBlocksClose(id)) closeSheet('#' + id);
      }));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const lb = document.querySelector('.lightbox');
      if (lb) { lb.remove(); return; }
      const open = $$('.sheet:not(.hidden)').pop();
      if (open && !savingBlocksClose(open.id)) closeSheet('#' + open.id);
    });

    // form
    $('#booking-form').addEventListener('submit', onSubmit);
    $('#size-group').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-opt]');
      const o = btn && state.formOptions[Number(btn.dataset.opt)];
      if (o) setSize(o.label, o.price);
    });
    $$('[data-pay]').forEach((el) => el.addEventListener('click', () => setPayment(el.dataset.pay)));
    $('#slot-group').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-slot]');
      if (!btn) return;
      const mode = btn.dataset.slot;
      setSlotMode(state.slotMode === mode ? '' : mode, '');
    });
    let tagTimer;
    $('#f-tag').addEventListener('input', () => {
      clearTimeout(tagTimer);
      tagTimer = setTimeout(checkDuplicate, 450);
    });
    $('#tag-warning').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-open-dup]');
      if (!btn || state.saving) return;
      const id = btn.dataset.openDup;
      if (!findB(id)) await loadBookings();
      if (!findB(id)) { toast('ไม่พบรายการเดิม ลองรีเฟรช', 'error'); return; }
      closeSheet('#form-sheet');
      openDetail(id);
    });
    $('#f-tag').addEventListener('blur', () => {
      $('#f-tag').value = normTag($('#f-tag').value);
      checkDuplicate();
    });
    $('#f-x').addEventListener('blur', () => { $('#f-x').value = cleanX($('#f-x').value); });
    $('#f-photo-camera').addEventListener('change', onPhotoPicked);
    $('#f-photo-lib').addEventListener('change', onPhotoPicked);
    $('#photo-remove').addEventListener('click', () => {
      state.newPhoto = null;
      state.removePhoto = true;
      setPhotoPreview(null);
      $('#photo-info').textContent = '';
    });

    // settings
    $('#settings-form').addEventListener('submit', onSaveSettings);
    $('#btn-touch').addEventListener('click', touchLocation);
    $('#s-photo-camera').addEventListener('change', onLocPhotoPicked);
    $('#s-photo-lib').addEventListener('change', onLocPhotoPicked);
    $('#loc-remove').addEventListener('click', () => { state.locPhoto = null; setLocPreview(null); });
    $('#status-group').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-status]');
      if (btn) setStatus(btn.dataset.status);
    });
    $('#opt-list').addEventListener('input', onOptInput);
    $('#opt-list').addEventListener('change', onOptInput);
    $('#opt-list').addEventListener('click', onOptClick);
    $('#btn-add-opt').addEventListener('click', addOption);
    $('#btn-share-spot').addEventListener('click', () => {
      copyText(spotMessage()).then((ok) => toast(
        ok ? 'คัดลอกแล้ว — โพสต์ลง X / LINE ได้เลย' : 'คัดลอกไม่สำเร็จ',
        ok ? 'success' : 'error'
      ));
    });
    $('#recent-locations').addEventListener('click', (e) => {
      const c = e.target.closest('[data-recent]');
      if (c) $('#s-location').value = c.dataset.recent;
    });
  }

  boot();
})();
