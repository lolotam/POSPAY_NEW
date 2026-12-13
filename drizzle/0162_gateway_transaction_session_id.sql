-- The session of the payment at the provider.
--
-- UPayments knows a payment by the session it belongs to, and the session
-- exists from the moment the checkout is made: it is the reference the
-- provider can be asked about before any attempt exists, and it survives an
-- attempt that failed. It is never the reference of an attempt: that is the
-- provider reference of the row.
ALTER TABLE gateway_transactions ADD COLUMN provider_session_id varchar(100);
