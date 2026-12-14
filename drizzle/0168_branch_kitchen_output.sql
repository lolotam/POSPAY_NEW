ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "kitchen_output" text NOT NULL DEFAULT 'kds';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'branches'::regclass AND conname = 'branches_kitchen_output_check'
  ) THEN
    ALTER TABLE "branches" ADD CONSTRAINT "branches_kitchen_output_check"
      CHECK ("kitchen_output" IN ('kds', 'cashier', 'cashier_kds', 'kitchen_pc'));
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "kitchen_orders" ADD COLUMN IF NOT EXISTS "printed_at" timestamptz NULL;
--> statement-breakpoint
ALTER TABLE "kitchen_orders" ADD COLUMN IF NOT EXISTS "printed_by" uuid NULL;
