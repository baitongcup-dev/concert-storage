-- =====================================================================
--  Concert Baggage & Item Storage — Supabase setup
--  วิธีใช้: Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
--  รันซ้ำได้ (idempotent) ไม่ลบข้อมูลเดิม
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) shop_settings (มีแถวเดียว id = 1)
-- ---------------------------------------------------------------------
create table if not exists public.shop_settings (
  id                 int primary key default 1 check (id = 1),
  event_name         text default 'Concert Storage',
  current_location   text default 'กำลังเตรียมจุดรับฝาก',
  location_image_url text,
  contact_phone      text default '',
  contact_x_url      text default '',
  contact_line_url   text default '',
  updated_at         timestamptz default now()
);

insert into public.shop_settings (id, event_name, current_location)
values (1, 'Concert Day 1', 'รอจุดนัดพบหน้างาน')
on conflict (id) do nothing;

-- updated_at = เวลาที่ "จุดนัด" เปลี่ยนล่าสุด (ใช้เวลาเซิร์ฟเวอร์ ไม่ขึ้นกับนาฬิกามือถือ)
-- จะอัปเดตเมื่อ current_location / location_image_url เปลี่ยน
-- หรือเมื่อแอปส่ง updated_at มา (ปุ่ม "ยังอยู่จุดเดิม")
create or replace function public.touch_location_time()
returns trigger
language plpgsql
as $$
begin
  if new.current_location   is distinct from old.current_location
  or new.location_image_url is distinct from old.location_image_url
  or new.updated_at         is distinct from old.updated_at then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_touch_location_time on public.shop_settings;
create trigger trg_touch_location_time
before update on public.shop_settings
for each row execute function public.touch_location_time();

-- ---------------------------------------------------------------------
-- 2) bookings
-- ---------------------------------------------------------------------
create table if not exists public.bookings (
  id               uuid primary key default gen_random_uuid(),
  event_name       text not null,
  tag_number       text not null,
  customer_name    text not null,
  x_account        text not null,               -- เก็บตัวพิมพ์เล็ก ไม่มี '@'
  phone            text,
  other_contact    text,
  bag_size         text not null check (bag_size in ('S', 'M', 'L')),
  price            numeric not null check (price >= 0),
  payment_status   text not null default 'unpaid' check (payment_status in ('paid', 'unpaid')),
  item_description text,
  image_url        text,
  pickup_time_slot text,
  status           text not null default 'stored' check (status in ('stored', 'returned', 'cancelled')),
  created_at       timestamptz default now(),
  returned_at      timestamptz
);

create index if not exists bookings_event_status_idx on public.bookings (event_name, status);
create index if not exists bookings_tag_idx          on public.bookings (tag_number);
create index if not exists bookings_created_idx      on public.bookings (created_at desc);

-- ---------------------------------------------------------------------
-- 3) Row Level Security
-- ---------------------------------------------------------------------
alter table public.shop_settings enable row level security;
alter table public.bookings      enable row level security;

drop policy if exists "Public read shop_settings" on public.shop_settings;
create policy "Public read shop_settings"
  on public.shop_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Admin all shop_settings" on public.shop_settings;
create policy "Admin all shop_settings"
  on public.shop_settings for all
  to authenticated
  using (true) with check (true);

drop policy if exists "Admin all bookings" on public.bookings;
create policy "Admin all bookings"
  on public.bookings for all
  to authenticated
  using (true) with check (true);

-- สิทธิ์ระดับตาราง (โปรเจกต์ใหม่ของ Supabase อาจไม่ให้สิทธิ์ Data API อัตโนมัติ จึงกำหนดเอง)
grant usage on schema public to anon, authenticated;
grant select on public.shop_settings to anon, authenticated;
grant update on public.shop_settings to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;

-- ป้องกันเพิ่มอีกชั้น: anon แตะตาราง bookings ตรง ๆ ไม่ได้เลย และแก้ shop_settings ไม่ได้
revoke all on public.bookings from anon;
revoke insert, update, delete on public.shop_settings from anon;

-- ⚠️ สำคัญ: policy "to authenticated" = ใครก็ได้ที่ล็อกอินได้
--    ต้องปิด "Allow new users to sign up" ใน Authentication (ดู README ขั้นตอนที่ 4)

