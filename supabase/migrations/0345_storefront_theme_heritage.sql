-- A sixth storefront theme: "heritage" — an old Levantine house (parchment,
-- coffee brown, brass gold, Ruqaa headings, arched frames). Same contract as
-- 0168: a theme only sets defaults; accent_color / storefront_layout still win.

alter table public.stores
  drop constraint if exists stores_storefront_theme_check;

alter table public.stores
  add constraint stores_storefront_theme_check
  check (storefront_theme in ('classic', 'minimal', 'warm', 'bold', 'luxe', 'heritage'));
