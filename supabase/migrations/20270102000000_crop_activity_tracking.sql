-- Crop Activity Tracking: records remain in the existing per-shop sync store.
-- The browser sync engine stores cropProfiles and cropActivities as JSON records.
alter table public.records drop constraint if exists records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name = any (array[
  'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales', 'purchases',
  'returns', 'payments', 'expenses', 'dayClosings', 'licences', 'audit', 'devices', 'adjustments',
  'estimates', 'purchaseOrders', 'schemes', 'posChecks', 'posts', 'cashMoves', 'cropProfiles', 'cropActivities'
]));
create index if not exists records_crop_farmer_idx
  on public.records (shop_id, (data ->> 'farmerId'))
  where table_name = 'cropProfiles' and not deleted;
create index if not exists records_crop_activity_idx
  on public.records (shop_id, (data ->> 'cropId'), (data ->> 'date'))
  where table_name = 'cropActivities' and not deleted;
