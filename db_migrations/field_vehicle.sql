-- 현장센터(강남·강서·강북·강동·인천) 차량 재고 QR
-- 센터 창고 QR(센터당 1) / 현장직원 차량 QR(직원당 1). QR = /f/<token>
-- 창고→차량 가져가기·반납은 센터 재고 불변(차량분은 센터 재고의 일부), A/S 사용 시 차량+센터 함께 차감.
-- ⚠️ Supabase SQL Editor 에서 1회 실행하세요.

-- QR 등록부: kind='center'(센터 창고) | 'staff'(현장직원 차량, 계정 없이 이름만)
create table if not exists public.field_qr (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('center', 'staff')),
  center     text not null,
  name       text,                          -- 직원 이름 (center 는 null)
  token      text not null unique,          -- QR 속 랜덤 코드 (재발급 시 교체 → 옛 QR 무효)
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_field_qr_center on public.field_qr(center) where kind = 'center';

-- 직원별 차량 재고 (센터 warehouse 항목 단위)
create table if not exists public.vehicle_stock (
  staff_id   bigint not null references public.field_qr(id) on delete cascade,
  item_id    bigint not null references public.warehouse(id) on delete cascade,
  quantity   int not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (staff_id, item_id)
);
create index if not exists idx_vehicle_stock_item on public.vehicle_stock(item_id);

-- 차량 재고 이력 (가져가기 load / 반납 return / A/S 사용 use)
create table if not exists public.vehicle_stock_log (
  id         bigint generated always as identity primary key,
  staff_id   bigint references public.field_qr(id) on delete set null,
  staff_name text,
  center     text,
  item_id    bigint references public.warehouse(id) on delete set null,
  item_name  text,
  action     text not null check (action in ('load', 'return', 'use')),
  quantity   int not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_vehicle_log_staff on public.vehicle_stock_log(staff_id, created_at desc);

-- 차량 재고 원자적 증감. 반환 = 변경 후 수량, null = 차량 재고 부족
create or replace function public.vehicle_adjust(p_staff bigint, p_item bigint, p_delta int)
returns int language plpgsql as $$
declare q int;
begin
  if p_delta > 0 then
    insert into public.vehicle_stock as v (staff_id, item_id, quantity)
    values (p_staff, p_item, p_delta)
    on conflict (staff_id, item_id)
    do update set quantity = v.quantity + excluded.quantity, updated_at = now()
    returning v.quantity into q;
  else
    update public.vehicle_stock
       set quantity = quantity + p_delta, updated_at = now()
     where staff_id = p_staff and item_id = p_item and quantity + p_delta >= 0
    returning quantity into q;
  end if;
  return q;
end $$;

-- 계정 없는 현장직원의 A/S 사용을 history(out)에 남기기 위해 actor_id 허용 (이름은 reason 에 기록)
alter table public.history alter column actor_id drop not null;

-- 앱은 anon key 로 접근(다른 테이블과 동일) → RLS 비활성화
alter table public.field_qr          disable row level security;
alter table public.vehicle_stock     disable row level security;
alter table public.vehicle_stock_log disable row level security;
