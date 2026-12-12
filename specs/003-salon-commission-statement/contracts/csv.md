# CSV Contract: Salon Commission Statement

**Endpoint**: `GET /api/salon-statements/{id}/export`

## 1. Access and transport

- Require company-wide `manageCommissions`.
- Resolve the statement by authenticated tenant, salon origin and statement UUID.
- Reuse the authorized persisted evidence projection.
- Read the complete statement independently of screen pagination.
- Use one consistent database snapshot for the exported header and memberships.
- Return `Content-Type: text/csv; charset=utf-8`.
- Return `Content-Disposition: attachment` with a server-generated safe filename.
- Return `Cache-Control: private, no-store`.
- Encode UTF-8 with a leading BOM for spreadsheet compatibility.
- Use comma-separated fields and CRLF record endings.

Filename example:

```text
salon-commission-PAY-000123-2026-11-e1.csv
```

Do not place employee-supplied text in the filename.

## 2. Record structure

Use one header row with stable English machine-readable column names.

```csv
record_type,statement_id,statement_number,edition,employee_id,employee_name,month,currency,status,disposition,event_id,event_type,event_time_utc,business_date,posting_timezone,earning_branch_id,event_branch_id,source_sale_id,source_line_id,event_sale_id,event_line_id,item_id,share_bps,original_earning_id,original_earning_date,commission_amount,carry_source_id,carry_source_number,carry_source_month,carry_source_edition,carry_amount,event_count,gross,deductions,net,carry_in,exact_due,payable,settled,rounding_difference,created_by,created_at_utc,approved_by,approved_at_utc,paid_by,paid_at_utc,payment_method,payment_reference,auto_posted,posting_note,voucher_type,voucher_id
```

Every record has the same column count.

| Record type | Count | Purpose |
|---|---:|---|
| `STATEMENT` | 1 | Statement identity and lifecycle evidence |
| `EVENT` | One per included event | Complete immutable earning, return or void evidence |
| `CARRY` | One per included carry source | Original carried statement and signed imported amount |
| `TOTAL` | 1 | Financial reconciliation, actual payment and posting evidence |

Repeat statement identity, employee identity, month, currency, state and edition on each row.

Leave inapplicable fields empty. Do not manufacture zeroes for absent payment or approval information.

## 3. Ordering

1. `STATEMENT`.
2. `EVENT` rows ordered by `posted_at`, then event UUID.
3. `CARRY` rows ordered by source month, source edition, then source UUID.
4. `TOTAL`.

The order must remain deterministic for frozen evidence.

## 4. Financial precision

- `commission_amount`, `carry_amount`, `gross`, `deductions`, `net`, `carry_in`, `exact_due` and `rounding_difference` use three decimal places.
- `payable` and `settled` use the applicable currency precision.
- `event_count`, `edition` and `share_bps` are unformatted integers.
- Numeric fields use Latin digits and a period as decimal separator.
- Negative numeric values retain their numeric minus sign.
- No thousands separators, currency symbols or localized numeric formatting are permitted.

Example:

```text
net = 10.005
carry_in = 0.000
exact_due = 10.005
payable = 10.01
settled = 10.01
rounding_difference = 0.005
```

## 5. Lifecycle evidence

| Statement condition | Required export behavior |
|---|---|
| DRAFT | Explicit `DRAFT`, creator evidence, current draft membership and totals |
| APPROVED payable | Frozen evidence, approver and approval time, payable amount |
| APPROVED closed zero | `closed_zero`, exact zero, no payment or voucher fields |
| APPROVED carried | `carry_forward`, signed exact amount, no payment or voucher fields |
| PAID with ON | Transfer evidence, true posting outcome and voucher identity |
| PAID with OFF | Transfer evidence, false posting outcome, `posting skipped: auto-post off`, empty voucher fields |

A supplemental edition retains its original attribution month and separate statement number.

## 6. Escaping and spreadsheet safety

Apply CSV escaping after classifying fields as trusted numeric values or untrusted text.

- Quote fields containing commas, quotation marks, CR or LF.
- Escape embedded quotation marks by doubling them.
- Preserve Arabic and English Unicode text.
- Prefix untrusted text with a single apostrophe when its first effective character could trigger a spreadsheet formula, including `=`, `+`, `-`, `@` and leading control characters.
- Inspect leading whitespace and control characters before the formula check.
- Do not apply formula-text escaping to server-validated signed numeric fields.
- Preserve dates as `YYYY-MM-DD` and instants as ISO 8601 UTC timestamps.

Apply text protection to employee names, bank references and every other untrusted textual value.

## 7. Reconciliation invariants

The exported file must satisfy:

```text
EVENT row count = event_count
sum(EVENT.commission_amount) = net
sum(CARRY.carry_amount) = carry_in
gross - deductions = net
net + carry_in = exact_due
settled - exact_due = rounding_difference, when paid
```

No event or carry source may appear twice.

A draft file identifies the persisted draft evidence at export time. An approved file does not incorporate later ledger activity.

## 8. Acceptance fixtures

Test all of the following:

- Arabic names and mixed Arabic/English text.
- Names containing commas, quotes and line breaks.
- Text beginning with formula characters or leading whitespace and control characters.
- A negative numeric clawback.
- Zero-value earnings.
- Cross-branch and cross-month reversal references.
- Multiple incoming carry sources.
- Primary and supplemental editions.
- Each lifecycle and posting outcome.
- At least 1,000 events with screen pagination enabled.
- Unauthorized and cross-tenant export attempts.
