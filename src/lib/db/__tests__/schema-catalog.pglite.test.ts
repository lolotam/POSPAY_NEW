/** @jest-environment node */

/**
 * Full catalog parity guard between src/lib/db/schema.ts and the migrated
 * PostgreSQL catalog in PGlite (migrations 0000..latest).
 *
 * Stage C completed the alignment of schema.ts and the database (with migration
 * 0136 for accounts.date_format). This test fails whenever schema.ts and the
 * migrated catalog diverge on:
 * - table or column existence
 * - column data type or GENERATED ALWAYS AS expression
 * - column default expression
 * - enum existence, values, or value ordering
 * - foreign key columns, target table/columns, onDelete/onUpdate actions, or constraint name
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { is, isTable, SQL } from 'drizzle-orm'
import { getTableConfig, isPgEnum, PgDialect, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@/lib/db/schema'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

// Stage C FKs that must match their exact catalog constraint name with no legacy fallback.
const STAGE_C_EXPLICIT_FK_KEYS = new Set([
  'account_tenants(custom_role_id)->custom_roles(id)',
  'employee_profiles(salary_structure_id)->salary_structures(id)',
  'files(folder_id)->files(id)',
  'files(latest_version_id)->files(id)',
  'files(original_file_id)->files(id)',
  'payment_deposits(pending_company_id)->pending_companies(id)',
  'restaurant_tables(current_order_id)->restaurant_orders(id)',
  'restaurant_tables(table_group_id)->table_groups(id)',
  'sales(restaurant_order_id)->restaurant_orders(id)',
  'insurance_estimate_attachments(estimate_id)->insurance_estimates(id)',
  'tenant_usage(tenant_id)->tenants(id)',
  'pos_closing_entries(cancelled_by)->users(id)',
  'pos_opening_entries(cancelled_by)->users(id)',
])

// Frozen allowlist of pre-existing (migrations 0000-0135) FK constraint names
// whose catalog name differs from Drizzle's auto-generated name. Any new FK added
// after 0135 must match schema.ts's constraint name directly.
const FROZEN_LEGACY_FK_NAMES = new Map<string, string>([
  ['account_sessions(account_id)->accounts(id)', 'account_sessions_account_id_fkey'],
  ['account_sessions(tenant_id)->tenants(id)', 'account_sessions_tenant_id_fkey'],
  ['account_subscription_credits(account_id)->accounts(id)', 'account_subscription_credits_account_id_fkey'],
  ['account_subscription_credits(tier_id)->pricing_tiers(id)', 'account_subscription_credits_tier_id_fkey'],
  ['accounting_settings(tenant_id)->tenants(id)', 'accounting_settings_tenant_id_fkey'],
  ['accounting_settings(default_receivable_account_id)->chart_of_accounts(id)', 'accounting_settings_default_receivable_account_id_fkey'],
  ['accounting_settings(default_payable_account_id)->chart_of_accounts(id)', 'accounting_settings_default_payable_account_id_fkey'],
  ['accounting_settings(default_income_account_id)->chart_of_accounts(id)', 'accounting_settings_default_income_account_id_fkey'],
  ['accounting_settings(default_expense_account_id)->chart_of_accounts(id)', 'accounting_settings_default_expense_account_id_fkey'],
  ['accounting_settings(default_cash_account_id)->chart_of_accounts(id)', 'accounting_settings_default_cash_account_id_fkey'],
  ['accounting_settings(default_bank_account_id)->chart_of_accounts(id)', 'accounting_settings_default_bank_account_id_fkey'],
  ['accounting_settings(default_tax_account_id)->chart_of_accounts(id)', 'accounting_settings_default_tax_account_id_fkey'],
  ['accounting_settings(default_cogs_account_id)->chart_of_accounts(id)', 'accounting_settings_default_cogs_account_id_fkey'],
  ['accounting_settings(default_round_off_account_id)->chart_of_accounts(id)', 'accounting_settings_default_round_off_account_id_fkey'],
  ['accounting_settings(default_stock_account_id)->chart_of_accounts(id)', 'accounting_settings_default_stock_account_id_fkey'],
  ['accounting_settings(default_write_off_account_id)->chart_of_accounts(id)', 'accounting_settings_default_write_off_account_id_fkey'],
  ['accounting_settings(default_advance_received_account_id)->chart_of_accounts(id)', 'accounting_settings_default_advance_received_account_id_fkey'],
  ['accounting_settings(default_advance_paid_account_id)->chart_of_accounts(id)', 'accounting_settings_default_advance_paid_account_id_fkey'],
  ['accounting_settings(current_fiscal_year_id)->fiscal_years(id)', 'accounting_settings_current_fiscal_year_id_fkey'],
  ['accounting_settings(default_salary_payable_account_id)->chart_of_accounts(id)', 'accounting_settings_default_salary_payable_account_id_fkey'],
  ['accounting_settings(default_statutory_payable_account_id)->chart_of_accounts(id)', 'accounting_settings_default_statutory_payable_account_id_fkey'],
  ['accounting_settings(default_salary_expense_account_id)->chart_of_accounts(id)', 'accounting_settings_default_salary_expense_account_id_fkey'],
  ['accounting_settings(default_employer_contribution_account_id)->chart_of_accounts(id)', 'accounting_settings_default_employer_contribution_account__fkey'],
  ['accounting_settings(default_employee_advance_account_id)->chart_of_accounts(id)', 'accounting_settings_default_employee_advance_account_id_fkey'],
  ['accounting_settings(default_cost_center_id)->cost_centers(id)', 'accounting_settings_default_cost_center_id_fkey'],
  ['accounting_settings(default_stock_adjustment_account_id)->chart_of_accounts(id)', 'accounting_settings_default_stock_adjustment_account_id_fkey'],
  ['accounting_settings(default_wip_account_id)->chart_of_accounts(id)', 'accounting_settings_default_wip_account_id_fkey'],
  ['accounting_settings(default_gift_card_liability_account_id)->chart_of_accounts(id)', 'accounting_settings_default_gift_card_liability_account_id_fkey'],
  ['accounting_settings(default_cash_over_short_account_id)->chart_of_accounts(id)', 'accounting_settings_default_cash_over_short_account_id_fkey'],
  ['accounting_settings(default_tax_template_id)->tax_templates(id)', 'accounting_settings_default_tax_template_id_fkey'],
  ['accounting_settings(default_purchase_tax_template_id)->tax_templates(id)', 'accounting_settings_default_purchase_tax_template_id_fkey'],
  ['advance_recovery_records(tenant_id)->tenants(id)', 'advance_recovery_records_tenant_id_fkey'],
  ['advance_recovery_records(advance_id)->employee_advances(id)', 'advance_recovery_records_advance_id_fkey'],
  ['advance_recovery_records(salary_slip_id)->salary_slips(id)', 'advance_recovery_records_salary_slip_id_fkey'],
  ['ai_alerts(tenant_id)->tenants(id)', 'ai_alerts_tenant_id_fkey'],
  ['ai_chat_messages(tenant_id)->tenants(id)', 'ai_chat_messages_tenant_id_fkey'],
  ['ai_chat_messages(user_id)->users(id)', 'ai_chat_messages_user_id_fkey'],
  ['ai_error_logs(tenant_id)->tenants(id)', 'ai_error_logs_tenant_id_fkey'],
  ['ai_error_logs(reported_by_user_id)->users(id)', 'ai_error_logs_reported_by_user_id_fkey'],
  ['bank_accounts(tenant_id)->tenants(id)', 'bank_accounts_tenant_id_fkey'],
  ['bank_accounts(account_id)->chart_of_accounts(id)', 'bank_accounts_account_id_fkey'],
  ['bank_transactions(tenant_id)->tenants(id)', 'bank_transactions_tenant_id_fkey'],
  ['bank_transactions(bank_account_id)->bank_accounts(id)', 'bank_transactions_bank_account_id_fkey'],
  ['budget_items(tenant_id)->tenants(id)', 'budget_items_tenant_id_fk'],
  ['budget_items(budget_id)->budgets(id)', 'budget_items_budget_id_fkey'],
  ['budget_items(account_id)->chart_of_accounts(id)', 'budget_items_account_id_fkey'],
  ['budgets(tenant_id)->tenants(id)', 'budgets_tenant_id_fkey'],
  ['budgets(fiscal_year_id)->fiscal_years(id)', 'budgets_fiscal_year_id_fkey'],
  ['budgets(cost_center_id)->cost_centers(id)', 'budgets_cost_center_id_fkey'],
  ['cancellation_reasons(tenant_id)->tenants(id)', 'cancellation_reasons_tenant_id_fkey'],
  ['chart_of_accounts(tenant_id)->tenants(id)', 'chart_of_accounts_tenant_id_fkey'],
  ['collection_files(collection_id)->collections(id)', 'collection_files_collection_id_fkey'],
  ['collection_files(file_id)->files(id)', 'collection_files_file_id_fkey'],
  ['collection_files(added_by)->users(id)', 'collection_files_added_by_fkey'],
  ['collections(tenant_id)->tenants(id)', 'collections_tenant_id_fkey'],
  ['collections(created_by)->users(id)', 'collections_created_by_fkey'],
  ['conversations(account_id)->accounts(id)', 'conversations_account_id_fkey'],
  ['cost_centers(tenant_id)->tenants(id)', 'cost_centers_tenant_id_fkey'],
  ['custom_roles(tenant_id)->tenants(id)', 'custom_roles_tenant_id_fkey'],
  ['dealer_allocations(tenant_id)->tenants(id)', 'dealer_allocations_tenant_id_fkey'],
  ['dealer_allocations(dealer_id)->dealers(id)', 'dealer_allocations_dealer_id_fkey'],
  ['dealer_allocations(vehicle_inventory_id)->vehicle_inventory(id)', 'dealer_allocations_vehicle_inventory_id_fkey'],
  ['dealer_allocations(allocated_by)->users(id)', 'dealer_allocations_allocated_by_fkey'],
  ['dealer_allocations(returned_by)->users(id)', 'dealer_allocations_returned_by_fkey'],
  ['dealer_allocations(stock_transfer_id)->stock_transfers(id)', 'dealer_allocations_stock_transfer_id_fkey'],
  ['dealer_payments(tenant_id)->tenants(id)', 'dealer_payments_tenant_id_fkey'],
  ['dealer_payments(dealer_id)->dealers(id)', 'dealer_payments_dealer_id_fkey'],
  ['dealer_payments(vehicle_inventory_id)->vehicle_inventory(id)', 'dealer_payments_vehicle_inventory_id_fkey'],
  ['dealer_payments(dealer_allocation_id)->dealer_allocations(id)', 'dealer_payments_dealer_allocation_id_fkey'],
  ['dealer_payments(sale_id)->sales(id)', 'dealer_payments_sale_id_fkey'],
  ['dealer_payments(journal_entry_id)->journal_entries(id)', 'dealer_payments_journal_entry_id_fkey'],
  ['dealer_payments(created_by)->users(id)', 'dealer_payments_created_by_fkey'],
  ['dealer_payments(confirmed_by)->users(id)', 'dealer_payments_confirmed_by_fkey'],
  ['dealers(tenant_id)->tenants(id)', 'dealers_tenant_id_fkey'],
  ['dealers(warehouse_id)->warehouses(id)', 'dealers_warehouse_id_fkey'],
  ['dealership_inspections(tenant_id)->tenants(id)', 'dealership_inspections_tenant_id_fkey'],
  ['dealership_inspections(vehicle_inventory_id)->vehicle_inventory(id)', 'dealership_inspections_vehicle_inventory_id_fkey'],
  ['dealership_inspections(inspected_by)->users(id)', 'dealership_inspections_inspected_by_fkey'],
  ['document_comments(tenant_id)->tenants(id)', 'document_comments_tenant_id_fkey'],
  ['document_comments(user_id)->users(id)', 'document_comments_user_id_fkey'],
  ['dunning_types(tenant_id)->tenants(id)', 'dunning_types_tenant_id_fkey'],
  ['dunnings(tenant_id)->tenants(id)', 'dunnings_tenant_id_fkey'],
  ['dunnings(dunning_type_id)->dunning_types(id)', 'dunnings_dunning_type_id_fkey'],
  ['dunnings(customer_id)->customers(id)', 'dunnings_customer_id_fkey'],
  ['dunnings(sale_id)->sales(id)', 'dunnings_sale_id_fkey'],
  ['email_settings(tenant_id)->tenants(id)', 'email_settings_tenant_id_fkey'],
  ['employee_advances(tenant_id)->tenants(id)', 'employee_advances_tenant_id_fkey'],
  ['employee_advances(employee_profile_id)->employee_profiles(id)', 'employee_advances_employee_profile_id_fkey'],
  ['employee_advances(user_id)->users(id)', 'employee_advances_user_id_fkey'],
  ['employee_profiles(tenant_id)->tenants(id)', 'employee_profiles_tenant_id_fkey'],
  ['employee_profiles(user_id)->users(id)', 'employee_profiles_user_id_fkey'],
  ['file_audit_logs(tenant_id)->tenants(id)', 'file_audit_logs_tenant_id_fkey'],
  ['file_audit_logs(file_id)->files(id)', 'file_audit_logs_file_id_fkey'],
  ['file_audit_logs(user_id)->users(id)', 'file_audit_logs_user_id_fkey'],
  ['file_versions(tenant_id)->tenants(id)', 'file_versions_tenant_id_fkey'],
  ['file_versions(file_id)->files(id)', 'file_versions_file_id_fkey'],
  ['file_versions(uploaded_by)->users(id)', 'file_versions_uploaded_by_fkey'],
  ['files(tenant_id)->tenants(id)', 'files_tenant_id_fkey'],
  ['files(uploaded_by)->users(id)', 'files_uploaded_by_fkey'],
  ['financing_options(tenant_id)->tenants(id)', 'financing_options_tenant_id_fkey'],
  ['fiscal_years(tenant_id)->tenants(id)', 'fiscal_years_tenant_id_fkey'],
  ['gift_cards(purchase_sale_id)->sales(id)', 'gift_cards_purchase_sale_id_fkey'],
  ['gl_entries(tenant_id)->tenants(id)', 'gl_entries_tenant_id_fkey'],
  ['gl_entries(account_id)->chart_of_accounts(id)', 'gl_entries_account_id_fkey'],
  ['gl_entries(cost_center_id)->cost_centers(id)', 'gl_entries_cost_center_id_fkey'],
  ['gl_entries(fiscal_year_id)->fiscal_years(id)', 'gl_entries_fiscal_year_id_fkey'],
  ['inspection_categories(tenant_id)->tenants(id)', 'inspection_categories_tenant_id_fk'],
  ['inspection_checklist_items(tenant_id)->tenants(id)', 'inspection_checklist_items_tenant_id_fk'],
  ['inspection_checklist_items(category_id)->inspection_categories(id)', 'inspection_checklist_items_category_id_inspection_categories_id'],
  ['inspection_damage_marks(tenant_id)->tenants(id)', 'inspection_damage_marks_tenant_id_fk'],
  ['inspection_damage_marks(diagram_view_id)->vehicle_type_diagram_views(id)', 'inspection_damage_marks_diagram_view_id_vehicle_type_diagram_vi'],
  ['inspection_photos(tenant_id)->tenants(id)', 'inspection_photos_tenant_id_fk'],
  ['inspection_photos(file_id)->files(id)', 'inspection_photos_file_id_fkey'],
  ['inspection_responses(tenant_id)->tenants(id)', 'inspection_responses_tenant_id_fk'],
  ['inspection_responses(checklist_item_id)->inspection_checklist_items(id)', 'inspection_responses_checklist_item_id_inspection_checklist_ite'],
  ['insurance_assessors(insurance_company_id)->insurance_companies(id)', 'insurance_assessors_insurance_company_id_insurance_companies_id'],
  ['insurance_estimate_items(converted_to_work_order_id)->work_orders(id)', 'insurance_estimate_items_converted_to_work_order_id_work_orders'],
  ['insurance_estimate_revisions(estimate_id)->insurance_estimates(id)', 'insurance_estimate_revisions_estimate_id_insurance_estimates_id'],
  ['insurance_estimates(insurance_company_id)->insurance_companies(id)', 'insurance_estimates_insurance_company_id_insurance_companies_id'],
  ['insurance_estimates(tax_template_id)->tax_templates(id)', 'insurance_estimates_tax_template_id_fkey'],
  ['item_cost_history(tenant_id)->tenants(id)', 'item_cost_history_tenant_id_fkey'],
  ['item_cost_history(item_id)->items(id)', 'item_cost_history_item_id_fkey'],
  ['item_cost_history(supplier_id)->suppliers(id)', 'item_cost_history_supplier_id_fkey'],
  ['item_cost_history(created_by)->users(id)', 'item_cost_history_created_by_fkey'],
  ['item_serial_numbers(tenant_id)->tenants(id)', 'item_serial_numbers_tenant_id_fkey'],
  ['item_serial_numbers(item_id)->items(id)', 'item_serial_numbers_item_id_fkey'],
  ['item_serial_numbers(warehouse_id)->warehouses(id)', 'item_serial_numbers_warehouse_id_fkey'],
  ['item_serial_numbers(created_by)->users(id)', 'item_serial_numbers_created_by_fkey'],
  ['item_supplier_costs(tenant_id)->tenants(id)', 'item_supplier_costs_tenant_id_fkey'],
  ['item_supplier_costs(item_id)->items(id)', 'item_supplier_costs_item_id_fkey'],
  ['item_supplier_costs(supplier_id)->suppliers(id)', 'item_supplier_costs_supplier_id_fkey'],
  ['item_supplier_costs(last_purchase_id)->purchases(id)', 'item_supplier_costs_last_purchase_id_fkey'],
  ['items(tax_template_id)->tax_templates(id)', 'items_tax_template_id_fkey'],
  ['journal_entries(tenant_id)->tenants(id)', 'journal_entries_tenant_id_fkey'],
  ['journal_entries(fiscal_year_id)->fiscal_years(id)', 'journal_entries_fiscal_year_id_fkey'],
  ['journal_entry_items(tenant_id)->tenants(id)', 'journal_entry_items_tenant_id_fk'],
  ['journal_entry_items(journal_entry_id)->journal_entries(id)', 'journal_entry_items_journal_entry_id_fkey'],
  ['journal_entry_items(account_id)->chart_of_accounts(id)', 'journal_entry_items_account_id_fkey'],
  ['journal_entry_items(cost_center_id)->cost_centers(id)', 'journal_entry_items_cost_center_id_fkey'],
  ['kitchen_order_items(restaurant_order_item_id)->restaurant_order_items(id)', 'kitchen_order_items_restaurant_order_item_id_restaurant_order_i'],
  ['label_templates(tenant_id)->tenants(id)', 'label_templates_tenant_id_fkey'],
  ['label_templates(created_by)->users(id)', 'label_templates_created_by_fkey'],
  ['layaways(tax_template_id)->tax_templates(id)', 'layaways_tax_template_id_fkey'],
  ['letter_heads(tenant_id)->tenants(id)', 'letter_heads_tenant_id_fkey'],
  ['lockout_events(tenant_id)->tenants(id)', 'lockout_events_tenant_id_fkey'],
  ['loyalty_programs(tenant_id)->tenants(id)', 'loyalty_programs_tenant_id_fkey'],
  ['messages(conversation_id)->conversations(id)', 'messages_conversation_id_fkey'],
  ['modes_of_payment(tenant_id)->tenants(id)', 'modes_of_payment_tenant_id_fkey'],
  ['modes_of_payment(default_account_id)->chart_of_accounts(id)', 'modes_of_payment_default_account_id_fkey'],
  ['modifier_group_items(tenant_id)->tenants(id)', 'modifier_group_items_tenant_id_fkey'],
  ['modifier_group_items(modifier_group_id)->modifier_groups(id)', 'modifier_group_items_modifier_group_id_fkey'],
  ['modifier_group_items(item_id)->items(id)', 'modifier_group_items_item_id_fkey'],
  ['module_access(tenant_id)->tenants(id)', 'module_access_tenant_id_fkey'],
  ['notification_logs(tenant_id)->tenants(id)', 'notification_logs_tenant_id_fkey'],
  ['notification_logs(template_id)->notification_templates(id)', 'notification_logs_template_id_fkey'],
  ['notification_logs(sent_by)->users(id)', 'notification_logs_sent_by_fkey'],
  ['notification_templates(tenant_id)->tenants(id)', 'notification_templates_tenant_id_fkey'],
  ['notification_templates(created_by)->users(id)', 'notification_templates_created_by_fkey'],
  ['notification_usage(tenant_id)->tenants(id)', 'notification_usage_tenant_id_fkey'],
  ['payhere_transactions(account_id)->accounts(id)', 'payhere_transactions_account_id_fkey'],
  ['payhere_transactions(subscription_id)->subscriptions(id)', 'payhere_transactions_subscription_id_fkey'],
  ['payhere_transactions(pending_company_id)->pending_companies(id)', 'payhere_transactions_pending_company_id_fkey'],
  ['payhere_transactions(new_tier_id)->pricing_tiers(id)', 'payhere_transactions_new_tier_id_fkey'],
  ['payment_allocations(tenant_id)->tenants(id)', 'payment_allocations_tenant_id_fkey'],
  ['payment_entries(tenant_id)->tenants(id)', 'payment_entries_tenant_id_fkey'],
  ['payment_entries(paid_from_account_id)->chart_of_accounts(id)', 'payment_entries_paid_from_account_id_fkey'],
  ['payment_entries(paid_to_account_id)->chart_of_accounts(id)', 'payment_entries_paid_to_account_id_fkey'],
  ['payment_entries(mode_of_payment_id)->modes_of_payment(id)', 'payment_entries_mode_of_payment_id_fkey'],
  ['payment_entries(bank_account_id)->bank_accounts(id)', 'payment_entries_bank_account_id_fkey'],
  ['payment_entry_deductions(tenant_id)->tenants(id)', 'payment_entry_deductions_tenant_id_fk'],
  ['payment_entry_deductions(payment_entry_id)->payment_entries(id)', 'payment_entry_deductions_payment_entry_id_fkey'],
  ['payment_entry_deductions(account_id)->chart_of_accounts(id)', 'payment_entry_deductions_account_id_fkey'],
  ['payment_entry_deductions(cost_center_id)->cost_centers(id)', 'payment_entry_deductions_cost_center_id_fkey'],
  ['payment_entry_references(tenant_id)->tenants(id)', 'payment_entry_references_tenant_id_fk'],
  ['payment_entry_references(payment_entry_id)->payment_entries(id)', 'payment_entry_references_payment_entry_id_fkey'],
  ['payment_entry_references(source_je_item_id)->journal_entry_items(id)', 'payment_entry_references_source_je_item_id_fkey'],
  ['payment_entry_references(payment_schedule_id)->payment_schedules(id)', 'payment_entry_references_payment_schedule_id_fkey'],
  ['payment_ledger(tenant_id)->tenants(id)', 'payment_ledger_tenant_id_fkey'],
  ['payment_ledger(account_id)->chart_of_accounts(id)', 'payment_ledger_account_id_fkey'],
  ['payment_requests(tenant_id)->tenants(id)', 'payment_requests_tenant_id_fkey'],
  ['payment_requests(mode_of_payment_id)->modes_of_payment(id)', 'payment_requests_mode_of_payment_id_fkey'],
  ['payment_requests(payment_entry_id)->payment_entries(id)', 'payment_requests_payment_entry_id_fkey'],
  ['payment_schedules(tenant_id)->tenants(id)', 'payment_schedules_tenant_id_fkey'],
  ['payment_schedules(payment_term_id)->payment_terms(id)', 'payment_schedules_payment_term_id_fkey'],
  ['payment_terms(tenant_id)->tenants(id)', 'payment_terms_tenant_id_fkey'],
  ['payment_terms_template_items(tenant_id)->tenants(id)', 'payment_terms_template_items_tenant_id_fk'],
  ['payment_terms_template_items(template_id)->payment_terms_templates(id)', 'payment_terms_template_items_template_id_fkey'],
  ['payment_terms_template_items(payment_term_id)->payment_terms(id)', 'payment_terms_template_items_payment_term_id_fkey'],
  ['payment_terms_templates(tenant_id)->tenants(id)', 'payment_terms_templates_tenant_id_fkey'],
  ['payments(voided_by)->users(id)', 'payments_voided_by_fkey'],
  ['payroll_runs(tenant_id)->tenants(id)', 'payroll_runs_tenant_id_fkey'],
  ['period_closing_vouchers(tenant_id)->tenants(id)', 'period_closing_vouchers_tenant_id_fkey'],
  ['period_closing_vouchers(fiscal_year_id)->fiscal_years(id)', 'period_closing_vouchers_fiscal_year_id_fkey'],
  ['period_closing_vouchers(closing_account_id)->chart_of_accounts(id)', 'period_closing_vouchers_closing_account_id_fkey'],
  ['pos_closing_entries(tenant_id)->tenants(id)', 'pos_closing_entries_tenant_id_fkey'],
  ['pos_closing_entries(opening_entry_id)->pos_opening_entries(id)', 'pos_closing_entries_opening_entry_id_fkey'],
  ['pos_closing_entries(pos_profile_id)->pos_profiles(id)', 'pos_closing_entries_pos_profile_id_fkey'],
  ['pos_closing_entries(user_id)->users(id)', 'pos_closing_entries_user_id_fkey'],
  ['pos_closing_entries(submitted_by)->users(id)', 'pos_closing_entries_submitted_by_fkey'],
  ['pos_closing_reconciliation(tenant_id)->tenants(id)', 'pos_closing_reconciliation_tenant_id_fkey'],
  ['pos_closing_reconciliation(closing_entry_id)->pos_closing_entries(id)', 'pos_closing_reconciliation_closing_entry_id_fkey'],
  ['pos_opening_balances(tenant_id)->tenants(id)', 'pos_opening_balances_tenant_id_fkey'],
  ['pos_opening_balances(opening_entry_id)->pos_opening_entries(id)', 'pos_opening_balances_opening_entry_id_fkey'],
  ['pos_opening_entries(tenant_id)->tenants(id)', 'pos_opening_entries_tenant_id_fkey'],
  ['pos_opening_entries(pos_profile_id)->pos_profiles(id)', 'pos_opening_entries_pos_profile_id_fkey'],
  ['pos_opening_entries(user_id)->users(id)', 'pos_opening_entries_user_id_fkey'],
  ['pos_opening_entries(warehouse_id)->warehouses(id)', 'pos_opening_entries_warehouse_id_fkey'],
  ['pos_profile_item_groups(tenant_id)->tenants(id)', 'pos_profile_item_groups_tenant_id_fk'],
  ['pos_profile_item_groups(pos_profile_id)->pos_profiles(id)', 'pos_profile_item_groups_pos_profile_id_fkey'],
  ['pos_profile_item_groups(category_id)->categories(id)', 'pos_profile_item_groups_category_id_fkey'],
  ['pos_profile_payment_methods(tenant_id)->tenants(id)', 'pos_profile_payment_methods_tenant_id_fk'],
  ['pos_profile_payment_methods(pos_profile_id)->pos_profiles(id)', 'pos_profile_payment_methods_pos_profile_id_fkey'],
  ['pos_profile_payment_methods(account_id)->chart_of_accounts(id)', 'pos_profile_payment_methods_account_id_fkey'],
  ['pos_profile_users(tenant_id)->tenants(id)', 'pos_profile_users_tenant_id_fkey'],
  ['pos_profile_users(pos_profile_id)->pos_profiles(id)', 'pos_profile_users_pos_profile_id_fkey'],
  ['pos_profile_users(user_id)->users(id)', 'pos_profile_users_user_id_fkey'],
  ['pos_profiles(tenant_id)->tenants(id)', 'pos_profiles_tenant_id_fkey'],
  ['pos_profiles(warehouse_id)->warehouses(id)', 'pos_profiles_warehouse_id_fkey'],
  ['pos_profiles(default_customer_id)->customers(id)', 'pos_profiles_default_customer_id_fkey'],
  ['pos_profiles(cost_center_id)->cost_centers(id)', 'pos_profiles_cost_center_id_fkey'],
  ['print_templates(tenant_id)->tenants(id)', 'print_templates_tenant_id_fkey'],
  ['print_templates(letter_head_id)->letter_heads(id)', 'print_templates_letter_head_id_fkey'],
  ['purchase_orders(tax_template_id)->tax_templates(id)', 'purchase_orders_tax_template_id_fkey'],
  ['purchase_receipt_items(purchase_order_item_id)->purchase_order_items(id)', 'purchase_receipt_items_purchase_order_item_id_purchase_order_it'],
  ['purchase_requisition_items(tenant_id)->tenants(id)', 'purchase_requisition_items_tenant_id_fkey'],
  ['purchase_requisition_items(requisition_id)->purchase_requisitions(id)', 'purchase_requisition_items_requisition_id_fkey'],
  ['purchase_requisition_items(item_id)->items(id)', 'purchase_requisition_items_item_id_fkey'],
  ['purchase_requisition_items(preferred_supplier_id)->suppliers(id)', 'purchase_requisition_items_preferred_supplier_id_fkey'],
  ['purchase_requisition_items(warehouse_id)->warehouses(id)', 'purchase_requisition_items_warehouse_id_fkey'],
  ['purchase_requisitions(tenant_id)->tenants(id)', 'purchase_requisitions_tenant_id_fkey'],
  ['purchase_requisitions(requested_by)->users(id)', 'purchase_requisitions_requested_by_fkey'],
  ['purchase_requisitions(cost_center_id)->cost_centers(id)', 'purchase_requisitions_cost_center_id_fkey'],
  ['purchase_requisitions(approved_by)->users(id)', 'purchase_requisitions_approved_by_fkey'],
  ['purchase_requisitions(rejected_by)->users(id)', 'purchase_requisitions_rejected_by_fkey'],
  ['purchases(tax_template_id)->tax_templates(id)', 'purchases_tax_template_id_fkey'],
  ['purchases(cost_center_id)->cost_centers(id)', 'purchases_cost_center_id_fkey'],
  ['recipe_ingredients(tenant_id)->tenants(id)', 'recipe_ingredients_tenant_id_fkey'],
  ['recipe_ingredients(recipe_id)->recipes(id)', 'recipe_ingredients_recipe_id_fkey'],
  ['recipe_ingredients(ingredient_item_id)->items(id)', 'recipe_ingredients_ingredient_item_id_fkey'],
  ['recipes(tenant_id)->tenants(id)', 'recipes_tenant_id_fkey'],
  ['recipes(item_id)->items(id)', 'recipes_item_id_fkey'],
  ['recurring_journal_templates(tenant_id)->tenants(id)', 'recurring_journal_templates_tenant_id_fkey'],
  ['recurring_journal_templates(created_by)->users(id)', 'recurring_journal_templates_created_by_fkey'],
  ['refunds(tenant_id)->tenants(id)', 'refunds_tenant_id_fkey'],
  ['refunds(sale_id)->sales(id)', 'refunds_sale_id_fkey'],
  ['refunds(original_sale_id)->sales(id)', 'refunds_original_sale_id_fkey'],
  ['refunds(processed_by)->users(id)', 'refunds_processed_by_fkey'],
  ['reservations(created_by)->users(id)', 'reservations_created_by_fkey'],
  ['restaurant_orders(server_id)->users(id)', 'restaurant_orders_server_id_fkey'],
  ['restaurant_tables(server_id)->users(id)', 'restaurant_tables_server_id_fkey'],
  ['role_permission_overrides(tenant_id)->tenants(id)', 'role_permission_overrides_tenant_id_fkey'],
  ['role_permission_overrides(custom_role_id)->custom_roles(id)', 'role_permission_overrides_custom_role_id_fkey'],
  ['salary_components(tenant_id)->tenants(id)', 'salary_components_tenant_id_fkey'],
  ['salary_components(expense_account_id)->chart_of_accounts(id)', 'salary_components_expense_account_id_fkey'],
  ['salary_components(payable_account_id)->chart_of_accounts(id)', 'salary_components_payable_account_id_fkey'],
  ['salary_slip_components(tenant_id)->tenants(id)', 'salary_slip_components_tenant_id_fkey'],
  ['salary_slip_components(salary_slip_id)->salary_slips(id)', 'salary_slip_components_salary_slip_id_fkey'],
  ['salary_slip_components(component_id)->salary_components(id)', 'salary_slip_components_component_id_fkey'],
  ['salary_slips(tenant_id)->tenants(id)', 'salary_slips_tenant_id_fkey'],
  ['salary_slips(employee_profile_id)->employee_profiles(id)', 'salary_slips_employee_profile_id_fkey'],
  ['salary_slips(user_id)->users(id)', 'salary_slips_user_id_fkey'],
  ['salary_structure_components(tenant_id)->tenants(id)', 'salary_structure_components_tenant_id_fkey'],
  ['salary_structure_components(structure_id)->salary_structures(id)', 'salary_structure_components_structure_id_fkey'],
  ['salary_structure_components(component_id)->salary_components(id)', 'salary_structure_components_component_id_fkey'],
  ['salary_structures(tenant_id)->tenants(id)', 'salary_structures_tenant_id_fkey'],
  ['sales(pos_opening_entry_id)->pos_opening_entries(id)', 'sales_pos_opening_entry_id_fkey'],
  ['sales(cost_center_id)->cost_centers(id)', 'sales_cost_center_id_fkey'],
  ['sales_order_items(tenant_id)->tenants(id)', 'sales_order_items_tenant_id_fkey'],
  ['sales_order_items(sales_order_id)->sales_orders(id)', 'sales_order_items_sales_order_id_fkey'],
  ['sales_order_items(item_id)->items(id)', 'sales_order_items_item_id_fkey'],
  ['sales_orders(tenant_id)->tenants(id)', 'sales_orders_tenant_id_fkey'],
  ['sales_orders(customer_id)->customers(id)', 'sales_orders_customer_id_fkey'],
  ['sales_orders(vehicle_id)->vehicles(id)', 'sales_orders_vehicle_id_fkey'],
  ['sales_orders(warehouse_id)->warehouses(id)', 'sales_orders_warehouse_id_fkey'],
  ['sales_orders(tax_template_id)->tax_templates(id)', 'sales_orders_tax_template_id_fkey'],
  ['sales_orders(created_by)->users(id)', 'sales_orders_created_by_fkey'],
  ['sales_orders(confirmed_by)->users(id)', 'sales_orders_confirmed_by_fkey'],
  ['serial_number_movements(tenant_id)->tenants(id)', 'serial_number_movements_tenant_id_fkey'],
  ['serial_number_movements(serial_number_id)->item_serial_numbers(id)', 'serial_number_movements_serial_number_id_fkey'],
  ['serial_number_movements(from_warehouse_id)->warehouses(id)', 'serial_number_movements_from_warehouse_id_fkey'],
  ['serial_number_movements(to_warehouse_id)->warehouses(id)', 'serial_number_movements_to_warehouse_id_fkey'],
  ['serial_number_movements(changed_by)->users(id)', 'serial_number_movements_changed_by_fkey'],
  ['setup_progress(tenant_id)->tenants(id)', 'setup_progress_tenant_id_fkey'],
  ['sms_settings(tenant_id)->tenants(id)', 'sms_settings_tenant_id_fkey'],
  ['staff_chat_conversations(tenant_id)->tenants(id)', 'staff_chat_conversations_tenant_id_fkey'],
  ['staff_chat_conversations(created_by)->users(id)', 'staff_chat_conversations_created_by_fkey'],
  ['staff_chat_messages(conversation_id)->staff_chat_conversations(id)', 'staff_chat_messages_conversation_id_fkey'],
  ['staff_chat_messages(tenant_id)->tenants(id)', 'staff_chat_messages_tenant_id_fkey'],
  ['staff_chat_messages(sender_id)->users(id)', 'staff_chat_messages_sender_id_fkey'],
  ['staff_chat_participants(conversation_id)->staff_chat_conversations(id)', 'staff_chat_participants_conversation_id_fkey'],
  ['staff_chat_participants(user_id)->users(id)', 'staff_chat_participants_user_id_fkey'],
  ['staff_chat_participants(tenant_id)->tenants(id)', 'staff_chat_participants_tenant_id_fkey'],
  ['stock_movements(cost_center_id)->cost_centers(id)', 'stock_movements_cost_center_id_fkey'],
  ['stock_transfers(rejected_by)->users(id)', 'stock_transfers_rejected_by_fkey'],
  ['storage_alerts(tenant_id)->tenants(id)', 'storage_alerts_tenant_id_fkey'],
  ['supplier_balance_audit(tenant_id)->tenants(id)', 'supplier_balance_audit_tenant_id_fkey'],
  ['supplier_balance_audit(supplier_id)->suppliers(id)', 'supplier_balance_audit_supplier_id_fkey'],
  ['supplier_balance_audit(created_by)->users(id)', 'supplier_balance_audit_created_by_fkey'],
  ['supplier_quotation_items(tenant_id)->tenants(id)', 'supplier_quotation_items_tenant_id_fkey'],
  ['supplier_quotation_items(quotation_id)->supplier_quotations(id)', 'supplier_quotation_items_quotation_id_fkey'],
  ['supplier_quotation_items(item_id)->items(id)', 'supplier_quotation_items_item_id_fkey'],
  ['supplier_quotations(tenant_id)->tenants(id)', 'supplier_quotations_tenant_id_fkey'],
  ['supplier_quotations(supplier_id)->suppliers(id)', 'supplier_quotations_supplier_id_fkey'],
  ['supplier_quotations(requisition_id)->purchase_requisitions(id)', 'supplier_quotations_requisition_id_fkey'],
  ['supplier_quotations(tax_template_id)->tax_templates(id)', 'supplier_quotations_tax_template_id_fkey'],
  ['supplier_quotations(converted_to_po_id)->purchase_orders(id)', 'supplier_quotations_converted_to_po_id_fkey'],
  ['supplier_quotations(created_by)->users(id)', 'supplier_quotations_created_by_fkey'],
  ['table_group_members(tenant_id)->tenants(id)', 'table_group_members_tenant_id_fkey'],
  ['table_group_members(table_group_id)->table_groups(id)', 'table_group_members_table_group_id_fkey'],
  ['table_group_members(table_id)->restaurant_tables(id)', 'table_group_members_table_id_fkey'],
  ['table_groups(tenant_id)->tenants(id)', 'table_groups_tenant_id_fkey'],
  ['table_groups(server_id)->users(id)', 'table_groups_server_id_fkey'],
  ['table_groups(created_by)->users(id)', 'table_groups_created_by_fkey'],
  ['tax_template_items(tenant_id)->tenants(id)', 'tax_template_items_tenant_id_fk'],
  ['tax_template_items(tax_template_id)->tax_templates(id)', 'tax_template_items_tax_template_id_fkey'],
  ['tax_template_items(account_id)->chart_of_accounts(id)', 'tax_template_items_account_id_fkey'],
  ['tax_templates(tenant_id)->tenants(id)', 'tax_templates_tenant_id_fkey'],
  ['test_drives(tenant_id)->tenants(id)', 'test_drives_tenant_id_fkey'],
  ['test_drives(vehicle_inventory_id)->vehicle_inventory(id)', 'test_drives_vehicle_inventory_id_fkey'],
  ['test_drives(customer_id)->customers(id)', 'test_drives_customer_id_fkey'],
  ['test_drives(salesperson_id)->users(id)', 'test_drives_salesperson_id_fkey'],
  ['trade_in_vehicles(tenant_id)->tenants(id)', 'trade_in_vehicles_tenant_id_fkey'],
  ['trade_in_vehicles(sale_id)->sales(id)', 'trade_in_vehicles_sale_id_fkey'],
  ['trade_in_vehicles(added_to_inventory_id)->vehicle_inventory(id)', 'trade_in_vehicles_added_to_inventory_id_fkey'],
  ['trade_in_vehicles(appraised_by)->users(id)', 'trade_in_vehicles_appraised_by_fkey'],
  ['users(dealer_id)->dealers(id)', 'users_dealer_id_fk'],
  ['users(custom_role_id)->custom_roles(id)', 'users_custom_role_id_fkey'],
  ['vehicle_documents(tenant_id)->tenants(id)', 'vehicle_documents_tenant_id_fkey'],
  ['vehicle_documents(vehicle_inventory_id)->vehicle_inventory(id)', 'vehicle_documents_vehicle_inventory_id_fkey'],
  ['vehicle_documents(vehicle_import_id)->vehicle_imports(id)', 'vehicle_documents_vehicle_import_id_fkey'],
  ['vehicle_documents(dealer_id)->dealers(id)', 'vehicle_documents_dealer_id_fkey'],
  ['vehicle_documents(uploaded_by)->users(id)', 'vehicle_documents_uploaded_by_fkey'],
  ['vehicle_expenses(tenant_id)->tenants(id)', 'vehicle_expenses_tenant_id_fkey'],
  ['vehicle_expenses(vehicle_inventory_id)->vehicle_inventory(id)', 'vehicle_expenses_vehicle_inventory_id_fkey'],
  ['vehicle_expenses(supplier_id)->suppliers(id)', 'vehicle_expenses_supplier_id_fkey'],
  ['vehicle_expenses(journal_entry_id)->journal_entries(id)', 'vehicle_expenses_journal_entry_id_fkey'],
  ['vehicle_expenses(created_by)->users(id)', 'vehicle_expenses_created_by_fkey'],
  ['vehicle_imports(tenant_id)->tenants(id)', 'vehicle_imports_tenant_id_fkey'],
  ['vehicle_imports(vehicle_inventory_id)->vehicle_inventory(id)', 'vehicle_imports_vehicle_inventory_id_fkey'],
  ['vehicle_imports(supplier_id)->suppliers(id)', 'vehicle_imports_supplier_id_fkey'],
  ['vehicle_imports(purchase_order_id)->purchase_orders(id)', 'vehicle_imports_purchase_order_id_fkey'],
  ['vehicle_imports(created_by)->users(id)', 'vehicle_imports_created_by_fkey'],
  ['vehicle_inventory(tenant_id)->tenants(id)', 'vehicle_inventory_tenant_id_fkey'],
  ['vehicle_inventory(make_id)->vehicle_makes(id)', 'vehicle_inventory_make_id_fkey'],
  ['vehicle_inventory(model_id)->vehicle_models(id)', 'vehicle_inventory_model_id_fkey'],
  ['vehicle_inventory(warehouse_id)->warehouses(id)', 'vehicle_inventory_warehouse_id_fkey'],
  ['vehicle_inventory(sale_id)->sales(id)', 'vehicle_inventory_sale_id_fkey'],
  ['vehicle_inventory(created_by)->users(id)', 'vehicle_inventory_created_by_fkey'],
  ['vehicle_sale_details(tenant_id)->tenants(id)', 'vehicle_sale_details_tenant_id_fkey'],
  ['vehicle_sale_details(sale_id)->sales(id)', 'vehicle_sale_details_sale_id_fkey'],
  ['vehicle_sale_details(vehicle_inventory_id)->vehicle_inventory(id)', 'vehicle_sale_details_vehicle_inventory_id_fkey'],
  ['vehicle_sale_details(trade_in_vehicle_id)->trade_in_vehicles(id)', 'vehicle_sale_details_trade_in_vehicle_id_fkey'],
  ['vehicle_sale_details(financing_option_id)->financing_options(id)', 'vehicle_sale_details_financing_option_id_fkey'],
  ['vehicle_sale_details(salesperson_id)->users(id)', 'vehicle_sale_details_salesperson_id_fkey'],
  ['vehicle_type_diagram_views(tenant_id)->tenants(id)', 'vehicle_type_diagram_views_tenant_id_fk'],
  ['vehicle_warranties(tenant_id)->tenants(id)', 'vehicle_warranties_tenant_id_fkey'],
  ['vehicle_warranties(sale_id)->sales(id)', 'vehicle_warranties_sale_id_fkey'],
  ['vehicle_warranties(vehicle_inventory_id)->vehicle_inventory(id)', 'vehicle_warranties_vehicle_inventory_id_fkey'],
  ['waste_log(tenant_id)->tenants(id)', 'waste_log_tenant_id_fkey'],
  ['waste_log(item_id)->items(id)', 'waste_log_item_id_fkey'],
  ['waste_log(recorded_by)->users(id)', 'waste_log_recorded_by_fkey'],
  ['work_orders(cost_center_id)->cost_centers(id)', 'work_orders_cost_center_id_fkey'],
  ['workspace_configs(tenant_id)->tenants(id)', 'workspace_configs_tenant_id_fkey'],
  ['workspace_configs(user_id)->users(id)', 'workspace_configs_user_id_fkey'],
])

interface DbColumnRow {
  table_name: string
  column_name: string
  db_type: string
  db_default: string | null
  generated: string
}

interface DbEnumRow {
  typname: string
  labels: string[]
}

interface DbFkRow {
  table_name: string
  constraint_name: string
  cols_from: string[]
  table_to: string
  cols_to: string[]
  on_delete: string
  on_update: string
}

function normalizePgType(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^character varying(\(\d+\))?$/, 'varchar$1')
    .replace(/^timestamp without time zone$/, 'timestamp')
    .replace(/^timestamp with time zone$/, 'timestamptz')
    .replace(/^time without time zone$/, 'time')
    .replace(/^time with time zone$/, 'timetz')
    .replace(/^numeric\((\d+),\s*(\d+)\)$/, 'numeric($1,$2)')
    .replace(/^double precision$/, 'float8')
    .trim()
}

function normalizeSqlExpr(raw: string): string {
  let s = raw
    .replace(
      /::(?:(?:uuid|text)\[\](?!\w)|(?:character varying|varchar|text|jsonb|numeric|integer|bigint|regconfig|[a-z_]+_status|[a-z_]+_type|[a-z_]+_action|[a-z_]+_tier|plan|tenant_status|business_type|user_role|payment_method)\b)/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim()

  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0
    let balanced = true
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth += 1
      else if (s[i] === ')') {
        depth -= 1
        if (depth === 0 && i < s.length - 1) {
          balanced = false
          break
        }
      }
    }
    if (balanced) s = s.slice(1, -1).trim()
    else break
  }

  return s.toLowerCase()
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function scratchColumnSqlType(col: PgColumn): string {
  const raw = col.getSQLType()
  const lower = raw.toLowerCase().trim()
  if (lower === 'serial') return 'integer'
  if (lower === 'smallserial') return 'smallint'
  if (lower === 'bigserial') return 'bigint'
  return raw
}

/**
 * Parse a schema.ts generated column expression through PostgreSQL on a scratch temp table
 * so `pg_get_expr` text can be compared directly with the catalog while preserving meaningful casts.
 */
