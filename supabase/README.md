# Supabase (cloud sync)

Project: `agri-shop` (ref `ifkxdgfciesiwkycicmy`, region ap-south-1).

The schema is applied. The app does not use it yet: sync and login come in the next step.

- `shops`: one row per shop; plan / active / trial set only by the platform admin.
- `shop_members`: which login belongs to which shop, with role.
- `records`: every local record as JSON, keyed by shop, table and id; `server_updated_at` drives incremental pulls.

Row-level security limits every row to members of its shop. `is_shop_member` and `is_shop_owner` are security-definer helpers used by the policies; they only report the caller's own membership.

The project may be paused on the free plan. Resume it in the Supabase dashboard before working on sync.

## Role checks (server side)

`records_role_check` (migration `20261205000300_role_checks.sql`) enforces on the server what the app hides from staff and accountants: only the owner can edit or cancel bills, add products or change prices/details, change the shop profile or licences, set opening balances or credit limits, delete payments, or reopen a closed day. Re-sending unchanged data (a sync retry) is always allowed. If the server refuses a change, the app puts back the cloud copy and carries on syncing.
