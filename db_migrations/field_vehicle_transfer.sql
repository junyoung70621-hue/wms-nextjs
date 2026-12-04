-- 현장 차량 QR: 직원 간 넘기기 (받는 직원 승인 후 이동). field_vehicle.sql 이후 실행
create table if not exists public.vehicle_transfer (
  id bigint generated always as identity primary key,
  center text not null,
  from_staff bigint not null references public.field_qr(id) on delete cascade,
  to_staff bigint not null references public.field_qr(id) on delete cascade,
  item_id bigint not null references public.warehouse(id) on delete cascade,
  item_name text,
  quantity int not null check (quantity > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'canceled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists idx_vehicle_transfer_to on public.vehicle_transfer(to_staff) where status = 'pending';
create index if not exists idx_vehicle_transfer_from on public.vehicle_transfer(from_staff) where status = 'pending';
alter table public.vehicle_transfer disable row level security;

-- 이력에 넘김/받음 + 상대 이름
alter table public.vehicle_stock_log drop constraint if exists vehicle_stock_log_action_check;
alter table public.vehicle_stock_log add constraint vehicle_stock_log_action_check
  check (action in ('load', 'return', 'use', 'give', 'receive'));
alter table public.vehicle_stock_log add column if not exists peer_name text;
