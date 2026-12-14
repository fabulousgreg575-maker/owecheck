# Short-Pay Ledger

Matches what an independent auto glass shop billed against what the TPA paid,
flags every short-pay (OEM corrected to NAGS, calibration not paid, deductible
wrong, never paid), totals what is owed, and builds a clean appeal packet per
claim. $129/mo founding plan, 14-day free trial through Whop checkout:
https://whop.com/checkout/plan_Jfq5uCfizpfvP
(product page: https://whop.com/scopework/short-pay-ledger-founding-shop/)

Static site, vanilla HTML/CSS/JS, no build step. Relative paths throughout, so
it works on GitHub Pages under a subpath.

## Files

- `index.html` — landing + free checker + dashboard app in one page.
  Hash routes: `#/` landing, `#/app` dashboard, `#/privacy`, `#/terms`.
- `styles.css` — dark (near-black) + light (paper) themes, toggle remembers
  the choice and respects `prefers-color-scheme`. Acid `#ebf923` is used
  sparingly (primary CTAs, owed values, focus). Onest + IBM Plex Mono.
- `app.js` — CSV parsing and matching **in the browser** (files never leave
  the user's computer), appeal packets, dashboard, auth.
- `config.js` — runtime config (Supabase URL/anon key, Whop checkout URL).

## Run locally

```sh
cd short-pay-ledger
python3 -m http.server 8000
# open http://localhost:8000/
```

Opening `index.html` directly from disk also works for the checker, but a
local server is closer to production (magic-link redirects need http).

## Two modes

### Supabase mode (live config)

`config.js` points at the live Supabase project
(`https://spyhooygmarvlgkfchzk.supabase.co`) with its publishable key
(public by design; RLS in `backend/schema.sql` protects the data).
Sign-in is email magic link (`signInWithOtp`), redirecting back to the
current page URL; the app then routes to `#/app`. Signed-in shops save
checks, short-pays, and appeal status (pending/sent/paid/denied,
deadline, recovered amount, notes) to their own rows only. Saving is
free during the founding trial; payment runs through Whop. The app does
**not** verify Whop membership yet — see `backend/whop-access-note.md`.

**Launch gate:** `backend/schema.sql` must be run in the Supabase SQL
Editor and `backend/rls-test.mjs` must pass with two users before a
paying shop relies on account saving. See `backend/SETUP.md`.

### Local mode (fallback, config empty)

If `SUPABASE_URL` / `SUPABASE_ANON_KEY` in `config.js` are emptied, the app
runs in **local mode**: the dashboard saves checks/appeals to
`localStorage` on that computer, labeled honestly in the UI. The checker
itself always runs in the browser either way; claim files are never
uploaded.

## Schema

```sql
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  created_at timestamptz not null default now()
);

create table public.checks (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  period_label text not null default '',
  billed_total numeric not null default 0,
  due_total numeric not null default 0,
  paid_total numeric not null default 0,
  owed_total numeric not null default 0,
  flagged_count int not null default 0,
  job_count int not null default 0,
  created_at timestamptz not null default now()
);

create table public.short_pays (
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null references public.checks (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete cascade,
  claim_id text not null,
  payer text not null default '',
  billed numeric not null default 0,
  due numeric not null default 0,
  paid numeric not null default 0,
  owed numeric not null default 0,
  reason text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'paid', 'denied')),
  deadline date,
  recovered_amount numeric not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now()
);
```

### Row Level Security (required before shipping the anon key)

Enable RLS on all three tables and allow each owner to touch only their own
rows:

```sql
alter table public.shops enable row level security;
alter table public.checks enable row level security;
alter table public.short_pays enable row level security;

create policy "own shops" on public.shops
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy "own checks" on public.checks
  for all using (
    shop_id in (select id from public.shops where owner_id = auth.uid())
  ) with check (
    shop_id in (select id from public.shops where owner_id = auth.uid())
  );

create policy "own short_pays" on public.short_pays
  for all using (
    shop_id in (select id from public.shops where owner_id = auth.uid())
  ) with check (
    shop_id in (select id from public.shops where owner_id = auth.uid())
  );
```

"Delete my data" in Settings deletes the user's `short_pays`, `checks`, and
`shops` rows (in local mode it clears `localStorage`).

## Checker details

- Two CSVs: billed (`claim_id`, `payer`, `billed`, `deductible`) and paid
  (`claim_id`, `paid`, optional `reason`). Column names are flexible
  (`id`, `amount_billed`, `amount_paid`, etc. all work). Templates download
  from the checker.
- Matched by `claim_id`; duplicate billed rows merge, multiple payments sum.
- `due = billed − deductible`, `owed = max(due − paid, 0)`.
- Reason inference: paid $0 / no payment row → "Never paid"; otherwise the
  reason column is mapped (calibration/ADAS, OEM/NAGS, deductible) or shown
  as-is; no reason → "Short-paid — no reason given".
- Sample data (12 jobs): $11,140 billed, $9,190 due, $6,460 paid,
  $2,730 owed, 7 of 12 flagged.
- Keyboard: `j` / `k` move through the claim list; Enter on a focused row
  opens its appeal packet.

## Deploy

GitHub Pages from `main` branch root:
https://fabulousgreg575-maker.github.io/short-pay-ledger/
(repo: https://github.com/fabulousgreg575-maker/short-pay-ledger).
Supabase Auth Site URL and redirect allow list point at that Pages URL.
Any static host works as a mirror; add its URL to the Auth redirect
allow list before sending magic links from it.
