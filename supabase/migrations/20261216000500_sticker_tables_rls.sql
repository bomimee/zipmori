-- S21-E: the hearts, sticker and room tables keep row level security on, like every other zipmori_private table
-- (docs/RELEASE.md, applied record for 25~27, 'Finding'). Their app privileges were revoked when they were made and
-- the commands read them as their owner, so nothing an app role can do today changes. With RLS on and no policy, a
-- privilege granted by mistake later still shows no row.
alter table zipmori_private.stickers enable row level security;
alter table zipmori_private.heart_awards enable row level security;
alter table zipmori_private.household_stickers enable row level security;
alter table zipmori_private.room_stickers enable row level security;
