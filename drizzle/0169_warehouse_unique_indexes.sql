-- One default stock location per company, and a stock location code unique
-- per company whatever its case. The application checked both before writing,
-- which two concurrent requests can pass together.
--
-- No cleanup runs here on purpose: if existing rows break a rule, CREATE UNIQUE
-- INDEX stops with a duplicate-key error naming the rows, and the migration
-- fails. Those rows need a person to decide which one stays.
CREATE UNIQUE INDEX "uq_warehouses_tenant_default" ON "warehouses" USING btree ("tenant_id") WHERE "warehouses"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_warehouses_tenant_code_lower" ON "warehouses" USING btree ("tenant_id",lower("code"));
