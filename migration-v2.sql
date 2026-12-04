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