-- ---------------------------------------------------------------------
-- 4) RPC สำหรับลูกค้าเปิดตั๋ว (ต้องรู้ทั้ง UUID + บัญชี X จึงจะเห็นข้อมูล)
-- ---------------------------------------------------------------------
create or replace function public.get_customer_ticket(p_booking_id uuid, p_x_account text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_clean_x text;
  v_booking jsonb;
  v_shop    jsonb;
begin
  v_clean_x := lower(trim(replace(coalesce(p_x_account, ''), '@', '')));

  if v_clean_x = '' then
    return jsonb_build_object('success', false, 'message', 'กรุณากรอกชื่อบัญชี X');
  end if;

  -- ไม่ส่งเบอร์โทร/ช่องทางติดต่อของลูกค้ากลับไป (หน้าตั๋วไม่ได้ใช้)
  select to_jsonb(b) - 'phone' - 'other_contact'
    into v_booking
    from public.bookings b
   where b.id = p_booking_id
     and b.x_account = v_clean_x;

  if v_booking is null then
    return jsonb_build_object('success', false, 'message', 'ไม่พบข้อมูล หรือ Account X ไม่ถูกต้อง');
  end if;

  select to_jsonb(s) into v_shop from public.shop_settings s where s.id = 1;

  return jsonb_build_object('success', true, 'booking', v_booking, 'shop', v_shop);
end;
$$;

revoke all on function public.get_customer_ticket(uuid, text) from public;
grant execute on function public.get_customer_ticket(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5) Realtime (จุดนัดอัปเดตสดบนหน้าตั๋ว + ซิงก์หลายเครื่องของแอดมิน)
-- ---------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.shop_settings;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.bookings;
  exception when duplicate_object then null;
  end;
end;
$$;

-- ---------------------------------------------------------------------
-- 6) Supabase Storage: bucket "photos"
--    photos/bags/<วันที่>/<uuid>.jpg       รูปถุงที่ซีลแล้ว
--    photos/locations/<วันที่>/<uuid>.jpg  รูปจุดนัด
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Public bucket = ใครมี URL ก็เปิดรูปได้ (ชื่อไฟล์เป็น UUID สุ่ม เดาไม่ได้)
-- แต่ "ลิสต์ไฟล์ / อัปโหลด / แก้ / ลบ" ได้เฉพาะแอดมินที่ล็อกอิน
drop policy if exists "photos: admin select" on storage.objects;
create policy "photos: admin select"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'photos');

drop policy if exists "photos: admin insert" on storage.objects;
create policy "photos: admin insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'photos');

drop policy if exists "photos: admin update" on storage.objects;
create policy "photos: admin update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'photos')
  with check (bucket_id = 'photos');

drop policy if exists "photos: admin delete" on storage.objects;
create policy "photos: admin delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'photos');

-- เสร็จแล้ว ✅ (ส่วนที่ 1–6)

-- =====================================================================
-- v2: หน้าจุดรับฝาก (spot.html) + ประเภทของ/ราคาที่แก้ไขได้ในแอป
-- รันซ้ำได้ ไม่ลบข้อมูลเดิม
-- =====================================================================

-- สถานะร้าน / ประกาศ / ลิงก์แผนที่
alter table public.shop_settings add column if not exists shop_status  text not null default 'open';
alter table public.shop_settings add column if not exists announcement text not null default '';
alter table public.shop_settings add column if not exists map_url      text not null default '';
do $$
begin
  alter table public.shop_settings
    add constraint shop_settings_status_check check (shop_status in ('open', 'break', 'closed'));
exception when duplicate_object then null;
end;
$$;

-- รายการฝากไม่จำกัดแค่ S/M/L แล้ว (bag_size เก็บชื่อประเภท ณ ตอนฝาก)
alter table public.bookings drop constraint if exists bookings_bag_size_check;

-- ประเภทของ & ราคา
create table if not exists public.price_options (
  id          uuid primary key default gen_random_uuid(),
  label       text not null,
  description text not null default '',
  price       numeric not null check (price >= 0),
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz default now()
);

alter table public.price_options enable row level security;

drop policy if exists "Public read active price_options" on public.price_options;
create policy "Public read active price_options"
  on public.price_options for select
  to anon
  using (active);

drop policy if exists "Admin all price_options" on public.price_options;
create policy "Admin all price_options"
  on public.price_options for all
  to authenticated
  using (true) with check (true);

grant select on public.price_options to anon, authenticated;
grant insert, update, delete on public.price_options to authenticated;

-- ใส่ราคาเริ่มต้น (เฉพาะครั้งแรกที่ตารางยังว่าง)
insert into public.price_options (label, description, price, sort)
select v.label, v.description, v.price, v.sort
from (values
  ('Size S', 'เล็กกว่า A4', 20, 0),
  ('Size M', 'ใหญ่กว่า A4 (ไม่ใช่เป้)', 40, 1),
  ('Size L', 'เป้ / กระเป๋าเดินทาง', 80, 2)
) as v(label, description, price, sort)
where not exists (select 1 from public.price_options);

do $$
begin
  begin
    alter publication supabase_realtime add table public.price_options;
  exception when duplicate_object then null;
  end;
end;
$$;

-- =====================================================================
-- v3: ห้ามแท็กซ้ำ — งานเดียวกัน แท็กเดียวกัน "กำลังฝากอยู่" ได้แค่ 1 รายการ
-- (คืนแล้ว/ยกเลิกแล้วไม่นับ แท็กเดิมเอากลับมาใช้ใหม่ได้)
-- =====================================================================
create unique index if not exists bookings_one_active_tag
  on public.bookings (event_name, tag_number)
  where status = 'stored';
