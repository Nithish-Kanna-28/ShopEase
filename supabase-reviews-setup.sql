-- ShopEase product reviews and ratings.
-- Run once in Supabase SQL Editor after supabase-setup.sql and
-- supabase-cancellation-navigation.sql.
begin;

create table public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  customer_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  review_text text not null check (length(trim(review_text)) between 5 and 2000),
  reviewer_name text not null default 'Customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_reviews_customer_product_key unique (customer_id, product_id)
);

create index product_reviews_product_created_idx
  on public.product_reviews (product_id, created_at desc);

alter table public.product_reviews enable row level security;

create or replace function public.can_review_product(p_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'customer'
    )
    and exists (
      select 1
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.user_id = auth.uid()
        and o.status = 'delivered'
        and oi.product_id = p_product_id
    );
$$;

create policy "Product reviews are publicly readable"
on public.product_reviews
for select to anon, authenticated
using (true);

create policy "Customers insert eligible product reviews"
on public.product_reviews
for insert to authenticated
with check (
  customer_id = (select auth.uid())
  and (select public.can_review_product(product_id))
);

create policy "Customers update eligible product reviews"
on public.product_reviews
for update to authenticated
using (
  customer_id = (select auth.uid())
  and (select public.can_review_product(product_id))
)
with check (
  customer_id = (select auth.uid())
  and (select public.can_review_product(product_id))
);

create or replace function public.set_product_review_fields()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.customer_id is distinct from auth.uid() then
      raise exception 'Reviews can only be submitted for the authenticated customer'
        using errcode = '42501';
    end if;
    select coalesce(
      nullif(trim(p.full_name), ''),
      nullif(split_part(p.email, '@', 1), ''),
      'Customer'
    )
    into new.reviewer_name
    from public.profiles p
    where p.id = new.customer_id;
    new.reviewer_name := coalesce(new.reviewer_name, 'Customer');
  else
    new.customer_id := old.customer_id;
    new.product_id := old.product_id;
    new.reviewer_name := old.reviewer_name;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger product_reviews_set_fields
before insert or update on public.product_reviews
for each row execute function public.set_product_review_fields();

create or replace function public.refresh_product_review_stats()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product_id uuid;
  v_rating numeric(2, 1);
  v_reviews_count integer;
begin
  v_product_id := new.product_id;

  perform 1
  from public.products
  where id = v_product_id
  for update;

  if found then
    select coalesce(round(avg(r.rating)::numeric, 1), 0)::numeric(2, 1),
           count(*)::integer
    into v_rating, v_reviews_count
    from public.product_reviews r
    where r.product_id = v_product_id;

    update public.products
    set rating = v_rating,
        reviews_count = v_reviews_count
    where id = v_product_id;
  end if;

  return null;
end;
$$;

create trigger product_reviews_refresh_stats
after insert or update on public.product_reviews
for each row execute function public.refresh_product_review_stats();

create or replace function public.get_product_reviews(p_product_id uuid)
returns table (
  id uuid,
  rating smallint,
  review_text text,
  reviewer_name text,
  created_at timestamptz,
  is_mine boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.id,
         r.rating,
         r.review_text,
         r.reviewer_name,
         r.created_at,
         coalesce(r.customer_id = auth.uid(), false)
  from public.product_reviews r
  where r.product_id = p_product_id
  order by r.created_at desc;
$$;

create or replace function public.submit_product_review(
  p_product_id uuid,
  p_rating integer,
  p_review_text text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_review_id uuid;
  v_text text := trim(coalesce(p_review_text, ''));
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Choose a rating from 1 to 5 stars' using errcode = '22023';
  end if;
  if length(v_text) not between 5 and 2000 then
    raise exception 'Review text must be between 5 and 2000 characters' using errcode = '22023';
  end if;
  if not public.can_review_product(p_product_id) then
    raise exception 'Only customers who purchased this product can review it'
      using errcode = '42501';
  end if;

  insert into public.product_reviews (product_id, customer_id, rating, review_text)
  values (p_product_id, auth.uid(), p_rating::smallint, v_text)
  on conflict (customer_id, product_id)
  do update set rating = excluded.rating,
                review_text = excluded.review_text
  returning id into v_review_id;

  return v_review_id;
end;
$$;

revoke all on public.product_reviews from public, anon, authenticated;
revoke all on function public.can_review_product(uuid) from public, anon;
revoke all on function public.get_product_reviews(uuid) from public;
revoke all on function public.submit_product_review(uuid, integer, text) from public, anon;
grant execute on function public.can_review_product(uuid) to authenticated;
grant execute on function public.get_product_reviews(uuid) to anon, authenticated;
grant execute on function public.submit_product_review(uuid, integer, text) to authenticated;
revoke all on function public.set_product_review_fields() from public, anon, authenticated;
revoke all on function public.refresh_product_review_stats() from public, anon, authenticated;

commit;