async function parseGeneratedExprInPg(
  db: PGliteType,
  tableName: string,
  columns: PgColumn[],
  col: PgColumn,
  expr: string
): Promise<string> {
  const scratchName = '_gen_expr_scratch'
  const baseCols = columns
    .filter((c) => c.name !== col.name && !c.generated)
    .map((c) => `${quoteIdent(c.name)} ${scratchColumnSqlType(c)}`)
  const genColDef = `${quoteIdent(col.name)} ${col.getSQLType()} GENERATED ALWAYS AS (${expr}) STORED`
  const colsSql = [...baseCols, genColDef].join(', ')

  await db.exec(`DROP TABLE IF EXISTS pg_temp.${scratchName}`)
  await db.exec(`CREATE TEMP TABLE ${scratchName} (${colsSql})`)
  try {
    const res = await db.query<{ parsed_expr: string }>(
      `
      SELECT pg_get_expr(d.adbin, d.adrelid) AS parsed_expr
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE c.oid = $1::regclass AND a.attname = $2
      `,
      [`pg_temp.${scratchName}`, col.name]
    )
    if (res.rows.length !== 1) {
      throw new Error(`Expected 1 pg_attrdef row for ${tableName}.${col.name}, got ${res.rows.length}`)
    }
    return res.rows[0].parsed_expr
  } finally {
    await db.exec(`DROP TABLE IF EXISTS pg_temp.${scratchName}`)
  }
}

