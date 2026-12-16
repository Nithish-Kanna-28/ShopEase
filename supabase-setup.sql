-- ShopEase schema and policies. Run once in Supabase SQL Editor as project owner.
create extension if not exists pgcrypto with schema extensions;

create type public.app_role as enum ('customer', 'admin');
create type public.order_status as enum ('processing', 'shipped', 'delivered', 'cancelled');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  phone text not null default '',
  role public.app_role not null default 'customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique check (length(trim(sku)) between 1 and 64),
  category_id uuid not null references public.categories (id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 160),
  description text not null default '',
  price numeric(12, 2) not null check (price >= 0),
  stock integer not null default 0 check (stock >= 0),
  image_path text,
  rating numeric(2, 1) not null default 0 check (rating between 0 and 5),
  reviews_count integer not null default 0 check (reviews_count >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.wishlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.wishlist_items (
  wishlist_id uuid not null references public.wishlists (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (wishlist_id, product_id)
);

create table public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cart_items (
  cart_id uuid not null references public.carts (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null check (quantity between 1 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (cart_id, product_id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  checkout_request_id uuid not null,
  status public.order_status not null default 'processing',
  customer_name text not null check (length(trim(customer_name)) between 1 and 160),
  customer_email text not null,
  customer_phone text not null check (length(trim(customer_phone)) between 1 and 40),
  shipping_address text not null check (length(trim(shipping_address)) between 1 and 500),
  shipping_city text not null check (length(trim(shipping_city)) between 1 and 120),
  shipping_pincode text not null check (length(trim(shipping_pincode)) between 1 and 20),
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  shipping_amount numeric(12, 2) not null check (shipping_amount >= 0),
  total_amount numeric(12, 2) not null check (total_amount = subtotal + shipping_amount),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, checkout_request_id)
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  sku text not null,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 99),
  line_total numeric(12, 2) not null check (line_total = unit_price * quantity),
  created_at timestamptz not null default now()
);

create index products_category_active_idx on public.products (category_id, active);
create index products_name_search_idx on public.products using gin (to_tsvector('simple', name));
create index wishlist_items_product_idx on public.wishlist_items (product_id);
create index cart_items_product_idx on public.cart_items (product_id);
create index orders_user_created_idx on public.orders (user_id, created_at desc);
create index orders_status_created_idx on public.orders (status, created_at desc);
create index order_items_order_idx on public.order_items (order_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();
create trigger products_set_updated_at before update on public.products
for each row execute function public.set_updated_at();
create trigger carts_set_updated_at before update on public.carts
for each row execute function public.set_updated_at();
create trigger cart_items_set_updated_at before update on public.cart_items
for each row execute function public.set_updated_at();
create trigger orders_set_updated_at before update on public.orders
for each row execute function public.set_updated_at();

create or replace function public.lock_cart_for_item_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cart_id uuid;
begin
  if tg_op = 'DELETE' then
    v_cart_id := old.cart_id;
  else
    v_cart_id := new.cart_id;
  end if;
  perform 1 from public.carts where id = v_cart_id for update;
  if not found then
    raise exception 'Shopping cart not found' using errcode = 'P0002';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger cart_items_lock_parent
before insert or update or delete on public.cart_items
for each row execute function public.lock_cart_for_item_mutation();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  );
  insert into public.wishlists (user_id) values (new.id);
  insert into public.carts (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Backfill accounts that existed before this setup was applied.
insert into public.profiles (id, email, full_name)
select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'full_name', '')
from auth.users u
on conflict (id) do nothing;
insert into public.wishlists (user_id)
select p.id from public.profiles p
on conflict (user_id) do nothing;
insert into public.carts (user_id)
select p.id from public.profiles p
on conflict (user_id) do nothing;

-- This RPC is the only customer path that creates orders or deducts inventory.
create or replace function public.place_order(
  p_checkout_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_shipping_city text,
  p_shipping_pincode text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_cart_id uuid;
  v_existing_order uuid;
  v_order_id uuid;
  v_item record;
  v_product public.products%rowtype;
  v_subtotal numeric(12, 2) := 0;
  v_shipping numeric(12, 2);
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.profiles where id = v_user_id and role = 'customer'
  ) then
    raise exception 'A customer account is required to place an order' using errcode = '42501';
  end if;
  if p_checkout_request_id is null then
    raise exception 'Checkout request id is required' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_customer_name, ''))) not between 1 and 160
     or length(trim(coalesce(p_customer_phone, ''))) not between 1 and 40
     or length(trim(coalesce(p_shipping_address, ''))) not between 1 and 500
     or length(trim(coalesce(p_shipping_city, ''))) not between 1 and 120
     or length(trim(coalesce(p_shipping_pincode, ''))) not between 1 and 20 then
    raise exception 'Invalid delivery details' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || p_checkout_request_id::text, 0));
  select id into v_existing_order from public.orders
  where user_id = v_user_id and checkout_request_id = p_checkout_request_id;
  if v_existing_order is not null then
    return v_existing_order;
  end if;

  select id into v_cart_id from public.carts where user_id = v_user_id for update;
  if v_cart_id is null then
    raise exception 'Shopping cart not found' using errcode = 'P0002';
  end if;

  for v_item in
    select product_id, quantity
    from public.cart_items
    where cart_id = v_cart_id
    order by product_id
    for update
  loop
    select * into v_product from public.products
    where id = v_item.product_id
    for update;

    if not found or not v_product.active then
      raise exception 'A cart product is no longer available' using errcode = 'P0002';
    end if;
    if v_item.quantity < 1 or v_item.quantity > 99 then
      raise exception 'Invalid product quantity' using errcode = '22023';
    end if;
    if v_product.stock < v_item.quantity then
      raise exception 'Insufficient stock for %', v_product.name using errcode = '23514';
    end if;
    v_subtotal := v_subtotal + (v_product.price * v_item.quantity);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'Shopping cart is empty' using errcode = '22023';
  end if;
  v_shipping := case when v_subtotal >= 999 then 0 else 99 end;

  insert into public.orders (
    user_id, checkout_request_id, customer_name, customer_email, customer_phone,
    shipping_address, shipping_city, shipping_pincode, subtotal, shipping_amount, total_amount
  )
  values (
    v_user_id, p_checkout_request_id, trim(p_customer_name),
    (select email from public.profiles where id = v_user_id),
    trim(p_customer_phone), trim(p_shipping_address), trim(p_shipping_city),
    trim(p_shipping_pincode), v_subtotal, v_shipping, v_subtotal + v_shipping
  )
  returning id into v_order_id;

  for v_item in
    select product_id, quantity
    from public.cart_items
    where cart_id = v_cart_id
    order by product_id
  loop
    select * into v_product from public.products where id = v_item.product_id;
    update public.products set stock = stock - v_item.quantity where id = v_product.id;
    insert into public.order_items (order_id, product_id, product_name, sku, unit_price, quantity, line_total)
    values (
      v_order_id, v_product.id, v_product.name, v_product.sku,
      v_product.price, v_item.quantity, v_product.price * v_item.quantity
    );
  end loop;

  delete from public.cart_items where cart_id = v_cart_id;
  return v_order_id;
