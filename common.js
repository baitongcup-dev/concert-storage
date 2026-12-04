/* Shared helpers for admin (index.html) and customer ticket (ticket.html) */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const configured = !!(
    cfg.SUPABASE_URL &&
    cfg.SUPABASE_ANON_KEY &&
    !/YOUR[-_]/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY)
  );

  let sb = null;
  if (configured && window.supabase) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true, // แอดมินล็อกอินค้างไว้ข้ามการปิดเบราว์เซอร์
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'concert-storage-auth',
      },
    });
  }

  const BUCKET = cfg.STORAGE_BUCKET || 'photos';
  const PRICES = Object.assign({ S: 20, M: 40, L: 80 }, cfg.PRICES || {});
  const SIZE_INFO = {
    S: { label: 'Size S', desc: 'เล็กกว่า A4' },
    M: { label: 'Size M', desc: 'ใหญ่กว่า A4 (ไม่ใช่เป้)' },
    L: { label: 'Size L', desc: 'เป้ / กระเป๋าเดินทาง' },
  };

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  // "@Name ", "https://x.com/Name" → "name"
  function cleanX(v) {
    let s = String(v ?? '').trim();
    const m = s.match(/(?:x|twitter)\.com\/@?([A-Za-z0-9_]+)/i);
    if (m) s = m[1];
    return s.replace(/@/g, '').replace(/\s+/g, '').toLowerCase();
  }

  function baht(n) {
    return Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
  }

  function fmtTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
  }

  function fmtDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) + ' ' + fmtTime(ts);
  }

  function timeAgo(ts) {
    if (!ts) return '';
    const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 45) return 'เมื่อสักครู่';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} นาทีที่แล้ว`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} ชม.ที่แล้ว`;
    return fmtDateTime(ts);
  }

  let toastTimer;
  function toast(msg, type = 'info') {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
    el.textContent = msg;
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), type === 'error' ? 4000 : 2600);
  }

  // ต้องเรียกตรงจาก event handler (iOS ต้องการ user gesture)
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  // ย่อรูปฝั่งเครื่อง: กว้างไม่เกิน 1000px, JPEG quality 0.7
  async function compressImage(file, maxWidth = 1000, quality = 0.7) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('อ่านไฟล์รูปไม่ได้ ลองถ่ายใหม่อีกครั้ง'));
        i.src = url;
      });
      const scale = Math.min(1, maxWidth / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return await new Promise((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('บีบอัดรูปไม่สำเร็จ'))), 'image/jpeg', quality)
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function uploadImage(blob, folder) {
    const day = new Date().toISOString().slice(0, 10);
    const path = `${folder}/${day}/${uuid()}.jpg`;
    const { error } = await sb.storage.from(BUCKET).upload(path, blob, {
      contentType: 'image/jpeg',
      cacheControl: '31536000',
      upsert: false,
    });
    if (error) throw new Error('อัปโหลดรูปไม่สำเร็จ: ' + error.message);
    return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }

  function ticketUrl(id) {
    const page = cfg.TICKET_PAGE || 'ticket.html';
    return new URL(`${page}?id=${encodeURIComponent(id)}`, location.href).href;
  }

  function shareMessage(b) {
    const pay = b.payment_status === 'paid'
      ? '✅ ชำระเงินแล้ว'
      : '⏳ ยังไม่ชำระ (ชำระตอนรับของคืน)';
    return [
      `🎒 รับฝากของ${b.event_name ? ' — ' + b.event_name : ''}`,
      `คุณ ${b.customer_name}`,
      `🏷️ แท็กหมายเลข: #${b.tag_number}`,
      `📦 ${sizeShort(b)} | ราคา ${baht(b.price)} บาท`,
      `💳 สถานะ: ${pay}`,
      b.pickup_time_slot ? `🕒 เวลารับคืน: ${b.pickup_time_slot}` : null,
      '',
      '🔗 ดูตั๋ว รูปถุง และจุดนัดรับแบบเรียลไทม์:',
      ticketUrl(b.id),
      '(เปิดลิงก์แล้วกรอกชื่อบัญชี X ที่ให้ไว้ตอนฝาก)',
      '',
      '⚠️ กรุณาเก็บแท็กกระดาษไว้ ใช้แสดงตอนรับของคืน',
    ].filter((v) => v !== null).join('\n');
  }

  function safeUrl(u) {
    return /^https?:\/\//i.test(String(u || '')) ? u : '#';
  }

  function lightbox(src) {
    if (!src) return;
    const el = document.createElement('div');
    el.className = 'lightbox';
    el.innerHTML = `<img src="${esc(src)}" alt=""><button class="lightbox-close" aria-label="ปิด">✕</button>`;
    el.addEventListener('click', () => el.remove());
    document.body.appendChild(el);
  }

  function spotUrl() {
    return new URL(cfg.SPOT_PAGE || 'spot.html', location.href).href;
  }

  // ---------- ประเภทของ (รองรับรายการเก่า S/M/L) ----------
  function sizeLabel(b) {
    const k = b && b.bag_size;
    return SIZE_INFO[k] ? `${SIZE_INFO[k].label} — ${SIZE_INFO[k].desc}` : (k || '');
  }
  function sizeShort(b) {
    const k = b && b.bag_size;
    return SIZE_INFO[k] ? `ไซซ์ ${k}` : (k || '');
  }

  // ---------- สถานะร้าน ----------
  const STATUS_INFO = {
    open: { label: 'เปิดรับฝาก', cls: 'status-open' },
    break: { label: 'พักชั่วคราว', cls: 'status-break' },
    closed: { label: 'ปิดรับฝากแล้ว', cls: 'status-closed' },
  };
  function statusPill(status) {
    const s = STATUS_INFO[status] || STATUS_INFO.open;
    return `<span class="status-pill ${s.cls}"><span class="status-dot"></span>${s.label}</span>`;
  }

  // ---------- ส่วนที่ใช้ร่วมกันบนหน้าลูกค้า ----------
  function locUpdatedText(s) {
    return s && s.updated_at ? `อัปเดต ${fmtTime(s.updated_at)} · ${timeAgo(s.updated_at)}` : '';
  }

  function locationCardHTML(shop, title) {
    const s = shop || {};
    const map = safeUrl(s.map_url);
    return `
      <div id="loc-card" class="loc-card">
        <div class="flex items-center justify-between gap-2">
          <p class="text-xs font-bold tracking-wide text-amber-100 flex items-center gap-2"><span class="live-dot"></span>${esc(title || 'จุดนัดรับของตอนนี้')}</p>
          <p data-loc-updated class="text-[11px] text-amber-100/80 text-right">${esc(locUpdatedText(s))}</p>
        </div>
        <p class="text-xl font-bold leading-snug mt-2 text-white">📍 ${esc(s.current_location || 'รอแอดมินอัปเดตจุดนัด')}</p>
        ${s.location_image_url ? `<img data-zoom src="${esc(s.location_image_url)}" alt="รูปจุดนัด" class="mt-3 w-full max-h-52 object-cover rounded-xl">` : ''}
        ${map !== '#' ? `<a href="${esc(map)}" target="_blank" rel="noopener" class="map-btn">🗺️ เปิดใน Google Maps</a>` : ''}
      </div>`;
  }

  function announcementHTML(shop) {
    const t = shop && String(shop.announcement || '').trim();
    if (!t) return '';
    return `<div class="announce"><p class="text-xs font-semibold text-amber-300 mb-1">📣 ประกาศจากร้าน</p><p class="text-sm leading-relaxed text-zinc-100 whitespace-pre-line">${esc(t)}</p></div>`;
  }

  function contactBarHTML(shop) {
    const s = shop || {};
    const items = [];
    if (s.contact_phone) {
      items.push(`<a href="tel:${esc(String(s.contact_phone).replace(/[^\d+]/g, ''))}" class="contact-btn">📞<span>โทรติดต่อร้าน</span></a>`);
    }
    if (s.contact_x_url && safeUrl(s.contact_x_url) !== '#') {
      items.push(`<a href="${esc(safeUrl(s.contact_x_url))}" target="_blank" rel="noopener" class="contact-btn">𝕏<span>ทัก DM ใน X</span></a>`);
    }
    if (s.contact_line_url && safeUrl(s.contact_line_url) !== '#') {
      items.push(`<a href="${esc(safeUrl(s.contact_line_url))}" target="_blank" rel="noopener" class="contact-btn">💬<span>ทักแชท LINE OA</span></a>`);
    }
    if (!items.length) return '';
    return `<div class="max-w-md mx-auto gap-2 px-4 pt-3 pb-3" style="display:grid;grid-template-columns:repeat(${items.length},minmax(0,1fr))">${items.join('')}</div>`;
  }

  function renderContactBar(shop) {
    const bar = document.getElementById('contact-bar');
    if (!bar) return;
    const html = contactBarHTML(shop);
    bar.innerHTML = html;
    bar.classList.toggle('hidden', !html);
  }

  function flashEl(el) {
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  // แตะรูปที่มี data-zoom เพื่อดูภาพใหญ่
  document.addEventListener('click', (e) => {
    const z = e.target.closest('[data-zoom]');
    if (z) lightbox(z.currentSrc || z.src);
  });

  window.App = {
    sb, configured, BUCKET, PRICES, SIZE_INFO,
    esc, cleanX, baht, fmtTime, fmtDateTime, timeAgo, toast, copyText,
    uuid, compressImage, uploadImage, ticketUrl, shareMessage, safeUrl, lightbox,
    spotUrl, sizeLabel, sizeShort, STATUS_INFO, statusPill, locUpdatedText,
    locationCardHTML, announcementHTML, contactBarHTML, renderContactBar, flashEl,
  };
})();
