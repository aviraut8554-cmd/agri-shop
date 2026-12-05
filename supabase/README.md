# Supabase (cloud sync)

Project: `agri-shop` (ref `ifkxdgfciesiwkycicmy`, region ap-south-1).

The schema is applied. The app does not use it yet: sync and login come in the next step.

- `shops`: one row per shop; plan / active / trial set only by the platform admin.
- `shop_members`: which login belongs to which shop, with role.
- `records`: every local record as JSON, keyed by shop, table and id; `server_updated_at` drives incremental pulls.

Row-level security limits every row to members of its shop. `is_shop_member` and `is_shop_owner` are security-definer helpers used by the policies; they only report the caller's own membership.

The project may be paused on the free plan. Resume it in the Supabase dashboard before working on sync.