function normalizeSchemaDefault(col: PgColumn, dialect: PgDialect): string | null {
  if (!col.hasDefault) return null
  if (col.default === undefined) {
    return col.defaultFn ? 'runtime_only_default_fn' : null
  }
  if (is(col.default, SQL)) {
    return normalizeSqlExpr(dialect.sqlToQuery(col.default).sql)
  }
  if (Array.isArray(col.default)) {
    if (col.columnType === 'PgJsonb' || col.columnType === 'PgJson') {
      return JSON.stringify(col.default)
    }
    return `{${col.default.join(',')}}`
  }
  if (typeof col.default === 'object' && col.default !== null) {
    return JSON.stringify(col.default)
  }
  if (typeof col.default === 'boolean' || typeof col.default === 'number') {
    return String(col.default)
  }
  return String(col.default)
}

function normalizeDbDefault(dbDefault: string | null, col: PgColumn): string | null {
  if (dbDefault === null) return null
  let s = dbDefault.trim()
  s = s.replace(/::[a-z_][a-z0-9_ ]*(\[\])?$/i, '').trim()
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'")
  }
  if (col.columnType === 'PgNumeric') {
    return s
  }
  return normalizeSqlExpr(dbDefault)
}

function isAllowedLegacyFkName(
  fkKey: string,
  table: string,
  colsFrom: string[],
  tableTo: string,
  colsTo: string[],
  schemaName: string,
  dbName: string
): boolean {
  if (STAGE_C_EXPLICIT_FK_KEYS.has(fkKey)) {
    return false
  }
  const drizzleAutoName = `${table}_${colsFrom.join('_')}_${tableTo}_${colsTo.join('_')}_fk`
  if (schemaName !== drizzleAutoName) {
    return false
  }
  return FROZEN_LEGACY_FK_NAMES.get(fkKey) === dbName
}