end;
$$;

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
end;
$$;

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.wishlists enable row level security;
alter table public.wishlist_items enable row level security;
alter table public.carts enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

create policy "Profiles readable by owner and admins" on public.profiles
for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
create policy "Customers update own profile" on public.profiles
for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Active categories are public" on public.categories
for select to anon, authenticated using (active or (select public.is_admin()));
create policy "Admins manage categories" on public.categories
for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "Active products are public" on public.products
for select to anon, authenticated using (active or (select public.is_admin()));
create policy "Admins manage products" on public.products
for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "Owners manage wishlists" on public.wishlists
for all to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()))
with check (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Owners manage wishlist items" on public.wishlist_items
for all to authenticated using (
  exists (select 1 from public.wishlists w where w.id = wishlist_id and w.user_id = (select auth.uid()))
  or (select public.is_admin())
)
with check (
  exists (select 1 from public.wishlists w where w.id = wishlist_id and w.user_id = (select auth.uid()))
  or (select public.is_admin())
);

create policy "Owners manage carts" on public.carts
for all to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()))
with check (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Owners manage cart items" on public.cart_items
for all to authenticated using (
  exists (select 1 from public.carts c where c.id = cart_id and c.user_id = (select auth.uid()))
  or (select public.is_admin())
)
with check (
  exists (select 1 from public.carts c where c.id = cart_id and c.user_id = (select auth.uid()))
  or (select public.is_admin())
);

create policy "Customers read own orders and admins read all" on public.orders
for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Customers read own order items and admins read all" on public.order_items
for select to authenticated using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))
  or (select public.is_admin())
);

-- Privileges complement RLS; role is never writable by client API users.
revoke all on public.profiles, public.categories, public.products, public.wishlists,
  public.wishlist_items, public.carts, public.cart_items, public.orders, public.order_items
from anon, authenticated;
revoke all on public.profiles, public.categories, public.products, public.wishlists,
  public.wishlist_items, public.carts, public.cart_items, public.orders, public.order_items
from public;
grant select on public.categories, public.products to anon, authenticated;
grant select, insert, update, delete on public.categories, public.products to authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select, insert, update, delete on public.wishlists, public.wishlist_items,
  public.carts, public.cart_items to authenticated;
grant select on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant usage on type public.app_role, public.order_status to authenticated;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_admin() to anon;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.lock_cart_for_item_mutation() from public, anon, authenticated;
revoke all on function public.place_order(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.place_order(uuid, text, text, text, text, text) to authenticated;
revoke all on function public.admin_update_order_status(uuid, public.order_status) from public, anon;
grant execute on function public.admin_update_order_status(uuid, public.order_status) to authenticated;

insert into public.categories (name, slug) values
  ('Audio', 'audio'),
  ('Wearables', 'wearables'),
  ('Fashion', 'fashion'),
  ('Computers', 'computers'),
  ('Home', 'home')
on conflict (slug) do nothing;

-- Storage setup: dedicated public-read products bucket. Writes are admin-only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Public can view product images" on storage.objects
for select to anon, authenticated using (bucket_id = 'products');
create policy "Admins upload product images" on storage.objects
for insert to authenticated with check (bucket_id = 'products' and (select public.is_admin()));
create policy "Admins update product images" on storage.objects
for update to authenticated using (bucket_id = 'products' and (select public.is_admin()))
with check (bucket_id = 'products' and (select public.is_admin()));
create policy "Admins delete product images" on storage.objects
for delete to authenticated using (bucket_id = 'products' and (select public.is_admin()));
