CREATE TABLE "service_deposit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inserted_xact" text DEFAULT pg_current_xact_id()::text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deposit_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"actor_id" uuid,
	"approver_id" uuid,
	"pos_opening_entry_id" uuid,
	"gateway_transaction_id" uuid,
	"refund_id" uuid,
	"source_event_id" uuid,
	"sale_id" uuid,
	"credit_transaction_id" uuid,
	"advance_account_id" uuid,
	"tender_account_id" uuid,
	"from_branch_id" uuid,
	"to_branch_id" uuid,
	"kind" text NOT NULL,
	"actor_kind" text NOT NULL,
	"reason" text,
	"method" text,
	"posting_state" text NOT NULL,
	"reference" text,
	"transfer_reference" text,
	"sequence" integer NOT NULL,
	"amount" numeric(14, 3) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"salon_wamd_mobile_snapshot" varchar(16),
	"approval_evidence" jsonb,
	CONSTRAINT "service_deposit_events_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_deposit_events_source_key" UNIQUE("tenant_id","deposit_id","id"),
	CONSTRAINT "service_deposit_events_operation_key" UNIQUE NULLS NOT DISTINCT("tenant_id","deposit_id","operation_id","kind","source_event_id"),
	CONSTRAINT "service_deposit_events_timestamps" CHECK (isfinite(created_at)),
	CONSTRAINT "service_deposit_event_amount" CHECK (sequence > 0 AND isfinite(occurred_at) AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
    AND ((kind IN ('collect', 'adjust_in', 'apply', 'unapply', 'refund', 'credit') AND amount > 0 AND amount < 'Infinity'::numeric)
      OR (kind IN ('move', 'waive', 'decision', 'approve') AND amount = 0))),
	CONSTRAINT "service_deposit_event_actor" CHECK ((actor_kind = 'staff' AND actor_id IS NOT NULL) OR
    (actor_kind = 'gateway' AND method IS NOT DISTINCT FROM 'online')),
	CONSTRAINT "service_deposit_event_move" CHECK ((kind = 'move' AND from_branch_id IS NOT NULL AND to_branch_id IS NOT NULL
    AND from_branch_id <> to_branch_id) OR (kind <> 'move' AND from_branch_id IS NULL AND to_branch_id IS NULL)),
	CONSTRAINT "service_deposit_event_approval" CHECK (
    (kind NOT IN ('waive', 'approve', 'adjust_in') OR
      (approver_id IS NOT NULL AND COALESCE(btrim(reason), '') <> ''))
    AND (kind <> 'adjust_in' OR source_event_id IS NOT NULL)
    AND ((kind IN ('approve', 'waive') AND approval_evidence IS NOT NULL AND jsonb_typeof(approval_evidence) = 'object')
      OR (kind NOT IN ('approve', 'waive') AND approval_evidence IS NULL))),
	CONSTRAINT "service_deposit_event_posting" CHECK (posting_state IN ('posted', 'disabled', 'not_applicable')
    AND (posting_state <> 'posted' OR advance_account_id IS NOT NULL)
    AND ((kind IN ('apply', 'unapply', 'refund', 'credit')) = (source_event_id IS NOT NULL) OR (kind IN ('adjust_in', 'waive') OR (kind = 'decision' AND approver_id IS NOT NULL)))
    AND ((kind = 'apply') = (sale_id IS NOT NULL))
    AND ((kind = 'refund') = (refund_id IS NOT NULL))
    AND ((kind = 'credit') = (credit_transaction_id IS NOT NULL))),
	CONSTRAINT "service_deposit_event_method" CHECK (
    ((kind IN ('collect', 'adjust_in') AND COALESCE(method, '') IN ('cash', 'card', 'knet', 'online', 'wamd', 'bank_transfer'))
      OR (kind = 'refund' AND COALESCE(method, '') IN ('cash', 'wamd', 'bank_transfer'))
      OR (kind NOT IN ('collect', 'adjust_in', 'refund') AND method IS NULL))
    AND (COALESCE(method IN ('cash', 'card', 'knet'), false) = (pos_opening_entry_id IS NOT NULL))
    AND ((method IS NOT DISTINCT FROM 'online') = (gateway_transaction_id IS NOT NULL))
    AND (method IS NULL OR method NOT IN ('wamd', 'bank_transfer') OR tender_account_id IS NOT NULL)),
	CONSTRAINT "service_deposit_transfer_evidence" CHECK (
    (method IS DISTINCT FROM 'wamd' OR currency = 'KWD')
    AND ((method IS NOT DISTINCT FROM 'wamd' AND kind IN ('collect', 'adjust_in')
        AND COALESCE(salon_wamd_mobile_snapshot, '') ~ '^[+]965[0-9]{8}$')
      OR ((method IS DISTINCT FROM 'wamd' OR kind NOT IN ('collect', 'adjust_in')) AND salon_wamd_mobile_snapshot IS NULL))
    AND ((COALESCE(method IN ('wamd', 'bank_transfer'), false) AND transfer_reference IS NOT NULL
        AND transfer_reference = btrim(transfer_reference) AND transfer_reference <> '')
      OR ((method IS NULL OR method NOT IN ('wamd', 'bank_transfer')) AND transfer_reference IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "service_deposit_refund_instructions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"deposit_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"selected_by" uuid NOT NULL,
	"bank_account_id" uuid,
	"method" text NOT NULL,
	"destination" text,
	"state" text DEFAULT 'selected' NOT NULL,
	"evidence" text,
	"version" integer DEFAULT 2 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_deposit_instruction_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_deposit_instruction_refund_key" UNIQUE("tenant_id","refund_id"),
	CONSTRAINT "deposit_instruction_method" CHECK (
    (method = 'cash' AND destination IS NULL AND bank_account_id IS NULL)
    OR (method = 'credit' AND destination IS NULL AND bank_account_id IS NULL)
    OR (method IN ('wamd', 'bank_transfer') AND COALESCE(btrim(destination), '') <> '' AND bank_account_id IS NOT NULL)),
	CONSTRAINT "deposit_instruction_state" CHECK (
    state IN ('selected', 'uncertain', 'confirmed', 'rejected') AND version >= 2
    AND isfinite(created_at) AND isfinite(updated_at)
    AND (state = 'selected' OR COALESCE(btrim(evidence), '') <> ''))
);
--> statement-breakpoint
CREATE TABLE "service_deposit_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inserted_xact" text DEFAULT pg_current_xact_id()::text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deposit_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"replaces_refund_id" uuid,
	"branch_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"selected_by" uuid,
	"bank_account_id" uuid,
	"approved_by" uuid,
	"confirmed_by" uuid,
	"purpose" text NOT NULL,
	"state" text NOT NULL,
	"checkout_method" text,
	"requested_method" text,
	"actual_method" text,
	"reason" text,
	"payout_reference" text,
	"destination_mobile_ref" text,
	"destination_iban_ref" text,
	"transfer_reference" text,
	"selected_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"amount" numeric(14, 3) NOT NULL,
	"currency" varchar(3) NOT NULL,
	CONSTRAINT "service_deposit_refunds_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_deposit_refunds_target_key" UNIQUE("tenant_id","deposit_id","id"),
	CONSTRAINT "service_deposit_refunds_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND version > 0),
	CONSTRAINT "service_deposit_refund_state" CHECK (
    purpose IN ('cancel', 'no_show', 'excess', 'adjustment', 'return') AND amount > 0 AND amount < 'Infinity'::numeric AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
    AND (purpose <> 'adjustment' OR (approved_by IS NOT NULL AND COALESCE(btrim(reason), '') <> ''))
    AND ((state = 'due' AND selected_by IS NULL AND selected_at IS NULL AND requested_method IS NULL)
      OR (state IN ('selected', 'uncertain', 'confirmed', 'rejected') AND selected_by IS NOT NULL
        AND selected_at IS NOT NULL AND isfinite(selected_at) AND requested_method IS NOT NULL))
    AND ((state = 'confirmed' AND actual_method IS NOT NULL AND actual_method = requested_method
        AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND isfinite(confirmed_at)
        AND COALESCE(btrim(payout_reference), '') <> '' AND payout_reference = btrim(payout_reference))
      OR (state <> 'confirmed' AND actual_method IS NULL AND confirmed_by IS NULL AND confirmed_at IS NULL
        AND payout_reference IS NULL))
    AND (state <> 'rejected' OR COALESCE(btrim(reason), '') <> '')),
	CONSTRAINT "service_deposit_refund_method" CHECK (
    (requested_method IS NULL OR requested_method IN ('cash', 'wamd', 'bank_transfer', 'credit'))
    AND (actual_method IS NULL OR actual_method IN ('cash', 'wamd', 'bank_transfer', 'credit'))
    AND ((purpose = 'excess' AND COALESCE(checkout_method, '') IN ('cash', 'wamd', 'bank_transfer')
        AND (requested_method IS NULL OR requested_method = checkout_method))
      OR (purpose <> 'excess' AND checkout_method IS NULL))
    AND (currency = 'KWD' OR (requested_method IS DISTINCT FROM 'wamd' AND checkout_method IS DISTINCT FROM 'wamd'))
    AND (COALESCE(requested_method IN ('wamd', 'bank_transfer'), false) = (bank_account_id IS NOT NULL))),
	CONSTRAINT "service_deposit_refund_evidence" CHECK (
    ((requested_method IS NOT DISTINCT FROM 'wamd' AND COALESCE(btrim(destination_mobile_ref), '') <> ''
        AND destination_iban_ref IS NULL)
      OR (requested_method IS NOT DISTINCT FROM 'bank_transfer' AND COALESCE(btrim(destination_iban_ref), '') <> ''
        AND destination_mobile_ref IS NULL)
      OR ((requested_method IS NULL OR requested_method IN ('cash', 'credit')) AND destination_mobile_ref IS NULL
        AND destination_iban_ref IS NULL))
    AND ((state = 'confirmed' AND actual_method IN ('wamd', 'bank_transfer')
        AND COALESCE(btrim(transfer_reference), '') <> '' AND transfer_reference = btrim(transfer_reference))
      OR ((state <> 'confirmed' OR actual_method IN ('cash', 'credit')) AND transfer_reference IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "service_deposit_work" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"operation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"waitlist_id" uuid,
	"gateway_transaction_id" uuid,
	"kind" text NOT NULL,
	"recipient_key" text,
	"locale" text,
	"state" text NOT NULL,
	"provider_message_id" text,
	"result_code" text,
	"available_at" timestamp with time zone NOT NULL,
	"locked_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "service_deposit_work_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_deposit_work_operation_key" UNIQUE NULLS NOT DISTINCT("tenant_id","operation_id","kind","recipient_key"),
	CONSTRAINT "service_deposit_work_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND version > 0),
	CONSTRAINT "service_deposit_work_target" CHECK (
    ((kind = 'link_create' AND gateway_transaction_id IS NOT NULL AND waitlist_id IS NULL
        AND recipient_key IS NULL AND locale IS NULL)
      OR (kind IN ('sms', 'email') AND ((gateway_transaction_id IS NULL) <> (waitlist_id IS NULL))
        AND COALESCE(btrim(recipient_key), '') <> '' AND COALESCE(locale, '') IN ('ar', 'en')))),
	CONSTRAINT "service_deposit_work_state" CHECK (attempts >= 0 AND isfinite(available_at)
    AND ((state = 'processing' AND locked_until IS NOT NULL AND isfinite(locked_until))
      OR (state IN ('pending', 'sent', 'failed', 'unknown', 'cancelled') AND locked_until IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "service_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"appointment_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"collecting_branch_id" uuid,
	"earned_branch_id" uuid,
	"sale_id" uuid,
	"created_by" uuid NOT NULL,
	"quote_lines" jsonb NOT NULL,
	"quoted_total" numeric(14, 3) NOT NULL,
	"agreed_amount" numeric(14, 3) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"state" text NOT NULL,
	"collected" numeric(14, 3) DEFAULT '0' NOT NULL,
	"applied" numeric(14, 3) DEFAULT '0' NOT NULL,
	"refunded" numeric(14, 3) DEFAULT '0' NOT NULL,
	"credited" numeric(14, 3) DEFAULT '0' NOT NULL,
	"refund_reserved" numeric(14, 3) DEFAULT '0' NOT NULL,
	CONSTRAINT "service_deposits_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_deposits_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND version > 0),
	CONSTRAINT "service_deposits_quote" CHECK (jsonb_typeof(quote_lines) = 'array' AND agreed_amount BETWEEN 0 AND quoted_total
    AND quoted_total < 'Infinity'::numeric AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')),
	CONSTRAINT "service_deposits_totals" CHECK ((collected >= 0 AND collected < 'Infinity'::numeric)
    AND (applied >= 0 AND applied < 'Infinity'::numeric)
    AND (refunded >= 0 AND refunded < 'Infinity'::numeric)
    AND (credited >= 0 AND credited < 'Infinity'::numeric)
    AND (refund_reserved >= 0 AND refund_reserved < 'Infinity'::numeric)),
	CONSTRAINT "service_deposits_liability_cap" CHECK (applied + refunded + credited + refund_reserved <= collected),
	CONSTRAINT "service_deposits_application" CHECK ((sale_id IS NULL) = (earned_branch_id IS NULL) AND (applied = 0 OR sale_id IS NOT NULL)),
	CONSTRAINT "service_deposits_state" CHECK (
    (state = 'zero' AND collected = 0 AND collecting_branch_id IS NULL)
    OR (state IN ('awaiting', 'link_pending', 'unpaid_closed') AND agreed_amount > 0 AND collected = 0 AND collecting_branch_id IS NULL)
    OR (collected > 0 AND collecting_branch_id IS NOT NULL AND (
      (state IN ('held', 'decision_due') AND collected > applied + refunded + credited + refund_reserved)
      OR state = 'refund_due'
      OR (state = 'settled' AND refund_reserved = 0)
    )))
);
--> statement-breakpoint
CREATE TABLE "service_waitlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"customer_id" uuid,
	"created_by" uuid NOT NULL,
	"appointment_id" uuid,
	"contact_name" text,
	"phone" text,
	"email" text,
	"identity_key" text NOT NULL,
	"state" text NOT NULL,
	"preferred_date" date NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_waitlist_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_waitlist_entries_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND version > 0),
	CONSTRAINT "service_waitlist_identity" CHECK (btrim(identity_key) <> '' AND (customer_id IS NOT NULL
    OR COALESCE(btrim(phone), '') <> '' OR COALESCE(btrim(email), '') <> '')),
	CONSTRAINT "service_waitlist_state" CHECK (state IN ('waiting', 'booked', 'withdrawn') AND ((state = 'booked') = (appointment_id IS NOT NULL))),
	CONSTRAINT "service_waitlist_schedule" CHECK (isfinite(joined_at) AND isfinite(preferred_date))
);
--> statement-breakpoint
ALTER TABLE "gateway_transactions" DROP CONSTRAINT "gateway_transactions_scope_shape_check";--> statement-breakpoint
ALTER TABLE "service_appointment_events" DROP CONSTRAINT "service_appointment_events_kind";--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "deposit_id" uuid;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "deposit_branch_id" uuid;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "deposit_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "deposit_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "deposit_close_reason" text;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "provider_transaction_id" text;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD COLUMN "provider_order_id" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "salon_wamd_mobile" varchar(16);--> statement-breakpoint
ALTER TABLE "customer_credit_transactions" ADD CONSTRAINT "customer_credit_transactions_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_deposit_target_key" UNIQUE("tenant_id","deposit_id","id");--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "service_deposit_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_deposit_id_fk" FOREIGN KEY ("tenant_id","deposit_id") REFERENCES "public"."service_deposits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_actor_id_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_approver_id_fk" FOREIGN KEY ("tenant_id","approver_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_sale_id_fk" FOREIGN KEY ("tenant_id","sale_id") REFERENCES "public"."sales"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_credit_transaction_id_fk" FOREIGN KEY ("tenant_id","credit_transaction_id") REFERENCES "public"."customer_credit_transactions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_advance_account_id_fk" FOREIGN KEY ("tenant_id","advance_account_id") REFERENCES "public"."chart_of_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_tender_account_id_fk" FOREIGN KEY ("tenant_id","tender_account_id") REFERENCES "public"."chart_of_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_from_branch_id_fk" FOREIGN KEY ("tenant_id","from_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_to_branch_id_fk" FOREIGN KEY ("tenant_id","to_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_shift_fk" FOREIGN KEY ("tenant_id","branch_id","pos_opening_entry_id") REFERENCES "public"."pos_opening_entries"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_gateway_fk" FOREIGN KEY ("tenant_id","deposit_id","gateway_transaction_id") REFERENCES "public"."gateway_transactions"("tenant_id","deposit_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_refund_fk" FOREIGN KEY ("tenant_id","deposit_id","refund_id") REFERENCES "public"."service_deposit_refunds"("tenant_id","deposit_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_events" ADD CONSTRAINT "deposit_events_source_fk" FOREIGN KEY ("tenant_id","deposit_id","source_event_id") REFERENCES "public"."service_deposit_events"("tenant_id","deposit_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refund_instructions" ADD CONSTRAINT "service_deposit_refund_instructions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refund_instructions" ADD CONSTRAINT "deposit_instruction_refund_fk" FOREIGN KEY ("tenant_id","deposit_id","refund_id") REFERENCES "public"."service_deposit_refunds"("tenant_id","deposit_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refund_instructions" ADD CONSTRAINT "deposit_instruction_select_actor_fk" FOREIGN KEY ("tenant_id","selected_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refund_instructions" ADD CONSTRAINT "deposit_instruction_account_fk" FOREIGN KEY ("tenant_id","bank_account_id") REFERENCES "public"."chart_of_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refund_instructions" ADD CONSTRAINT "deposit_instruction_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "service_deposit_refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_deposit_id_fk" FOREIGN KEY ("tenant_id","deposit_id") REFERENCES "public"."service_deposits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_selected_by_fk" FOREIGN KEY ("tenant_id","selected_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_bank_account_id_fk" FOREIGN KEY ("tenant_id","bank_account_id") REFERENCES "public"."chart_of_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_approved_by_fk" FOREIGN KEY ("tenant_id","approved_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_refunds" ADD CONSTRAINT "deposit_refunds_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_work" ADD CONSTRAINT "service_deposit_work_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_work" ADD CONSTRAINT "deposit_work_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_work" ADD CONSTRAINT "deposit_work_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_work" ADD CONSTRAINT "deposit_work_waitlist_id_fk" FOREIGN KEY ("tenant_id","waitlist_id") REFERENCES "public"."service_waitlist_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposit_work" ADD CONSTRAINT "deposit_work_gateway_transaction_id_fk" FOREIGN KEY ("tenant_id","gateway_transaction_id") REFERENCES "public"."gateway_transactions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_appointment_id_fk" FOREIGN KEY ("tenant_id","appointment_id") REFERENCES "public"."service_appointments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_customer_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_collecting_branch_id_fk" FOREIGN KEY ("tenant_id","collecting_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_earned_branch_id_fk" FOREIGN KEY ("tenant_id","earned_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_sale_id_fk" FOREIGN KEY ("tenant_id","sale_id") REFERENCES "public"."sales"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_deposits" ADD CONSTRAINT "service_deposits_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "service_waitlist_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "deposit_waitlist_branch_id_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "deposit_waitlist_item_id_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "deposit_waitlist_customer_id_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "deposit_waitlist_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_waitlist_entries" ADD CONSTRAINT "deposit_waitlist_appointment_id_fk" FOREIGN KEY ("tenant_id","appointment_id") REFERENCES "public"."service_appointments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_sequence_key" ON "service_deposit_events" USING btree ("tenant_id","deposit_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_initial_key" ON "service_deposit_events" USING btree ("tenant_id","deposit_id") WHERE kind = 'collect';--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_gateway_key" ON "service_deposit_events" USING btree ("tenant_id","gateway_transaction_id") WHERE gateway_transaction_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_refund_key" ON "service_deposit_events" USING btree ("tenant_id","refund_id","source_event_id") WHERE kind = 'refund' AND source_event_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_refund_null_source_key" ON "service_deposit_events" USING btree ("tenant_id","refund_id") WHERE kind = 'refund' AND source_event_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_cash_voucher_key" ON "service_deposit_events" USING btree ("tenant_id","branch_id","reference","source_event_id") WHERE kind = 'refund' AND method = 'cash' AND source_event_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_cash_voucher_null_source_key" ON "service_deposit_events" USING btree ("tenant_id","branch_id","reference") WHERE kind = 'refund' AND method = 'cash' AND source_event_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_credit_key" ON "service_deposit_events" USING btree ("tenant_id","credit_transaction_id","source_event_id") WHERE credit_transaction_id IS NOT NULL AND source_event_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_credit_null_source_key" ON "service_deposit_events" USING btree ("tenant_id","credit_transaction_id") WHERE credit_transaction_id IS NOT NULL AND source_event_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_apply_key" ON "service_deposit_events" USING btree ("tenant_id","sale_id","source_event_id") WHERE kind = 'apply';--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_approval_key" ON "service_deposit_events" USING btree ("tenant_id","source_event_id") WHERE (kind = ANY (ARRAY['adjust_in', 'waive']) OR (kind = 'decision' AND approver_id IS NOT NULL));--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_transfer_key" ON "service_deposit_events" USING btree ("tenant_id","tender_account_id",(CASE WHEN kind = 'refund' THEN 'out' ELSE 'in' END),lower(btrim(transfer_reference))) WHERE transfer_reference IS NOT NULL AND kind <> 'refund';--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_event_refund_transfer_key" ON "service_deposit_events" USING btree ("tenant_id","tender_account_id",lower(btrim(transfer_reference)),"source_event_id") WHERE kind = 'refund' AND transfer_reference IS NOT NULL;--> statement-breakpoint
CREATE INDEX "service_deposit_event_branch_idx" ON "service_deposit_events" USING btree ("tenant_id","branch_id","occurred_at");--> statement-breakpoint
CREATE INDEX "service_deposit_event_shift_idx" ON "service_deposit_events" USING btree ("tenant_id","pos_opening_entry_id","method") WHERE pos_opening_entry_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_refund_open_key" ON "service_deposit_refund_instructions" USING btree ("tenant_id","deposit_id") WHERE state = ANY (ARRAY['selected', 'uncertain']);--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_instruction_transfer_key" ON "service_deposit_refund_instructions" USING btree ("tenant_id","bank_account_id",lower(btrim(evidence))) WHERE state = 'confirmed' AND method = ANY (ARRAY['wamd', 'bank_transfer']);--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_instruction_cash_voucher_key" ON "service_deposit_refund_instructions" USING btree ("tenant_id","branch_id","evidence") WHERE state = 'confirmed' AND method = 'cash';--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_refund_operation_key" ON "service_deposit_refunds" USING btree ("tenant_id","deposit_id","operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_refund_replacement_key" ON "service_deposit_refunds" USING btree ("tenant_id","replaces_refund_id") WHERE replaces_refund_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposit_refund_cash_voucher_key" ON "service_deposit_refunds" USING btree ("tenant_id","branch_id","payout_reference") WHERE actual_method = 'cash';--> statement-breakpoint
CREATE INDEX "service_deposit_work_due_idx" ON "service_deposit_work" USING btree ("tenant_id","state","available_at");--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposits_appointment_key" ON "service_deposits" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_deposits_sale_key" ON "service_deposits" USING btree ("tenant_id","sale_id") WHERE sale_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "service_deposits_customer_idx" ON "service_deposits" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_waitlist_active_key" ON "service_waitlist_entries" USING btree ("tenant_id","identity_key","item_id","preferred_date") WHERE state = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "service_waitlist_appointment_key" ON "service_waitlist_entries" USING btree ("tenant_id","appointment_id") WHERE appointment_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "service_waitlist_waiting_idx" ON "service_waitlist_entries" USING btree ("tenant_id","branch_id","preferred_date","joined_at","id") WHERE state = 'waiting';--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_deposit_fk" FOREIGN KEY ("tenant_id","deposit_id") REFERENCES "public"."service_deposits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_deposit_branch_fk" FOREIGN KEY ("tenant_id","deposit_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_transactions_pending_deposit_key" ON "gateway_transactions" USING btree ("tenant_id","deposit_id") WHERE deposit_id IS NOT NULL AND status = 'pending'::gateway_transaction_status;--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_transactions_provider_transaction_key" ON "gateway_transactions" USING btree ("connection_id","provider","provider_transaction_id") WHERE provider_transaction_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "gateway_transactions_deposit_idx" ON "gateway_transactions" USING btree ("tenant_id","deposit_id") WHERE deposit_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "gateway_transactions_deposit_expiry_idx" ON "gateway_transactions" USING btree ("tenant_id","deposit_expires_at") WHERE deposit_id IS NOT NULL AND status = 'pending'::gateway_transaction_status;--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_provider_identity" CHECK (
    (provider_transaction_id IS NULL OR btrim(provider_transaction_id) <> '')
    AND (provider_order_id IS NULL OR btrim(provider_order_id) <> ''));--> statement-breakpoint
ALTER TABLE "gateway_transactions" ADD CONSTRAINT "gateway_transactions_scope_shape_check" CHECK ((deposit_id IS NULL AND deposit_branch_id IS NULL AND deposit_expires_at IS NULL
        AND deposit_closed_at IS NULL AND deposit_close_reason IS NULL AND (
      (owner_scope = 'platform' AND account_id IS NOT NULL AND period_months IS NOT NULL AND sale_id IS NULL AND payment_id IS NULL)
      OR (owner_scope = 'tenant' AND sale_id IS NOT NULL AND account_id IS NULL AND subscription_id IS NULL AND pending_company_id IS NULL)
    )) OR (owner_scope = 'tenant' AND deposit_id IS NOT NULL AND deposit_branch_id IS NOT NULL
      AND sale_id IS NULL AND payment_id IS NULL AND period_months IS NULL
      AND account_id IS NULL AND subscription_id IS NULL AND pending_company_id IS NULL
      AND amount > 0 AND amount < 'Infinity'::numeric
      AND deposit_expires_at IS NOT NULL AND isfinite(deposit_expires_at) AND deposit_expires_at > created_at
      AND ((deposit_closed_at IS NULL AND deposit_close_reason IS NULL)
        OR (deposit_closed_at IS NOT NULL AND isfinite(deposit_closed_at) AND deposit_closed_at >= created_at
          AND COALESCE(btrim(deposit_close_reason), '') <> '' AND status <> 'pending'))
      AND (status <> 'success' OR (provider_transaction_id IS NOT NULL AND succeeded_at IS NOT NULL AND isfinite(succeeded_at)))
    ));--> statement-breakpoint
ALTER TABLE "service_appointment_events" ADD CONSTRAINT "service_appointment_events_kind" CHECK ((kind = 'created' AND status = 'scheduled')
    OR (kind = 'moved' AND status IN ('scheduled', 'confirmed'))
    OR (kind IN ('confirmed', 'arrived', 'completed', 'cancelled', 'no_show') AND kind = status::text));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_salon_wamd_mobile_check" CHECK (salon_wamd_mobile IS NULL
    OR (country = 'KW' AND currency = 'KWD' AND salon_wamd_mobile ~ '^[+]965[0-9]{8}$'));
--> statement-breakpoint
ALTER TABLE public.service_waitlist_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_waitlist_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_waitlist_entries FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_waitlist_entries FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state, updated_at, version) ON TABLE public.service_waitlist_entries TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_deposits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_deposits FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_deposits FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_deposits FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state, collected, collecting_branch_id, updated_at, version) ON TABLE public.service_deposits TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_deposit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_deposit_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_deposit_events FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_deposit_events FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.service_deposit_events TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_deposit_refunds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_deposit_refunds FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_deposit_refunds FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_deposit_refunds FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.service_deposit_refunds TO app_user;
--> statement-breakpoint
ALTER TABLE public.service_deposit_work ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_deposit_work FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_deposit_work FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_deposit_work FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state, available_at, locked_until, attempts, provider_message_id, result_code, updated_at, version) ON TABLE public.service_deposit_work TO app_user;
--> statement-breakpoint
CREATE FUNCTION public.guard_service_deposit_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  facts record;
  application record;
BEGIN
  -- A deposit is CREATED empty: the row is born in one of the states that carry no
  -- money, with every counter at zero and without a branch. The money of a deposit
  -- only ever appears through the events of the transaction that collects it, so an
  -- insert that claims money is refused here (P4012), whatever the role of the
  -- writer is.
  IF TG_OP = 'INSERT' THEN
    IF NOT (
      (NEW.state IN ('zero', 'awaiting', 'link_pending', 'unpaid_closed')
        AND NEW.collected = 0 AND NEW.applied = 0 AND NEW.refunded = 0 AND NEW.credited = 0
        AND NEW.refund_reserved = 0 AND NEW.collecting_branch_id IS NULL
        AND NEW.earned_branch_id IS NULL AND NEW.sale_id IS NULL)
      OR EXISTS (
        SELECT 1 FROM public.service_deposit_events AS receipt
        WHERE receipt.tenant_id = NEW.tenant_id AND receipt.deposit_id = NEW.id
          AND receipt.kind = 'collect' AND receipt.inserted_xact = pg_current_xact_id()::text
          AND receipt.amount = NEW.collected AND receipt.branch_id = NEW.collecting_branch_id
          AND NEW.state = 'held')
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P4012', MESSAGE = 'SERVICE_DEPOSIT_CREATION_INVALID';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.collecting_branch_id IS NOT NULL AND NEW.collecting_branch_id IS DISTINCT FROM OLD.collecting_branch_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P4014', MESSAGE = 'SERVICE_DEPOSIT_COLLECTING_BRANCH_IMMUTABLE';
  END IF;
  IF NEW.state <> OLD.state AND NOT (CASE OLD.state
    WHEN 'awaiting' THEN NEW.state IN ('zero', 'link_pending', 'unpaid_closed', 'held')
    WHEN 'link_pending' THEN NEW.state IN ('zero', 'awaiting', 'unpaid_closed', 'held')
    WHEN 'held' THEN NEW.state IN ('decision_due', 'refund_due', 'settled')
    WHEN 'decision_due' THEN NEW.state IN ('refund_due', 'settled')
    -- Station 4.11 (Carbon round 4, finding 2): a deposit that was applied on
    -- a sale never goes back to 'held': the money of the customer is owed to
    -- the customer, and the appointment was consumed by the sale. Only a
    -- deposit that never touched a sale may wait for the staff again.
    -- Station 4.11 (review): a partial refund that is settled after the visit
    -- was marked no_show leaves the money of the customer waiting for the
    -- no-show decision, not held again by the staff.
    WHEN 'refund_due' THEN (NEW.state = 'settled' OR (NEW.state = 'held' AND OLD.sale_id IS NULL)
      OR (NEW.state = 'decision_due' AND OLD.sale_id IS NULL AND EXISTS (
        SELECT 1 FROM public.service_appointments AS appointment
        WHERE appointment.tenant_id = NEW.tenant_id AND appointment.id = NEW.appointment_id
          AND appointment.status = 'no_show')))
    WHEN 'settled' THEN NEW.state IN ('refund_due')
    ELSE false
  END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4011', MESSAGE = 'SERVICE_DEPOSIT_STATE_TRANSITION_INVALID';
  END IF;

  SELECT
    COALESCE(sum(amount) FILTER (WHERE kind IN ('collect', 'adjust_in')), 0) AS collected,
    COALESCE(sum(amount) FILTER (WHERE kind IN ('collect', 'adjust_in')
      AND inserted_xact = pg_current_xact_id()::text), 0) AS received_in_xact,
    count(*) FILTER (WHERE kind = 'collect' AND branch_id = NEW.collecting_branch_id
      AND inserted_xact = pg_current_xact_id()::text) AS branch_receipts,
    COALESCE(sum(amount) FILTER (WHERE kind = 'apply'), 0)
      - COALESCE(sum(amount) FILTER (WHERE kind = 'unapply'), 0) AS applied,
    COALESCE(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS refunded,
    COALESCE(sum(amount) FILTER (WHERE kind = 'credit'), 0) AS credited,
    count(*) FILTER (WHERE kind = 'waive') AS waivers,
    count(*) FILTER (WHERE currency <> NEW.currency) AS mismatches,
    COALESCE((
      SELECT sum(request.amount)
      FROM public.service_deposit_refunds AS request
      LEFT JOIN public.service_deposit_refund_instructions AS instruction
        ON instruction.tenant_id = request.tenant_id AND instruction.refund_id = request.id
      WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.id
        AND request.state = 'due'
        AND (instruction.id IS NULL OR instruction.state IN ('selected', 'uncertain'))
        AND NOT EXISTS (
          SELECT 1 FROM public.service_deposit_events AS payout
          WHERE payout.tenant_id = request.tenant_id AND payout.refund_id = request.id
            AND payout.kind = 'refund')
    ), 0) AS open_reserved
  INTO facts
  FROM public.service_deposit_events
  WHERE tenant_id = NEW.tenant_id AND deposit_id = NEW.id;

  -- The money the open requests of the deposit have claimed is the reservation
  -- of the deposit. The row carries it, and it is the projection of the
  -- requests: a writer that does not have the right to change it never does.
  NEW.refund_reserved := facts.open_reserved;

  -- Project append-only settlement facts without granting application writers UPDATE on these columns.
  -- The refunded column is projected with them: a refund event that the transaction
  -- of the caller has written is the only source of the refunded amount, exactly
  -- like the applied and the credited ones.
  IF (facts.applied, facts.credited, facts.refunded) IS DISTINCT FROM (OLD.applied, OLD.credited, OLD.refunded) THEN
    IF EXISTS (
      SELECT 1 FROM public.service_deposit_events
      WHERE tenant_id = NEW.tenant_id AND deposit_id = NEW.id
        AND kind IN ('apply', 'unapply', 'credit', 'refund') AND inserted_xact = pg_current_xact_id()::text
    ) THEN
      NEW.applied := facts.applied;
      NEW.credited := facts.credited;
      NEW.refunded := facts.refunded;
      IF facts.applied > 0 THEN
        SELECT invoice.id, invoice.branch_id INTO STRICT application
        FROM public.sales AS invoice
        WHERE invoice.tenant_id = NEW.tenant_id AND invoice.customer_id = NEW.customer_id
          AND invoice.is_return IS NOT TRUE AND invoice.status <> 'void' AND invoice.branch_id IS NOT NULL
          AND invoice.id = (
            SELECT DISTINCT event.sale_id FROM public.service_deposit_events AS event
            WHERE event.tenant_id = NEW.tenant_id AND event.deposit_id = NEW.id AND event.kind = 'apply'
          );
        NEW.sale_id := application.id;
        NEW.earned_branch_id := application.branch_id;
      END IF;
    END IF;
  END IF;

  IF facts.mismatches <> 0
    OR EXISTS (
      SELECT 1 FROM public.service_deposit_events
      WHERE tenant_id = NEW.tenant_id AND deposit_id = NEW.id
        AND kind = 'apply' AND sale_id IS DISTINCT FROM NEW.sale_id)
    OR (facts.collected, facts.applied, facts.credited, facts.refunded)
       IS DISTINCT FROM (NEW.collected, NEW.applied, NEW.credited, NEW.refunded)
    OR facts.applied + facts.refunded + facts.credited > facts.collected
    OR ((NEW.state = 'refund_due') <> (facts.open_reserved > 0))
    OR (NEW.state = 'refund_due' AND NOT EXISTS (
      SELECT 1 FROM public.service_deposit_refunds AS request
      LEFT JOIN public.service_deposit_refund_instructions AS instruction
        ON instruction.tenant_id = request.tenant_id AND instruction.refund_id = request.id
      WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.id AND request.state = 'due'
        AND request.amount <= facts.collected - facts.applied - facts.refunded - facts.credited
        AND (instruction.id IS NULL OR instruction.state IN ('selected', 'uncertain'))
        AND NOT EXISTS (
          SELECT 1 FROM public.service_deposit_events AS payout
          WHERE payout.tenant_id = request.tenant_id AND payout.refund_id = request.id
            AND payout.kind = 'refund')))
    OR (NEW.state = 'zero' AND OLD.state <> 'zero' AND facts.waivers = 0)
    OR (NEW.state = 'settled' AND (NEW.refund_reserved <> 0
      OR facts.collected <> facts.applied + facts.refunded + facts.credited)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4012', MESSAGE = 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH';
  END IF;
  IF NEW.collected <> OLD.collected AND (NEW.collected < OLD.collected
    OR facts.received_in_xact < NEW.collected - OLD.collected) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4013', MESSAGE = 'SERVICE_DEPOSIT_COLLECTION_EVENT_REQUIRED_IN_TRANSACTION';
  END IF;
  IF NEW.collecting_branch_id IS DISTINCT FROM OLD.collecting_branch_id
    AND (OLD.collected <> 0 OR NEW.collected <= OLD.collected OR facts.branch_receipts <> 1) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4014', MESSAGE = 'SERVICE_DEPOSIT_COLLECTING_BRANCH_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_service_deposit_state BEFORE INSERT OR UPDATE ON public.service_deposits
FOR EACH ROW EXECUTE FUNCTION public.guard_service_deposit_state();
--> statement-breakpoint
CREATE FUNCTION public.stamp_service_deposit_event_transaction() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  NEW.inserted_xact := pg_current_xact_id()::text;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER stamp_service_deposit_event_transaction BEFORE INSERT ON public.service_deposit_events
FOR EACH ROW EXECUTE FUNCTION public.stamp_service_deposit_event_transaction();
--> statement-breakpoint
-- Station 4.11 (Carbon round 5, finding 5): a request of the money of the
-- customer carries the transaction that wrote it. The guard of the refusal
-- of a payout reads it: the request that replaces a refused one is written
-- by the transaction that refuses it. The stamp is the transaction of the
-- WHOLE transaction, so it is the same inside a SAVEPOINT.
CREATE FUNCTION public.stamp_service_deposit_refund_transaction() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  NEW.inserted_xact := pg_current_xact_id()::text;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER stamp_service_deposit_refund_transaction BEFORE INSERT ON public.service_deposit_refunds
FOR EACH ROW EXECUTE FUNCTION public.stamp_service_deposit_refund_transaction();
--> statement-breakpoint
-- The request that replaces a refused one and the transaction that wrote it
-- never change: a writer that moves the replacement of a request to another
-- request (or rewrites the stamp of the row) breaks the 1-to-1 rule of the
-- refusal of a payout.
CREATE FUNCTION public.guard_service_deposit_refund_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  IF NEW.inserted_xact IS DISTINCT FROM OLD.inserted_xact
    OR NEW.replaces_refund_id IS DISTINCT FROM OLD.replaces_refund_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P4018', MESSAGE = 'SERVICE_DEPOSIT_REFUND_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_service_deposit_refund_immutable BEFORE UPDATE ON public.service_deposit_refunds
FOR EACH ROW EXECUTE FUNCTION public.guard_service_deposit_refund_immutable();
--> statement-breakpoint
ALTER TABLE public.service_deposit_refund_instructions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.service_deposit_refund_instructions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON public.service_deposit_refund_instructions FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
--> statement-breakpoint
REVOKE ALL ON TABLE public.service_deposit_refund_instructions FROM PUBLIC, app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (state, evidence, version, updated_at) ON TABLE public.service_deposit_refund_instructions TO app_user;
--> statement-breakpoint
CREATE FUNCTION public.guard_service_deposit_refund_instruction() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
BEGIN
  -- An instruction is CREATED for a refund that is still DUE: it names the money
  -- that has not been paid yet, it starts in the state 'selected' at the version 2
  -- and it carries no proof of its own. A writer that inserts the instruction
  -- straight into the state 'confirmed' would claim a payment that never
  -- happened, so the insert is refused here (P4015).
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'selected' OR NEW.version <> 2 OR NEW.evidence IS NOT NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.service_deposit_refunds AS request
        WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.deposit_id
          AND request.id = NEW.refund_id AND request.state = 'due'
          AND request.branch_id = NEW.branch_id)
      OR EXISTS (
        SELECT 1 FROM public.service_deposit_events AS payout
        WHERE payout.tenant_id = NEW.tenant_id AND payout.refund_id = NEW.refund_id
          AND payout.kind = 'refund') THEN
      RAISE EXCEPTION USING ERRCODE = 'P4015', MESSAGE = 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID';
    END IF;
    -- The POLICY of the method of a request is checked when the instruction
    -- is CREATED: the role of the application may name the credit of the
    -- customer on a request that is not a return, or pay a request with a
    -- method the customer did not choose. The rule of the owner is that the
    -- credit settles a return only, and that the method of a request follows
    -- the method of its checkout (P4017).
    IF NOT EXISTS (
      SELECT 1 FROM public.service_deposit_refunds AS request
      WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.deposit_id
        AND request.id = NEW.refund_id AND request.state = 'due'
        AND (NEW.method <> 'credit' OR request.purpose = 'return')
        AND (request.checkout_method IS NULL OR NEW.method = request.checkout_method)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P4017', MESSAGE = 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state NOT IN ('selected', 'uncertain') OR NEW.state NOT IN ('uncertain', 'confirmed', 'rejected')
    OR NEW.version <> OLD.version + 1 OR NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P4015', MESSAGE = 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID';
  END IF;
  -- A request that is REFUSED is never dropped: the staff that refuses the
  -- payout opens another request for the same money, in the SAME
  -- transaction. Without that request the money of the customer would be
  -- promised twice: the reservation of the deposit would go down with the
  -- refused instruction, and the deposit could be settled (or the money of
  -- the customer turned into the store credit of the customer) while the
  -- customer is still owed the money. The rule of the owner that the credit
  -- settles a return only (P4017) would be bypassed that way (P4015).
  IF NEW.state = 'rejected' AND NOT EXISTS (
    SELECT 1
    FROM public.service_deposit_refunds AS refused
    JOIN public.service_deposit_refunds AS replacement
      ON replacement.tenant_id = refused.tenant_id
      AND replacement.deposit_id = refused.deposit_id
      AND replacement.id <> refused.id
      AND replacement.state = 'due'
      AND replacement.branch_id = refused.branch_id
      AND replacement.purpose = refused.purpose
      AND replacement.amount = refused.amount
      AND replacement.currency = refused.currency
      AND replacement.checkout_method IS NOT DISTINCT FROM refused.checkout_method
      -- Station 4.11 (Carbon round 5, finding 5): the replacement NAMES the
      -- request it replaces, and it is written by THIS transaction. The
      -- stamp is the transaction of the whole transaction, so it is the same
      -- inside a SAVEPOINT: the rule of the owner holds there too.
      AND replacement.replaces_refund_id = refused.id
      AND replacement.inserted_xact = pg_current_xact_id()::text
    WHERE refused.tenant_id = NEW.tenant_id AND refused.id = NEW.refund_id
      -- The replacement carries no instruction of its own: the money is
      -- claimed by one request only.
      AND NOT EXISTS (
        SELECT 1 FROM public.service_deposit_refund_instructions AS other
        WHERE other.tenant_id = replacement.tenant_id AND other.refund_id = replacement.id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4015', MESSAGE = 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID';
  END IF;
  -- The POLICY of the method of a request is checked again when the
  -- instruction is CONFIRMED: the row of the request may have been read
  -- before the instruction was written, and a confirmation is the moment the
  -- money of the customer moves (P4017).
  IF NEW.state = 'confirmed' AND NOT EXISTS (
    SELECT 1 FROM public.service_deposit_refunds AS request
    WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.deposit_id
      AND request.id = NEW.refund_id
      AND (NEW.method <> 'credit' OR request.purpose = 'return')
      AND (request.checkout_method IS NULL OR NEW.method = request.checkout_method)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4017', MESSAGE = 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID';
  END IF;
  IF NEW.state = 'confirmed' AND NOT EXISTS (
    -- Station 4.11 (Carbon round 5, finding 2): the payout of a request that
    -- is funded by MORE THAN ONE receipt is written as ONE event per
    -- receipt, and every event names the receipt its money came from. The
    -- money of the request is the SUM of the events: the request is paid
    -- out in full, and never more than it asked for.
    SELECT 1
    FROM public.service_deposit_refunds AS request
    WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.deposit_id
      AND request.id = NEW.refund_id
      AND (
        (SELECT COALESCE(SUM(payout.amount), 0)
           FROM public.service_deposit_events AS payout
          WHERE payout.tenant_id = NEW.tenant_id AND payout.deposit_id = NEW.deposit_id
            AND payout.refund_id = NEW.refund_id
            AND payout.kind = 'refund' AND payout.inserted_xact = pg_current_xact_id()::text
            AND payout.method = NEW.method AND payout.reference = NEW.evidence
            AND payout.source_event_id IS NOT NULL
            AND payout.currency = request.currency AND payout.branch_id = request.branch_id
        ) = request.amount
        OR (
          -- The store credit of the customer is not a payout: the instruction
          -- that claims it is confirmed by the credit event of the deposit,
          -- and the transaction of the credit is its evidence. The rules of
          -- the payout stay exactly as they were.
          (SELECT COALESCE(SUM(credit.amount), 0)
             FROM public.service_deposit_events AS credit
            WHERE credit.tenant_id = NEW.tenant_id AND credit.deposit_id = NEW.deposit_id
              AND NEW.method = 'credit' AND credit.kind = 'credit'
              AND credit.inserted_xact = pg_current_xact_id()::text
              AND credit.credit_transaction_id::text = NEW.evidence
              AND credit.source_event_id IS NOT NULL
              AND credit.currency = request.currency AND credit.branch_id = request.branch_id
          ) = request.amount
          AND request.deposit_id = NEW.deposit_id AND request.state = 'due'
        )
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4016', MESSAGE = 'SERVICE_DEPOSIT_REFUND_EVENT_REQUIRED_IN_TRANSACTION';
  END IF;
  RETURN NEW;
END;
$body$;
--> statement-breakpoint
CREATE TRIGGER guard_service_deposit_refund_instruction BEFORE INSERT OR UPDATE ON public.service_deposit_refund_instructions
FOR EACH ROW EXECUTE FUNCTION public.guard_service_deposit_refund_instruction();

--> statement-breakpoint
-- The row of a deposit is the PROJECTION of its events: what the deposit
-- collected, what it applied, what it refunded, what it credited and what the
-- open requests have claimed are read from the events, never from the row
-- alone. A writer that adds an event or a request without writing the row of
-- the deposit leaves the two apart: the money of the customer is then
-- promised twice, and the row of the deposit can never be written again
-- because the guard of the row refuses every update that does not match the
-- facts.
--
-- The check therefore runs at the COMMIT of the transaction: the transaction
-- that wrote the events has to write the row of the deposit as well. The
-- trigger is DEFERRED, so the row may be written after the event, and it is
-- INITIALLY DEFERRED, so every writer of the application keeps the order it
-- has today (P4012).
CREATE FUNCTION public.guard_service_deposit_parent_projection() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $body$
DECLARE
  facts record;
  parent record;
  reserved numeric;
BEGIN
  SELECT
    COALESCE(sum(amount) FILTER (WHERE kind IN ('collect', 'adjust_in')), 0) AS collected,
    COALESCE(sum(amount) FILTER (WHERE kind = 'apply'), 0)
      - COALESCE(sum(amount) FILTER (WHERE kind = 'unapply'), 0) AS applied,
    COALESCE(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS refunded,
    COALESCE(sum(amount) FILTER (WHERE kind = 'credit'), 0) AS credited
  INTO facts
  FROM public.service_deposit_events
  WHERE tenant_id = NEW.tenant_id AND deposit_id = NEW.deposit_id;

  SELECT deposit.collected, deposit.applied, deposit.refunded, deposit.credited,
    deposit.refund_reserved, deposit.state
  INTO parent
  FROM public.service_deposits AS deposit
  WHERE deposit.tenant_id = NEW.tenant_id AND deposit.id = NEW.deposit_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- The money the open requests of the deposit have claimed: the same
  -- reservation the row of the deposit carries.
  SELECT COALESCE(sum(request.amount), 0) INTO reserved
  FROM public.service_deposit_refunds AS request
  LEFT JOIN public.service_deposit_refund_instructions AS instruction
    ON instruction.tenant_id = request.tenant_id AND instruction.refund_id = request.id
  WHERE request.tenant_id = NEW.tenant_id AND request.deposit_id = NEW.deposit_id
    AND request.state = 'due'
    AND (instruction.id IS NULL OR instruction.state IN ('selected', 'uncertain'))
    AND NOT EXISTS (
      SELECT 1 FROM public.service_deposit_events AS payout
      WHERE payout.tenant_id = request.tenant_id AND payout.refund_id = request.id
        AND payout.kind = 'refund');

  IF (facts.collected, facts.applied, facts.refunded, facts.credited)
       IS DISTINCT FROM (parent.collected, parent.applied, parent.refunded, parent.credited)
    OR reserved IS DISTINCT FROM parent.refund_reserved
    OR facts.applied + facts.refunded + facts.credited + reserved > facts.collected
    OR ((parent.state = 'refund_due') <> (reserved > 0)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P4012', MESSAGE = 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH';
  END IF;
  RETURN NULL;
END;
$body$;
--> statement-breakpoint
-- The three tables that carry the facts of a deposit are checked against the
-- row of the deposit at the COMMIT of the transaction: a writer that adds a
-- request, an event or an instruction without writing the row of the deposit
-- leaves the two apart, and the row can never be written again because the
-- guard of the row refuses every update that does not match the facts.
--
-- The triggers are DEFERRED and INITIALLY DEFERRED: the row of the deposit
-- may be written before or after the facts, the way the application already
-- writes them (P4012).
CREATE CONSTRAINT TRIGGER service_deposit_event_parent_projection
AFTER INSERT ON public.service_deposit_events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.guard_service_deposit_parent_projection();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER service_deposit_refund_parent_projection
AFTER INSERT ON public.service_deposit_refunds
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.guard_service_deposit_parent_projection();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER service_deposit_instruction_parent_projection
AFTER INSERT OR UPDATE ON public.service_deposit_refund_instructions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.guard_service_deposit_parent_projection();
--> statement-breakpoint
-- The phone number of a customer, in the digits of its international form.
--
-- The rules are the rules of src/lib/utils/phone.ts (normalizeGccPhone): the
-- separators go away, the Arabic-Indic digits become ASCII digits, "00" is the
-- international prefix, and the number has to be a MOBILE number of one of the
-- six GCC countries. A number that carries no country code belongs to the
-- country of the company. The trigger of the waitlist and the code of the
-- company therefore agree on which number a customer owns.
CREATE FUNCTION public.gcc_phone_digits(p_raw text, p_country text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $body$
DECLARE
  v_digits text;
  v_national text;
  v_code text;
  v_length integer;
  v_trunk boolean;
  v_prefixes text[];
  v_prefix text;
  v_result text;
  v_plus boolean := false;
BEGIN
  IF p_raw IS NULL THEN RETURN NULL; END IF;
  v_digits := regexp_replace(translate(p_raw, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[\s\-().]', '', 'g');
  IF v_digits = '' THEN RETURN NULL; END IF;
  IF left(v_digits, 2) = '00' THEN v_digits := '+' || substr(v_digits, 3); END IF;
  IF left(v_digits, 1) = '+' THEN
    v_plus := true;
    v_digits := substr(v_digits, 2);
    IF v_digits !~ '^[0-9]+$' THEN RETURN NULL; END IF;
  ELSIF v_digits !~ '^[0-9]+$' THEN
    RETURN NULL;
  END IF;

  -- A number that carries the code of one of the six countries.
  v_result := NULL;
  FOR v_code, v_length, v_trunk, v_prefixes IN
    SELECT plans.code, plans.len, plans.trunk, plans.prefixes FROM (VALUES
      ('KW'::text, '965'::text, 8, false, ARRAY['5','6','9']::text[]),
      ('SA'::text, '966'::text, 9, true,  ARRAY['5']::text[]),
      ('AE'::text, '971'::text, 9, true,  ARRAY['5']::text[]),
      ('BH'::text, '973'::text, 8, false, ARRAY['3','6']::text[]),
      ('QA'::text, '974'::text, 8, false, ARRAY['3','5','6','7']::text[]),
      ('OM'::text, '968'::text, 8, false, ARRAY['7','9']::text[])
    ) AS plans(country, code, len, trunk, prefixes)
  LOOP
    IF left(v_digits, length(v_code)) = v_code THEN
      v_national := substr(v_digits, length(v_code) + 1);
      IF length(v_national) = v_length AND left(v_national, 1) <> '0' THEN
        FOREACH v_prefix IN ARRAY v_prefixes LOOP
          IF left(v_national, length(v_prefix)) = v_prefix THEN
            v_result := v_digits;
            EXIT;
          END IF;
        END LOOP;
      END IF;
      EXIT;
    END IF;
  END LOOP;
  IF v_result IS NOT NULL OR v_plus THEN RETURN v_result; END IF;

  -- A number that carries no country code belongs to the country of the company.
  SELECT plans.code, plans.len, plans.trunk, plans.prefixes INTO v_code, v_length, v_trunk, v_prefixes
    FROM (VALUES
      ('KW'::text, '965'::text, 8, false, ARRAY['5','6','9']::text[]),
      ('SA'::text, '966'::text, 9, true,  ARRAY['5']::text[]),
      ('AE'::text, '971'::text, 9, true,  ARRAY['5']::text[]),
      ('BH'::text, '973'::text, 8, false, ARRAY['3','6']::text[]),
      ('QA'::text, '974'::text, 8, false, ARRAY['3','5','6','7']::text[]),
      ('OM'::text, '968'::text, 8, false, ARRAY['7','9']::text[])
    ) AS plans(country, code, len, trunk, prefixes)
   WHERE plans.country = coalesce(p_country, 'KW');
  IF v_code IS NULL THEN RETURN NULL; END IF;
  v_national := CASE WHEN v_trunk AND left(v_digits, 1) = '0' THEN substr(v_digits, 2) ELSE v_digits END;
  IF length(v_national) <> v_length OR left(v_national, 1) = '0' THEN RETURN NULL; END IF;
  FOREACH v_prefix IN ARRAY v_prefixes LOOP
    IF left(v_national, length(v_prefix)) = v_prefix THEN RETURN v_code || v_national; END IF;
  END LOOP;
  RETURN NULL;
END;
$body$;
--> statement-breakpoint
CREATE FUNCTION public.link_waitlist_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.appointment_id IS NOT NULL THEN
      RAISE EXCEPTION 'WAITLIST_BOOKING_REQUIRED' USING ERRCODE = 'P4015';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' OR NEW.state NOT IN ('waiting', 'withdrawn', 'booked') THEN
    RAISE EXCEPTION 'WAITLIST_STATE_CHANGED' USING ERRCODE = 'P4015';
  END IF;
  IF NEW.state = 'booked' THEN
    target := NULLIF(current_setting('app.waitlist_appointment_id', true), '')::uuid;
    IF NOT EXISTS (
      SELECT 1 FROM public.service_appointments a
      JOIN public.service_appointment_lines l ON l.tenant_id = a.tenant_id AND l.appointment_id = a.id
      JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
      JOIN public.tenants t ON t.id = a.tenant_id
      JOIN public.customers c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id
      WHERE a.tenant_id = OLD.tenant_id AND a.id = target AND a.branch_id = OLD.branch_id
        AND a.status = 'scheduled' AND l.item_id = OLD.item_id
        AND (a.starts_at AT TIME ZONE COALESCE(b.timezone,t.timezone))::date = OLD.preferred_date
        AND a.xmin::text = mod(pg_current_xact_id()::text::numeric,4294967296)::text
        AND (OLD.customer_id = a.customer_id OR (OLD.customer_id IS NULL AND
          ((OLD.email IS NOT NULL AND lower(btrim(c.email)) = lower(btrim(OLD.email))) OR
           (OLD.phone IS NOT NULL AND (
             public.gcc_phone_digits(c.mobile_phone, t.country) = OLD.phone OR
             public.gcc_phone_digits(c.phone, t.country) = OLD.phone)))))
    ) THEN
      RAISE EXCEPTION 'WAITLIST_BOOKING_REQUIRED' USING ERRCODE = 'P4015';
    END IF;
    NEW.appointment_id := target;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER link_waitlist_booking BEFORE INSERT OR UPDATE ON public.service_waitlist_entries
FOR EACH ROW EXECUTE FUNCTION public.link_waitlist_booking();