let pglite: PGliteType

describe('schema.ts full catalog parity (PGlite catalog)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    // Station 4.5 keeps its migration unnumbered: the draft of the spec is
    // applied by hand on top of the journaled migrations, so the catalog the
    // tests read has to carry it too.
    await applySalon45Draft(pglite)
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('matches table and column existence between schema.ts and catalog', async () => {
    const tablesRes = await pglite.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `)
    const dbTables = new Set(tablesRes.rows.map((r) => r.table_name))

    const colsRes = await pglite.query<{ table_name: string; column_name: string }>(`
      SELECT c.relname AS table_name, a.attname AS column_name
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `)
    const dbColumns = new Set(colsRes.rows.map((r) => `${r.table_name}.${r.column_name}`))

    const schemaTables = new Set<string>()
    const schemaColumns = new Set<string>()
    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      schemaTables.add(cfg.name)
      for (const col of cfg.columns) {
        schemaColumns.add(`${cfg.name}.${col.name}`)
      }
    }

    const tablesOnlyInSchema = [...schemaTables].filter((t) => !dbTables.has(t)).sort()
    const tablesOnlyInCatalog = [...dbTables].filter((t) => !schemaTables.has(t)).sort()
    const columnsOnlyInSchema = [...schemaColumns].filter((c) => !dbColumns.has(c)).sort()
    const columnsOnlyInCatalog = [...dbColumns].filter((c) => !schemaColumns.has(c)).sort()

    expect(tablesOnlyInSchema).toEqual([])
    expect(tablesOnlyInCatalog).toEqual([])
    expect(columnsOnlyInSchema).toEqual([])
    expect(columnsOnlyInCatalog).toEqual([])
  })

  it('matches column types and defaults (including generated columns) between schema.ts and catalog', async () => {
    const dialect = new PgDialect()
    const colsRes = await pglite.query<DbColumnRow>(`
      SELECT
        c.relname AS table_name,
        a.attname AS column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS db_type,
        pg_get_expr(d.adbin, d.adrelid) AS db_default,
        a.attgenerated AS generated
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `)

    const dbColMap = new Map<string, DbColumnRow>()
    for (const row of colsRes.rows) {
      dbColMap.set(`${row.table_name}.${row.column_name}`, row)
    }

    const typeMismatches: string[] = []
    const defaultMismatches: string[] = []

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)

      for (const col of cfg.columns) {
        const key = `${cfg.name}.${col.name}`
        const dbCol = dbColMap.get(key)
        if (!dbCol) continue

        const schemaType = normalizePgType(col.getSQLType())
        const dbType = normalizePgType(dbCol.db_type)
        if (schemaType !== dbType) {
          typeMismatches.push(`${key}: type schema=${schemaType} vs db=${dbType}`)
        }

        if (col.generated || dbCol.generated !== '') {
          if (!col.generated) {
            defaultMismatches.push(
              `${key}: generated schema=none vs db=${JSON.stringify(dbCol.generated)} (raw db=${JSON.stringify(dbCol.db_default)})`
            )
            continue
          }
          if (dbCol.generated !== 's') {
            defaultMismatches.push(
              `${key}: generated schema=${JSON.stringify(col.generated.type)} vs db=${JSON.stringify(dbCol.generated)} (raw db=${JSON.stringify(dbCol.db_default)})`
            )
            continue
          }
          const genAs = typeof col.generated.as === 'function' ? (col.generated.as as () => SQL)() : col.generated.as
          const rawExpr = is(genAs, SQL) ? dialect.sqlToQuery(genAs).sql : String(genAs)
          try {
            const parsedSchemaExpr = await parseGeneratedExprInPg(pglite, cfg.name, cfg.columns, col, rawExpr)
            const schemaGen = `generated:${col.generated.type}:${parsedSchemaExpr}`
            const dbGen = `generated:always:${dbCol.db_default ?? ''}`
            if (schemaGen !== dbGen) {
              defaultMismatches.push(
                `${key}: generated expr schema=${JSON.stringify(schemaGen)} vs db=${JSON.stringify(dbGen)} (raw schema=${JSON.stringify(rawExpr)})`
              )
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err)
            defaultMismatches.push(
              `${key}: generated expr failed to parse in PostgreSQL (${message}) (raw schema=${JSON.stringify(rawExpr)}, raw db=${JSON.stringify(dbCol.db_default)})`
            )
          }
          continue
        }

        const schemaDefault = normalizeSchemaDefault(col, dialect)
        const dbDefault = normalizeDbDefault(dbCol.db_default, col)
        if (schemaDefault !== dbDefault) {
          defaultMismatches.push(
            `${key}: default schema=${JSON.stringify(schemaDefault)} vs db=${JSON.stringify(dbDefault)} (raw db=${JSON.stringify(dbCol.db_default)})`
          )
        }
      }
    }

    expect(typeMismatches).toEqual([])
    expect(defaultMismatches).toEqual([])
  })

  it('matches PostgreSQL enum names, values, and ordering between schema.ts and catalog', async () => {
    const schemaEnums = new Map<string, string[]>()
    for (const exported of Object.values(schema)) {
      if (isPgEnum(exported)) {
        schemaEnums.set(exported.enumName, [...exported.enumValues])
      }
    }

    const enumsRes = await pglite.query<DbEnumRow>(`
      SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public'
      GROUP BY t.typname
      ORDER BY t.typname
    `)
    const dbEnums = new Map(enumsRes.rows.map((r) => [r.typname, r.labels]))

    const enumsOnlyInSchema = [...schemaEnums.keys()].filter((k) => !dbEnums.has(k)).sort()
    const enumsOnlyInCatalog = [...dbEnums.keys()].filter((k) => !schemaEnums.has(k)).sort()
    const enumValueMismatches: string[] = []

    for (const [name, schemaValues] of schemaEnums.entries()) {
      const dbValues = dbEnums.get(name)
      if (!dbValues) continue
      if (JSON.stringify(schemaValues) !== JSON.stringify(dbValues)) {
        enumValueMismatches.push(
          `${name}: schema=${JSON.stringify(schemaValues)} vs db=${JSON.stringify(dbValues)}`
        )
      }
    }

    expect(enumsOnlyInSchema).toEqual([])
    expect(enumsOnlyInCatalog).toEqual([])
    expect(enumValueMismatches).toEqual([])
  })

  it('matches foreign keys (columns, target, onDelete, onUpdate, name) between schema.ts and catalog', async () => {
    const dbFksRes = await pglite.query<DbFkRow>(`
      SELECT
        cl.relname AS table_name,
        c.conname AS constraint_name,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
          ORDER BY k.pos
        ) AS cols_from,
        fcl.relname AS table_to,
        ARRAY(
          SELECT a.attname
          FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
          ORDER BY k.pos
        ) AS cols_to,
        CASE c.confdeltype
          WHEN 'a' THEN 'no action'
          WHEN 'r' THEN 'restrict'
          WHEN 'c' THEN 'cascade'
          WHEN 'n' THEN 'set null'
          WHEN 'd' THEN 'set default'
        END AS on_delete,
        CASE c.confupdtype
          WHEN 'a' THEN 'no action'
          WHEN 'r' THEN 'restrict'
          WHEN 'c' THEN 'cascade'
          WHEN 'n' THEN 'set null'
          WHEN 'd' THEN 'set default'
        END AS on_update
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_class fcl ON fcl.oid = c.confrelid
      WHERE n.nspname = 'public' AND c.contype = 'f'
      ORDER BY cl.relname, c.conname
    `)

    const dbByTable = new Map<string, DbFkRow[]>()
    for (const row of dbFksRes.rows) {
      if (!dbByTable.has(row.table_name)) dbByTable.set(row.table_name, [])
      dbByTable.get(row.table_name)!.push(row)
    }

    const fksMissingInCatalog: string[] = []
    const fksExtraInCatalog: string[] = []
    const onDeleteMismatches: string[] = []
    const onUpdateMismatches: string[] = []
    const nameMismatches: string[] = []

    const matchedDbByTable = new Map<string, Set<number>>()

    for (const exported of Object.values(schema)) {
      if (!isTable(exported)) continue
      const cfg = getTableConfig(exported as PgTable)
      const dbFks = dbByTable.get(cfg.name) ?? []
      if (!matchedDbByTable.has(cfg.name)) matchedDbByTable.set(cfg.name, new Set())
      const usedDb = matchedDbByTable.get(cfg.name)!

      for (const fk of cfg.foreignKeys) {
        const ref = fk.reference()
        const colsFrom = ref.columns.map((c) => c.name)
        const tableTo = getTableConfig(ref.foreignTable as PgTable).name
        const colsTo = ref.foreignColumns.map((c) => c.name)
        const schemaOnDelete = (fk.onDelete ?? 'no action').toLowerCase()
        const schemaOnUpdate = (fk.onUpdate ?? 'no action').toLowerCase()
        const schemaName = fk.getName()
        const fkKey = `${cfg.name}(${colsFrom.join(',')})->${tableTo}(${colsTo.join(',')})`

        const idx = dbFks.findIndex(
          (d, i) =>
            !usedDb.has(i) &&
            d.cols_from.join(',') === colsFrom.join(',') &&
            d.table_to === tableTo &&
            d.cols_to.join(',') === colsTo.join(',')
        )
        if (idx === -1) {
          fksMissingInCatalog.push(
            `${fkKey} [name=${schemaName}, onDelete=${schemaOnDelete}, onUpdate=${schemaOnUpdate}]`
          )
          continue
        }

        usedDb.add(idx)
        const dbFk = dbFks[idx]

        if (schemaOnDelete !== dbFk.on_delete) {
          onDeleteMismatches.push(
            `${fkKey}: onDelete schema=${schemaOnDelete} vs db=${dbFk.on_delete}`
          )
        }

        if (schemaOnUpdate !== dbFk.on_update) {
          onUpdateMismatches.push(
            `${fkKey}: onUpdate schema=${schemaOnUpdate} vs db=${dbFk.on_update}`
          )
        }

        if (
          schemaName !== dbFk.constraint_name &&
          !isAllowedLegacyFkName(
            fkKey,
            cfg.name,
            colsFrom,
            tableTo,
            colsTo,
            schemaName,
            dbFk.constraint_name
          )
        ) {
          nameMismatches.push(
            `${fkKey}: name schema=${schemaName} vs db=${dbFk.constraint_name}`
          )
        }
      }
    }

    for (const [tableName, dbFks] of dbByTable.entries()) {
      const used = matchedDbByTable.get(tableName)
      dbFks.forEach((d, idx) => {
        if (!used || !used.has(idx)) {
          fksExtraInCatalog.push(
            `${tableName}(${d.cols_from.join(',')})->${d.table_to}(${d.cols_to.join(',')}) [name=${d.constraint_name}, onDelete=${d.on_delete}, onUpdate=${d.on_update}]`
          )
        }
      })
    }

    expect(fksMissingInCatalog).toEqual([])
    expect(fksExtraInCatalog).toEqual([])
    expect(onDeleteMismatches).toEqual([])
    expect(onUpdateMismatches).toEqual([])
    expect(nameMismatches).toEqual([])
  })
})
