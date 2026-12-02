// =============================================================
//  ตั้งค่าเชื่อมต่อ Supabase — แก้ 2 บรรทัดแรกก่อนใช้งาน
//  ค่าอยู่ที่ Supabase Dashboard → Project Settings → API (หรือ API Keys)
//  ใช้ "anon public" key หรือ "publishable" key (sb_publishable_...) เท่านั้น
//  ❌ ห้ามใส่ service_role / secret key ในไฟล์นี้เด็ดขาด
// =============================================================
window.APP_CONFIG = {
  SUPABASE_URL: 'https://sxvmqfijvxwxndnpllnp.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_JMSircYJyrAHq-NjA7tZ8Q_Cma7fdoT',

  // ชื่อ bucket ใน Supabase Storage (ต้องตรงกับใน setup.sql)
  STORAGE_BUCKET: 'photos',

  // หน้าตั๋วลูกค้า: 'ticket.html' ใช้ได้ทุกที่
  // ถ้าโฮสต์บน GitHub Pages / Cloudflare Pages จะเปลี่ยนเป็น 'ticket' ก็ได้ (ลิงก์สั้นลง)
  TICKET_PAGE: 'ticket.html',

  // ราคาเริ่มต้นแต่ละไซซ์ (บาท) — ไซซ์ L แก้ราคาได้ตอนรับฝาก
  PRICES: { S: 20, M: 40, L: 80 },
};
