# Source inventory

Read [booking and settlement](evidence/booking-commissions.md), [staff, attendance and leave](evidence/people.md) and [deposit, payroll and gates](evidence/financial-gates.md). [Historical salon baseline](../../../pospay/user-journeys/salon/baseline.md) contains stations 4.1–4.6. [Station handoff](../../../pospay/handoff/04-SALON.md) indexes 4.7–4.13. The nine specifications have 315 numbered story cases, including 110 plain-numbered 010 and 011 cases omitted by the older formatted-Given extraction. Keep the 94 success criteria separately. Neither set includes all edge prose or substitutes for original contracts.

| Package | Inputs | Source leads | Pages | Endpoints | Test leads | Migration leads |
| --- | --- | --- | --- | --- | --- | --- |
| SALON | `COMM` | 12 | 2 | 7 | 5 | `0160_salon_commission_statements` |
| COMM | `GL`, `HR` | 101 | 5 | 18 | 70 | `0158_salon_automatic_commission`, `0160_salon_commission_statements`, `0052_commission_payout_salary_slip_fk`, `0153_salon_commission_plans` |
| HR | `ACL`, `FILE` | 55 | 20 | 14 | 23 | `0165_salon_staff_documents` |
| BOOK | `HR` | 30 | 4 | 6 | 19 | `0178_service_appointments` |
| DEP | `BOOK`, `PAY` | 34 | 1 | 5 | 50 | `0182_service_deposits` |
| PAYROLL | `LEAVE`, `COMM` | 51 | 10 | 19 | 27 | `0186_salon_payroll`, `0051_hr_payroll_module` |
| ATT | `HR` | 74 | 7 | 17 | 75 | `0170_salon_qr_attendance`, `0174_salon_attendance_controls` |
| LEAVE | `ATT` | 50 | 5 | 16 | 40 | `0176_salon_leave_overtime` |
| SALQA | `PAYROLL`, `DEP`, `SALON` | 149 | 15 | 35 | 183 | `0051_hr_payroll_module`, `0145_salon_business_type`, `0149_salon_item_kind`, `0152_salon_sale_item_performers`, `0153_salon_commission_plans`, `0158_salon_automatic_commission`, `0160_salon_commission_statements`, `0165_salon_staff_documents`, `0170_salon_qr_attendance`, `0174_salon_attendance_controls`, `0176_salon_leave_overtime`, `0186_salon_payroll` |

## How to trace

Use a qualified task or requirement key in [the trace](TRACEABILITY.json). Follow ref to the original clause, units for priority, role, business inputs and holds, package for API, UI, schema and tests, and primary for the responsible closure contract. Each original belongs to one primary phase. Cross-cutting work can reference it without adding a task. The unit graph can refer to IDs outside the salon set. Resolve those in the central registry. Historical status signals, automated associations and call extracts are leads. A shared page may be misclassified by name (notably appointments vs service-appointments). Inspect the guarded page and handler.

## Shared boundaries

Account entry, subscription, tenant cookies, authorized branch and business-type filters precede the sidebar. File storage and notifications require controlled substitutes. Roles and subscription gates must be tested via direct API as well as hidden links. Catalog, tax, stock and price lists apply only to qualifying lines. Cash session, gift liability, customer advances, returns, settlement and payroll lock ordering are common financial writers. Confirm a unique idempotent result and reconcile the entire voucher set after retry or abort. Keep optional industry screens outside salon acceptance unless explicitly activated.
