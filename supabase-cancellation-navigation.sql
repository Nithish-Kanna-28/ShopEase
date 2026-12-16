-- ShopEase customer cancellation requests.
-- Run once in Supabase SQL Editor after supabase-setup.sql.
begin;

create type public.cancellation_request_status as enum ('pending', 'approved', 'rejected');

create table public.cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  customer_id uuid not null references public.profiles (id) on delete restrict,
  reason text not null check (length(trim(reason)) between 1 and 1000),
  status public.cancellation_request_status not null default 'pending',
  admin_response text,
  reviewed_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint cancellation_request_review_state_check check (
    (status = 'pending' and reviewed_by is null and reviewed_at is null and admin_response is null)
    or (status in ('approved', 'rejected') and reviewed_by is not null and reviewed_at is not null)
  ),
  constraint cancellation_request_rejection_response_check check (
    status <> 'rejected' or length(trim(coalesce(admin_response, ''))) between 1 and 500
  )
);

create unique index cancellation_requests_one_pending_per_order_idx
  on public.cancellation_requests (order_id)
  where status = 'pending';
create index cancellation_requests_customer_created_idx
  on public.cancellation_requests (customer_id, created_at desc);
create index cancellation_requests_status_created_idx
  on public.cancellation_requests (status, created_at desc);

alter table public.cancellation_requests enable row level security;

create policy "Customers and admins read cancellation requests"
on public.cancellation_requests
for select to authenticated
using (customer_id = (select auth.uid()) or (select public.is_admin()));

revoke all on public.cancellation_requests from public, anon, authenticated;
grant select on public.cancellation_requests to authenticated;
grant usage on type public.cancellation_request_status to authenticated;

create or replace function public.request_order_cancellation(
  p_order_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_request_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'customer'
  ) then
    raise exception 'A customer account is required' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) not between 1 and 1000 then
    raise exception 'Enter a cancellation reason (up to 1000 characters)' using errcode = '22023';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;
  if not found or v_order.user_id <> v_user_id then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if v_order.status <> 'processing' then
    raise exception 'Only processing orders can be cancelled by request' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.cancellation_requests
    where order_id = p_order_id and status = 'pending'
  ) then
    raise exception 'A pending cancellation request already exists' using errcode = '23505';
  end if;

  insert into public.cancellation_requests (order_id, customer_id, reason)
  values (p_order_id, v_user_id, trim(p_reason))
  returning id into v_request_id;
  return v_request_id;
end;
$$;

create or replace function public.review_order_cancellation(
  p_request_id uuid,
  p_approve boolean,
  p_admin_response text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_request public.cancellation_requests%rowtype;
  v_response text := trim(coalesce(p_admin_response, ''));
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Choose approve or reject' using errcode = '22023';
  end if;
  if not p_approve and length(v_response) not between 1 and 500 then
    raise exception 'Enter a rejection explanation (up to 500 characters)' using errcode = '22023';
  end if;

  select order_id into v_order_id
  from public.cancellation_requests
  where id = p_request_id;
  if not found then
    raise exception 'Cancellation request not found' using errcode = 'P0002';
  end if;

  -- Lock the order first to serialize against direct admin cancellation and new requests.
  select * into v_order from public.orders where id = v_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  select * into v_request
  from public.cancellation_requests
  where id = p_request_id
  for update;
  if not found or v_request.status <> 'pending' then
    raise exception 'This cancellation request has already been reviewed' using errcode = '22023';
  end if;

  if p_approve then
    if v_order.status <> 'processing' then
      raise exception 'Only processing orders can be approved for cancellation' using errcode = '22023';
    end if;

    update public.products p
    set stock = p.stock + oi.quantity
    from public.order_items oi
    where oi.order_id = v_order.id and oi.product_id = p.id;

    update public.orders set status = 'cancelled' where id = v_order.id;
    update public.cancellation_requests
    set status = 'approved',
        admin_response = null,
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = p_request_id;
  else
    update public.cancellation_requests
    set status = 'rejected',
        admin_response = v_response,
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = p_request_id;
  end if;
  return p_request_id;
end;
$$;

-- Keep the existing direct-admin cancellation route. It locks the order, restores
-- stock only on the first transition to Cancelled, and closes any pending request.
create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_status public.order_status
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_response text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if v_order.status = 'cancelled' and p_status <> 'cancelled' then
    raise exception 'A cancelled order cannot be reopened' using errcode = '22023';
  end if;

  if p_status = 'cancelled' and v_order.status <> 'cancelled' then
    update public.products p
    set stock = p.stock + oi.quantity
    from public.order_items oi
    where oi.order_id = v_order.id and oi.product_id = p.id;
  end if;
  update public.orders set status = p_status where id = p_order_id;

  if p_status <> 'processing' then
    v_response := case
      when p_status = 'cancelled' then 'Order cancelled directly by an administrator.'
      else 'Order status changed before the cancellation request was reviewed.'
    end;
    update public.cancellation_requests
    set status = 'rejected',
        admin_response = v_response,
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where order_id = p_order_id and status = 'pending';
  end if;
end;
$$;

revoke all on function public.request_order_cancellation(uuid, text) from public, anon;
grant execute on function public.request_order_cancellation(uuid, text) to authenticated;
revoke all on function public.review_order_cancellation(uuid, boolean, text) from public, anon;
grant execute on function public.review_order_cancellation(uuid, boolean, text) to authenticated;
revoke all on function public.admin_update_order_status(uuid, public.order_status) from public, anon;
grant execute on function public.admin_update_order_status(uuid, public.order_status) to authenticated;

-- Customer order history refreshes in an open tab after request reviews/status changes.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cancellation_requests'
    ) then
      alter publication supabase_realtime add table public.cancellation_requests;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
    ) then
      alter publication supabase_realtime add table public.orders;
    end if;
  end if;
end;
$$;

commit;
