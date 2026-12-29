-- Orders without payment, from the app before the online store. Replaced by farmer_checkout + farmer_order_pay.
drop function if exists public.farmer_order(text, jsonb, text, text);
