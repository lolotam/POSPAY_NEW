-- D6 PR 3c-ii: the payment method of an online payment.
--
-- A payment that the customer made on the hosted page of a provider is
-- recorded with its own method, so the reports and the reconciliation of the
-- payments tell it apart from a payment that was taken at the counter.
--
-- The value is added in a migration of its own: PostgreSQL needs the new
-- value of an enum to be committed before it may be used, and the value is
-- not used anywhere in this migration.
ALTER TYPE "public"."payment_method" ADD VALUE 'online';
