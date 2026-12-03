-- Money columns move from two decimals to three.
--
-- The product bills in Gulf currencies, and KWD, BHD and OMR have three decimals
-- (1 KWD = 1000 fils): an amount such as 0.005 KWD has to survive a round trip through
-- the database exactly, so every money column holds three decimals from now on.
--
-- Two widths are used (owner decision 4 of 2026-12-03). The standard width is
-- numeric(14,3), which holds eleven whole digits. The columns that were already wide
-- (numeric(14,2) and numeric(15,2)) move to numeric(16,3) so that no column loses a
-- whole digit: a ledger total is the one place a large number is plausible.
--
-- The eight unit-cost columns also move to scale 3 (owner decision 5): a unit cost is
-- a money amount, and one money type keeps one rounding rule. Exchange rates
-- (numeric(12,6)), the loyalty factors (numeric(10,4)) and the per-message provider
-- cost (numeric(10,4)) stay as they are, and so does every quantity, percentage and
-- physical measure.
--
-- No value is converted and no constraint, index, policy or trigger changes: a wider
-- scale holds every value the old one held, so the stored amounts keep their meaning
-- exactly. PostgreSQL rounds a value only when it does not fit, and no amount can be
-- larger than it was. A populated table is physically rewritten while the type changes,
-- under an ACCESS EXCLUSIVE lock, so a developer database that holds rows pays the
-- rewrite time and the lock; it is acceptable here because no production database is
-- carried over (owner decision D7).
--
-- The first and the last statement handle pos_closing_reconciliation.difference, which is
-- a generated column that lives in the database but not in schema.ts (it is created by
-- migration 0024). PostgreSQL refuses to change the type of a column that a generated
-- column reads, so the column is dropped first and added back afterwards with the
-- scale-3 type. The expression is unchanged: difference = actual_amount - expected_amount.
ALTER TABLE "pos_closing_reconciliation" DROP COLUMN "difference";
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "wallet_balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "pricing_tiers" ALTER COLUMN "price_monthly" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "pricing_tiers" ALTER COLUMN "price_yearly" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "subscription_plans" ALTER COLUMN "price_monthly" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "subscription_payments" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "subscribed_price_monthly" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "subscribed_price_yearly" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ALTER COLUMN "volume_discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payment_deposits" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "credit_transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "credit_transactions" ALTER COLUMN "balance_after" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "coupon_codes" ALTER COLUMN "discount_value" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ALTER COLUMN "unit_cost" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ALTER COLUMN "total_cost" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "pos_opening_balances" ALTER COLUMN "opening_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "total_sales" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "total_returns" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_entries" ALTER COLUMN "net_sales" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_reconciliation" ALTER COLUMN "opening_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_reconciliation" ALTER COLUMN "expected_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_reconciliation" ALTER COLUMN "actual_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "customers" ALTER COLUMN "balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "customers" ALTER COLUMN "credit_limit" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "customer_credit_transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "customer_credit_transactions" ALTER COLUMN "balance_after" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "purchase_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "asking_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "minimum_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "sold_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "landed_cost" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_inventory" ALTER COLUMN "total_expenses" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "trade_in_vehicles" ALTER COLUMN "appraisal_value" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "trade_in_vehicles" ALTER COLUMN "trade_in_allowance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "financing_options" ALTER COLUMN "min_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "financing_options" ALTER COLUMN "max_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "trade_in_allowance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "down_payment" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "finance_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "monthly_payment" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "warranty_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_sale_details" ALTER COLUMN "commission_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_warranties" ALTER COLUMN "price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dealers" ALTER COLUMN "credit_limit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dealers" ALTER COLUMN "current_balance" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "fob_value" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "freight_cost" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "insurance_cost" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "cif_value" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "cif_value_lkr" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "customs_import_duty" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "surcharge" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "excise_duty" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "luxury_tax" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "vat_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "pal_charge" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "cess_fee" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "total_taxes" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "total_landed_cost" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "vehicle_imports" ALTER COLUMN "additional_costs" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dealer_allocations" ALTER COLUMN "asking_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dealer_allocations" ALTER COLUMN "minimum_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "vehicle_expenses" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dealer_payments" ALTER COLUMN "amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dealer_payments" ALTER COLUMN "balance_before" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dealer_payments" ALTER COLUMN "balance_after" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "cost_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "selling_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "valuation_rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "core_charge" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "service_types" ALTER COLUMN "default_rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_services" ALTER COLUMN "rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_services" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_parts" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_parts" ALTER COLUMN "discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_parts" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "work_order_parts" ALTER COLUMN "core_charge" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "core_returns" ALTER COLUMN "deposit_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_companies" ALTER COLUMN "estimate_threshold" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "original_subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "original_tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "original_total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "approved_subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "approved_tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimates" ALTER COLUMN "approved_total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimate_items" ALTER COLUMN "rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimate_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimate_items" ALTER COLUMN "original_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "insurance_estimate_items" ALTER COLUMN "approved_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "discount_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "paid_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "tax" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "held_sales" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "modifiers" ALTER COLUMN "price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "tip_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_orders" ALTER COLUMN "delivery_fee" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "restaurant_order_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "waste_log" ALTER COLUMN "cost_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "deposit_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "paid_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaways" ALTER COLUMN "balance_due" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaway_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaway_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "layaway_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "layaway_payments" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "gift_cards" ALTER COLUMN "initial_balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "gift_cards" ALTER COLUMN "current_balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "gift_card_transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "gift_card_transactions" ALTER COLUMN "balance_after" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "commission_rates" ALTER COLUMN "rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "commissions" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "commissions" ALTER COLUMN "rate" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "commissions" ALTER COLUMN "commission_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "commission_payouts" ALTER COLUMN "total_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_profiles" ALTER COLUMN "base_salary" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_components" ALTER COLUMN "default_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_structure_components" ALTER COLUMN "override_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "base_salary" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "gross_pay" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "total_deductions" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "total_employer_contributions" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "net_pay" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "commission_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slips" ALTER COLUMN "advance_deduction" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "salary_slip_components" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "total_gross_pay" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "total_deductions" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "total_employer_contributions" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "total_net_pay" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "total_commissions" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "requested_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "approved_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "disbursed_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "recovered_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "balance_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "employee_advances" ALTER COLUMN "recovery_amount_per_installment" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "advance_recovery_records" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "advance_recovery_records" ALTER COLUMN "balance_after" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "opening_cash" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "closing_cash" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "expected_cash" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "difference" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "total_sales" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "day_end_sessions" ALTER COLUMN "total_returns" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "suppliers" ALTER COLUMN "balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchases" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchases" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchases" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchases" ALTER COLUMN "paid_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_items" ALTER COLUMN "tax" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "purchase_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "tax" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_payments" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_balance_audit" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_balance_audit" ALTER COLUMN "previous_balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_balance_audit" ALTER COLUMN "new_balance" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "item_supplier_costs" ALTER COLUMN "last_cost_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "item_cost_history" ALTER COLUMN "previous_cost_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "item_cost_history" ALTER COLUMN "new_cost_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "item_cost_history" ALTER COLUMN "purchase_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "stock_takes" ALTER COLUMN "total_variance_value" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "stock_take_items" ALTER COLUMN "variance_value" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "stock_take_items" ALTER COLUMN "cost_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ALTER COLUMN "estimated_total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_requisition_items" ALTER COLUMN "estimated_unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "purchase_requisition_items" ALTER COLUMN "estimated_total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotations" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotations" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotations" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ALTER COLUMN "tax" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "supplier_quotation_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "notification_usage" ALTER COLUMN "total_cost" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_orders" ALTER COLUMN "subtotal" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_orders" ALTER COLUMN "discount_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_orders" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_orders" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_order_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_order_items" ALTER COLUMN "discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_order_items" ALTER COLUMN "tax" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "sales_order_items" ALTER COLUMN "tax_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "sales_order_items" ALTER COLUMN "total" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payhere_transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payhere_transactions" ALTER COLUMN "wallet_credit_applied" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "chart_of_accounts" ALTER COLUMN "balance" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "gl_entries" ALTER COLUMN "debit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "gl_entries" ALTER COLUMN "credit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "journal_entries" ALTER COLUMN "total_debit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "journal_entries" ALTER COLUMN "total_credit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "journal_entry_items" ALTER COLUMN "debit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "journal_entry_items" ALTER COLUMN "credit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_allocations" ALTER COLUMN "allocated_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "bank_accounts" ALTER COLUMN "current_balance" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "bank_transactions" ALTER COLUMN "debit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "bank_transactions" ALTER COLUMN "credit" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "budget_items" ALTER COLUMN "monthly_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "budget_items" ALTER COLUMN "annual_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "period_closing_vouchers" ALTER COLUMN "net_profit_loss" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_terms" ALTER COLUMN "discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payment_schedules" ALTER COLUMN "payment_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_schedules" ALTER COLUMN "paid_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_schedules" ALTER COLUMN "outstanding" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_schedules" ALTER COLUMN "discount" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "payment_entries" ALTER COLUMN "paid_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entries" ALTER COLUMN "received_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entries" ALTER COLUMN "total_allocated_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entries" ALTER COLUMN "unallocated_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entries" ALTER COLUMN "write_off_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entry_references" ALTER COLUMN "total_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entry_references" ALTER COLUMN "outstanding_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entry_references" ALTER COLUMN "allocated_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_entry_deductions" ALTER COLUMN "amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_ledger" ALTER COLUMN "amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dunning_types" ALTER COLUMN "dunning_fee" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dunnings" ALTER COLUMN "outstanding_amount" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "dunnings" ALTER COLUMN "dunning_fee" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dunnings" ALTER COLUMN "dunning_interest" SET DATA TYPE numeric(14,3);
--> statement-breakpoint
ALTER TABLE "dunnings" ALTER COLUMN "grand_total" SET DATA TYPE numeric(16,3);
--> statement-breakpoint
ALTER TABLE "pos_closing_reconciliation" ADD COLUMN "difference" numeric(16,3) GENERATED ALWAYS AS (actual_amount - expected_amount) STORED;
