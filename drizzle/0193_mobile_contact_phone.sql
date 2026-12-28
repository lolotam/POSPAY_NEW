-- 037 mobile (T014): the optional tenant-local contact number of a person.
--
-- `contact_phone` is profile data on the tenant user: it is not the global
-- account phone, it is not a credential, and it never grants an authority.
-- Reads and edits go only through authorized in-scope staff management (a live
-- manageUsers permission and branch containment). The column is additive and
-- nullable, so every existing person (including staff without a linked
-- account), session, invite assignment and demo flow stays exactly as it is.
ALTER TABLE public.users ADD COLUMN contact_phone varchar(20);
