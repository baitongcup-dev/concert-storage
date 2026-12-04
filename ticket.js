/* Customer public ticket view: ticket.html?id=<uuid> */
(function () {
  'use strict';

  const {
    sb, esc, cleanX, baht, timeAgo, fmtDateTime, toast, sizeLabel, statusPill,
    locUpdatedText, locationCardHTML, announcementHTML, renderContactBar, flashEl,
  } = window.App;
  const $ = (s) => document.querySelector(s);

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const id = (new URLSearchParams(location.search).get('id') || '').trim();
  const KEY = 'ticket_x_' + id;

  const state = { shop: null, booking: null, x: '', lastChecked: null, channel: null, poll: null, tick: null };

  const store = {
    get(k) { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
  };

  function view(name) {
    ['loading', 'error', 'gate', 'ticket'].forEach((v) =>
      $('#view-' + v).classList.toggle('hidden', v !== name));
    $('#loc-banner').classList.toggle('hidden', !(state.shop && (name === 'gate' || name === 'ticket' || name === 'error')));
  }

  function showError(title, msg) {
    $('#error-title').textContent = title;
    $('#error-msg').textContent = msg;
    view('error');
  }

  function gateError(msg) {
    const el = $('#gate-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  // ---------------------------------------------------------------
  async function boot() {
    if (!sb) return showError('ระบบยังไม่ได้ตั้งค่า', 'กรุณาติดต่อร้านโดยตรง');
    const shopLoaded = loadShopPublic();
    startShopLive();
    if (!UUID_RE.test(id)) {
      await shopLoaded;
      return showError('ลิงก์ไม่ถูกต้อง', 'กรุณาเปิดลิงก์จากข้อความที่ร้านส่งให้อีกครั้ง หรือติดต่อร้านด้วยปุ่มด้านล่าง');
    }
    const saved = store.get(KEY);
    if (saved && await unlock(saved, true)) return;
    await shopLoaded;
    view('gate');
  }

  async function loadShopPublic() {
    const { data } = await sb.from('shop_settings').select('*').eq('id', 1).maybeSingle();
    if (!data) return;
    state.shop = data;
    renderShop();
  }

  async function unlock(raw, silent) {
    const x = cleanX(raw);
    if (!x) { if (!silent) gateError('กรุณากรอกชื่อบัญชี X'); return false; }
    const { data, error } = await sb.rpc('get_customer_ticket', { p_booking_id: id, p_x_account: x });
    if (error) {
      if (!silent) gateError('เชื่อมต่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
      return false;
    }
    if (!data || !data.success) {
      if (!silent) gateError((data && data.message) || 'ไม่พบข้อมูล หรือ Account X ไม่ถูกต้อง');
      store.del(KEY);
      return false;
    }
    state.x = x;
    store.set(KEY, x);
    apply(data);
    view('ticket');
    startPoll();
    return true;
  }

  function apply(data) {
    state.booking = data.booking;
    if (data.shop) state.shop = data.shop;
    state.lastChecked = Date.now();
    renderShop();
    renderTicket();
  }

  async function refresh(manual) {
    if (!state.x) return;
    const { data, error } = await sb.rpc('get_customer_ticket', { p_booking_id: id, p_x_account: state.x });
    if (!error && data && data.success) {
      const prevLoc = state.shop && state.shop.current_location;
      apply(data);
      if (!manual && prevLoc && data.shop && data.shop.current_location !== prevLoc) flashEl($('#loc-card'));
      if (manual) toast('อัปเดตล่าสุดแล้ว', 'success');
    } else if (manual) {
      toast('รีเฟรชไม่สำเร็จ ลองใหม่อีกครั้ง', 'error');
    }
  }

  // ---------------------------------------------------------------
  function renderShop() {
    const s = state.shop || {};
    if (s.event_name) document.title = `ตั๋วรับฝากของ · ${s.event_name}`;
    $('#loc-banner').innerHTML = `
      <div class="max-w-md mx-auto px-4 pt-4 space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-xs text-zinc-400">ตั๋วรับฝากของ</p>
            <p class="font-bold text-xl leading-tight">${esc(s.event_name || '')}</p>
          </div>
          ${statusPill(s.shop_status)}
        </div>
        ${locationCardHTML(s, 'จุดนัดรับ / คืนของตอนนี้')}
        ${announcementHTML(s)}
      </div>`;
    renderContactBar(s);
    const visible = !$('#view-gate').classList.contains('hidden') ||
      !$('#view-ticket').classList.contains('hidden') ||
      !$('#view-error').classList.contains('hidden');
    $('#loc-banner').classList.toggle('hidden', !visible);
  }

  function infoRow(label, value) {
    if (!value) return '';
    return `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`;
  }

  function renderTicket() {
    const b = state.booking;
    if (!b) return;
    const unpaid = b.payment_status === 'unpaid';

    const status = b.status === 'stored'
      ? ['🟢 กำลังเก็บรักษา (ซีลถุงเรียบร้อย)', 'badge-green']
      : b.status === 'returned'
        ? [`⚪ รับคืนแล้ว${b.returned_at ? ' · ' + fmtDateTime(b.returned_at) : ''}`, 'badge-gray']
        : ['⛔ รายการนี้ถูกยกเลิก — กรุณาติดต่อร้าน', 'badge-red'];

    const pay = unpaid
      ? [`⏳ รอชำระเงินตอนรับคืน (${baht(b.price)} บาท)`, 'badge-amber']
      : [`✅ ชำระเงินแล้ว (${baht(b.price)} บาท)`, 'badge-green'];

    $('#ticket-main').innerHTML = `
      <section class="ticket">
        <p class="text-center text-xs tracking-[0.25em] text-zinc-500">หมายเลขแท็ก</p>
        <p class="text-center text-7xl font-extrabold tracking-wider tabular-nums mt-1 text-amber-300">#${esc(b.tag_number)}</p>
        <p class="text-center text-xs text-zinc-500 mt-2">ตรวจสอบให้ตรงกับแท็กกระดาษที่คุณถืออยู่</p>
        <div class="ticket-divider"></div>
        <div class="space-y-2">
          <div class="badge ${status[1]}">${esc(status[0])}</div>
          <div class="badge ${pay[1]}">${esc(pay[0])}</div>
        </div>
      </section>

      ${b.image_url ? `
      <section class="panel">
        <h2 class="panel-title">📸 รูปถุงของคุณ (ซีลตอนรับฝาก)</h2>
        <img data-zoom src="${esc(b.image_url)}" alt="รูปถุงที่ซีลแล้ว" class="w-full rounded-xl bg-black max-h-[28rem] object-contain">
        <p class="text-xs text-zinc-500 mt-2">แตะรูปเพื่อดูภาพใหญ่</p>
      </section>` : ''}

      <section class="panel">
        <h2 class="panel-title">🧾 รายละเอียดการฝาก</h2>
        <dl class="info-list">
          ${infoRow('ชื่อเล่น', b.customer_name)}
          ${infoRow('ประเภท', sizeLabel(b))}
          ${infoRow('รายการของ', b.item_description)}
          ${infoRow('เวลารับคืน', b.pickup_time_slot)}
          ${infoRow('ฝากเมื่อ', fmtDateTime(b.created_at))}
        </dl>
      </section>

      ${b.status === 'stored' ? `
      <section class="panel text-sm text-zinc-300">
        <h2 class="panel-title">📌 ขั้นตอนรับของคืน</h2>
        <ol class="list-decimal pl-5 space-y-1">
          <li>ไปที่ <b>จุดนัดรับ</b> ด้านบน (อัปเดตอัตโนมัติ)</li>
          <li>แสดง <b>แท็กกระดาษ #${esc(b.tag_number)}</b> ให้แอดมิน</li>
          ${unpaid ? `<li>ชำระเงิน <b>${baht(b.price)} บาท</b></li>` : ''}
          <li>ตรวจว่าเทปซีลบนถุงไม่ถูกเปิด แล้วรับของได้เลย</li>
        </ol>
      </section>` : ''}

      <div class="flex items-center justify-between text-xs text-zinc-500 px-1">
        <span id="last-checked"></span>
        <button type="button" data-act="refresh" class="underline">↻ รีเฟรช</button>
      </div>
      <button type="button" data-act="switch" class="text-xs text-zinc-600 underline w-full text-center pb-2">ไม่ใช่บัญชีของคุณ? ออกจากตั๋วนี้</button>
    `;
    renderTick();
  }

  function renderTick() {
    const el = $('#last-checked');
    if (el && state.lastChecked) el.textContent = `ตรวจสอบสถานะล่าสุด ${timeAgo(state.lastChecked)}`;
    const lu = document.querySelector('[data-loc-updated]');
    if (lu) lu.textContent = locUpdatedText(state.shop);
  }

  // ---------------------------------------------------------------
  function startShopLive() {
    if (!state.channel) {
      state.channel = sb.channel('shop-live')
        .on('postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'shop_settings', filter: 'id=eq.1' },
          (p) => {
            const prev = state.shop && state.shop.current_location;
            const prevImg = state.shop && state.shop.location_image_url;
            state.shop = Object.assign({}, state.shop, p.new);
            renderShop();
            if (p.new.current_location !== prev || p.new.location_image_url !== prevImg) {
              flashEl($('#loc-card'));
              toast('📍 แอดมินย้ายจุดนัดแล้ว', 'success');
            }
          })
        .subscribe();
    }
    if (!state.tick) state.tick = setInterval(renderTick, 30000);
  }

  function startPoll() {
    if (!state.poll) state.poll = setInterval(() => { if (document.visibilityState === 'visible') refresh(false); }, 60000);
  }

  // ---------------------------------------------------------------
  $('#gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#gate-error').classList.add('hidden');
    const btn = $('#gate-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบ…';
    await unlock($('#gate-x').value, false);
    btn.disabled = false;
    btn.textContent = 'เปิดดูตั๋ว';
  });

  $('#ticket-main').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'refresh') refresh(true);
    if (btn.dataset.act === 'switch') {
      store.del(KEY);
      state.x = '';
      state.booking = null;
      $('#gate-x').value = '';
      view('gate');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.x) refresh(false); else loadShopPublic();
  });

  boot();
})();
