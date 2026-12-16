# Marble Stock (web app)

React + Vite. Every screen talks to `src/api.js`, a development mock of the planned API, so no backend is needed yet.

    npm install
    npm run dev          # prints a Local and a Network address
    npm run build

Mock logins: `owner / 111111` (Owner + Admin) and `ravi / 222222` (Sales). Sessions last 12 hours. The 30 sample models, sizes and prices are made up.

## Testing on a phone

1. Phone and computer on the same Wi-Fi. Open the **Network** address (for example http://192.168.1.20:5173) in the phone's browser. Allow Node through the Windows firewall on private networks if asked.
2. Plain http works for everything except the phone's share menu, which needs a secure address. Two ways to get one:
   - **Android with a USB cable:** turn on USB debugging, open `chrome://inspect/#devices` in desktop Chrome, add port forwarding 5173 to localhost:5173, then open `http://localhost:5173` on the phone. Localhost counts as secure.
   - **Any phone:** run `npx cloudflared tunnel --url http://localhost:5173` (or any similar tunnel) and open the https address it prints.

## What is in

Login, stock list (search, category and availability filters that combine, one scrolling grid that remembers your place, select), a working Add stock sheet (pick a model, choose how many pieces), fixed-shape photo previews with a full-shape viewer, model page (photo strip, pieces, status, made-to-order switch for Owner/Admin, add stock), new model with phone camera or gallery photos (shrunk to 2000 px on the phone, kept on this device), share basket (labels, 10-image limit, editable message, main photos sent through the share menu).

Also in: a top bar on every screen showing who is signed in and their role, a bottom bar (Stock, Share, Menu), a Menu with the account and sign out, Owner/Admin tools (activity log, new model, edit price, hide or show a model), Admin tools (users, roles, PIN reset, disable), and a back-to-top button with a progress ring.

Owner/Admin users can open **Menu → Manage models** to search existing models, including hidden ones, and select one to edit details or add/remove product photos. Whole-model deletion removes its stock and photos after a 20-second Undo period; model-management changes also show an Undo option. Activity history is retained.

## Production images and database

Product images are stored in the public Supabase Storage bucket `product-images`; PostgreSQL stores image URLs and dimensions, not new image bytes. Create this bucket in Supabase Storage and mark it **Public**. Public bucket URLs are intentionally accessible without signing in, so only use this bucket for public product photography. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET` in the server/Vercel environment. Keep the service-role key server-side and never expose it as a `VITE_` variable.

On Vercel, configure `DATABASE_URL` with the Supabase **Transaction Pooler** connection string (port `6543`). The Node `pg.Pool` is limited to one connection per serverless instance. Local development may continue using a direct/local PostgreSQL URL.

Existing PostgreSQL photos are retained until explicitly cleared. After setting the Storage environment variables and applying the schema, inspect the live byte totals with `npm run photos:report`, migrate and verify public objects with `npm run photos:migrate`, then clear legacy `BYTEA` values only after reviewing the report with `npm run photos:clear-legacy`. The last command refuses to proceed if any photo lacks both public URLs. Each step connects to the configured database; run it against the intended database only.

The authenticated `/api/models` endpoint is marked `private, no-store` because its response includes role-dependent and stock information. Do not enable shared Vercel edge caching for this route.

Users you add are kept in the browser (`stock.users`). Clear the site data to reset them.

## Not in yet

Saved-offline use, activity log screen, users screen, installable icons, real server calls, photo reordering.
