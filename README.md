# ShopEase

ShopEase is a React/Vite storefront backed by Supabase Auth, Postgres and Storage. Product catalogue, accounts, carts, wishlists, orders and administrator data are loaded from Supabase; the app does not use sample data or browser storage as its application database.

## Requirements and installation

- Node.js 20.19+ or 22.12+
- A Supabase project

```sh
npm install
Copy-Item .env.example .env.local
npm run dev
```

In `.env.local`, configure the project URL and a **publishable key** (or the legacy anon key):

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_YOUR_PUBLIC_KEY
```

These are public client credentials. Never put a Supabase `service_role` or secret key in a `VITE_` variable, source file, or browser. `.env.local` is ignored by Git.

Build and lint with:

```sh
npm run build
npm run lint
```

## Vercel deployment

1. Push the existing repository to GitHub, then import that repository in Vercel. Use the repository root as the project root and the Vite preset. The build command is `npm run build`; the output directory is `dist`.
2. In Vercel **Project Settings → Environment Variables**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for Production and any Preview environments that need backend access. Use the existing Supabase project URL and publishable/anon key. Do not add a service-role or secret key, and do not commit `.env.local`.
3. Deploy the project. The [`vercel.json`](./vercel.json) rewrite sends client-side routes to `index.html`, so refreshing product, order, and admin URLs continues to load the React app.
4. In Vercel **Project Settings → Domains**, add `shopease.vercel.app` if it is available for your Vercel account. Vercel will show whether the name is available and any required DNS setup.
5. In Supabase **Authentication → URL Configuration**, set the production site URL and add the Vercel production URL to the allowed redirect URLs. Keep the local development URLs if still needed.

## Supabase setup

1. Create a Supabase project and copy its Project URL and publishable key from **Project Settings → API**.
2. Set those values in `.env.local`, then restart the Vite server.
3. Open **SQL Editor** in the Supabase dashboard and run the complete [`supabase-setup.sql`](./supabase-setup.sql) script as the project owner. It creates the schema, constraints, indexes, triggers, RLS policies, checkout/admin RPCs, category rows, Storage bucket and Storage policies. Run it once on a fresh project.
4. Run [`supabase-cancellation-navigation.sql`](./supabase-cancellation-navigation.sql) in the SQL Editor. This is a separate, additive migration: run it once after the base setup. It adds cancellation requests, RLS, transactional request-review RPCs, and safely replaces the admin order-status RPC while preserving direct admin cancellation. It does not reset or delete existing data.
5. Run [`supabase-reviews-setup.sql`](./supabase-reviews-setup.sql) in the SQL Editor. This additive migration creates the review table, RLS policies, eligibility-checked review RPCs, and product rating/count refresh triggers. Run once after the base and cancellation setup scripts.
6. Confirm the `products` bucket exists under **Storage**. The base setup script creates it as public-read, restricts upload/update/delete to administrators, and limits image uploads to JPEG, PNG or WebP up to 5 MB.
7. In **Authentication → URL Configuration**, set the local site URL to `http://localhost:5173` and add it as a redirect URL. Configure email confirmation as desired. When confirmation is enabled, new accounts must confirm their email before signing in.
8. Add products using the administrator dashboard. The database starts without sample products; a newly set-up storefront therefore shows an empty catalogue until an administrator creates products.

The SQL script also creates categories (`Audio`, `Wearables`, `Fashion`, `Computers`, `Home`). Use those category rows when creating products.

## First administrator

1. Run the setup SQL before registering users.
2. Register the account that should become the first administrator in ShopEase and complete email confirmation if enabled.
3. Sign in once so the auth trigger creates the profile, cart and wishlist.
4. In Supabase **SQL Editor** (as project owner), promote that exact account:

```sql
update public.profiles
set role = 'admin'
where email = 'admin@example.com';
```

5. Sign out and sign back in to refresh the profile role. The Admin link and dashboard are available only to profiles with the `admin` role.

The browser cannot change the profile `role` column: client grants allow profile updates only to `full_name` and `phone`. RLS checks the database role for every admin operation. Never promote users through client code or expose the service-role key.

## Workflows to test

### Customer

1. Browse products and try search, category filters and sorting.
2. Register/sign in, save an item to the wishlist, add products to the cart and change quantities.
3. Checkout with delivery details. The `place_order` PostgreSQL RPC uses database prices, locks stock rows, validates availability, writes the order and line snapshots, decrements stock transactionally, and empties the cart. It uses a per-checkout idempotency key to prevent duplicate order creation on retries.
4. Visit **My Orders**, request cancellation for a Processing order with a reason, then verify the request status and any rejection explanation.
5. Verify an order that is Shipped, Delivered or Cancelled has no cancellation request action.
6. Refresh **My Orders** after an administrator approves or rejects the request. Approval cancels the order and restores inventory in the same database transaction; rejection leaves the order and stock unchanged.
7. Refresh the browser and verify auth state and server data are restored from Supabase. Use browser Back/Forward between the catalogue, product details, cart, checkout and orders; catalogue filters are reflected in the URL.
8. Open a purchased product, submit a 1–5 star review, then edit it. Verify the review appears once, the product average/count refresh, and another customer cannot modify it.

### Administrator

1. Promote a confirmed account using the SQL above.
2. Add or edit a product and optionally select an image. Verify its image is stored in the `products` bucket and displays in the storefront.
3. Update stock, deactivate/delete products, review database-backed sales/order/customer metrics and inventory.
4. Change an order tracking status and verify the customer sees the change. Test direct admin cancellation separately; stock is restored only on its first transition to Cancelled.
5. In **Admin → Orders**, approve and reject pending cancellation requests. Rejections require an explanation; verify the customer sees the saved result.
6. Verify an ordinary customer cannot review requests, access Admin functions or upload/delete bucket objects.

The checkout currently creates an order for offline/manual payment; no payment gateway is configured. Backend behavior requires a configured Supabase project and should be tested there with both customer and administrator accounts. A production deployment should also configure email delivery, domain redirects, backup/monitoring, and a real payment provider if needed.

The app uses URL-based client navigation and supports direct route refresh in Vite development. For static production hosting, configure the host to rewrite unknown paths (for example `/products/<id>`, `/orders/<id>`, and `/admin`) to `index.html`; continue to rely on Supabase RLS and RPC authorization for access control.
