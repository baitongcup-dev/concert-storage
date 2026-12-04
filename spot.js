/* Public "where are we" page: spot.html — no login, no customer data */
(function () {
  'use strict';

  const {
    sb, esc, baht, toast, statusPill, locUpdatedText,
    locationCardHTML, announcementHTML, renderContactBar, flashEl,
  } = window.App;
  const $ = (s) => document.querySelector(s);

  const state = { shop: null, options: [], channel: null };

  async function loadShop() {
    const { data, error } = await sb.from('shop_settings').select('*').eq('id', 1).maybeSingle();
    if (!error && data) state.shop = data;
    return !error;
  }

  async function loadOptions() {
    const { data, error } = await sb.from('price_options')
      .select('label, description, price, sort')
      .eq('active', true)
      .order('sort', { ascending: true });
    if (!error) state.options = data || [];
  }

  function render() {
    const s = state.shop || {};
    document.title = s.event_name ? `จุดรับฝากของ · ${s.event_name}` : 'จุดรับฝากของ';
    $('#spot-event').textContent = s.event_name || '';
    $('#spot-status').innerHTML = statusPill(s.shop_status);
    $('#spot-loc').innerHTML = locationCardHTML(s, s.shop_status === 'closed' ? 'จุดรับของคืนตอนนี้' : 'ตอนนี้เราอยู่ที่');
    $('#spot-announce').innerHTML = announcementHTML(s);
    renderPrices();
    renderContactBar(s);
  }

  function renderPrices() {
    $('#spot-prices').innerHTML = state.options.length
      ? state.options.map((o) => `
        <div class="price-row">
          <div class="flex-1 min-w-0">
            <p class="font-semibold">${esc(o.label)}</p>
            ${o.description ? `<p class="text-xs text-zinc-400 mt-0.5">${esc(o.description)}</p>` : ''}
          </div>
          <p class="flex-none font-bold text-amber-300 text-lg">${baht(o.price)}฿</p>
        </div>`).join('')
      : '<p class="p-4 text-sm text-zinc-400">สอบถามราคาได้ที่ร้าน</p>';
  }

  function subscribe() {
    if (state.channel) return;
    state.channel = sb.channel('spot-live')
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'shop_settings', filter: 'id=eq.1' },
        (p) => {
          const prev = state.shop && state.shop.current_location;
          const prevImg = state.shop && state.shop.location_image_url;
          state.shop = Object.assign({}, state.shop, p.new);
          render();
          if (p.new.current_location !== prev || p.new.location_image_url !== prevImg) {
            flashEl($('#loc-card'));
            toast('📍 ร้านย้ายจุดแล้ว', 'success');
          }
        })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_options' }, async () => {
        await loadOptions();
        renderPrices();
      })
      .subscribe();
  }

  async function refresh() {
    await Promise.all([loadShop(), loadOptions()]);
    render();
  }

  async function boot() {
    if (!sb) { $('#loading-msg').textContent = 'ระบบยังไม่ได้ตั้งค่า'; return; }
    const [ok] = await Promise.all([loadShop(), loadOptions()]);
    if (!ok && !state.shop) {
      $('#loading-msg').textContent = 'โหลดข้อมูลไม่สำเร็จ ลองรีเฟรชอีกครั้ง';
      return;
    }
    render();
    $('#view-loading').classList.add('hidden');
    $('#spot').classList.remove('hidden');
    subscribe();
    setInterval(() => {
      const lu = document.querySelector('[data-loc-updated]');
      if (lu) lu.textContent = locUpdatedText(state.shop);
    }, 30000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh();
    });
  }

  boot();
})();
