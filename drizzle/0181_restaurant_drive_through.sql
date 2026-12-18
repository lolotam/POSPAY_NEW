-- The drive-through order: the order of the cars, taken at the counter and
-- served at the window. It behaves like a takeaway: no table, no delivery.
--
-- The new value of the enum cannot be used inside the transaction that adds
-- it, so this migration writes no row and compares no value: the orders of
-- the cars are taken after the migration is applied.
ALTER TYPE "public"."order_type" ADD VALUE IF NOT EXISTS 'drive_through';
