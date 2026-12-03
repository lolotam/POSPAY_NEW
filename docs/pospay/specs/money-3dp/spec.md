# Feature Specification: Exact 3-decimal money with Kuwaiti dinar and Gulf defaults

**Feature Directory**: `docs/pospay/specs/money-3dp`
**Feature Branch**: `feat/money-3dp`
**Created**: 2026-12-03
**Status**: Final (owner decisions recorded 2026-12-03; no clarification open)
**Input**: `TASK1_MONEY_BRIEF.md` ("Task-1 — P0 money foundation: 3-decimal money, KWD and GCC defaults")

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sell and get paid to the fils (Priority: P1)

A cashier in Kuwait sells items priced to the fils (for example 1.235 KWD), applies a discount and tax,
takes one or more payments, and later refunds part of the sale. Every amount the cashier, the customer
and the owner see or store is exact to three decimals, and line amounts always add up to the document
total.

**Why this priority**: This is the reason for the feature. Today the product stores and shows two
decimals, so a Kuwaiti price cannot be recorded, and totals drift from their lines.

**Independent Test**: Record a sale with prices 0.005, 1.235 and 10.999 KWD, then read it back from the
sale screen, the receipt and the sales report. All show the same three-decimal values and the total equals
the sum of the lines.

**Acceptance Scenarios**:

1. **Given** a company whose currency is KWD, **When** a sale with lines 0.005, 1.235 and 10.999 is saved, **Then** the stored and displayed total is 12.239 and no line is altered.
2. **Given** a line of 3 units at 1.235 KWD with 5 % tax, **When** the line is totalled, **Then** the net is 3.705, the tax is 0.185 (0.18525 rounded half-up) and the line total is 3.890.
3. **Given** a sale of 10.999 KWD, **When** it is paid with 4.000 in cash and 6.999 by card, **Then** the sale is fully paid with zero remaining, and a payment that leaves 0.001 unpaid leaves the sale partly paid.
4. **Given** a completed sale, **When** one line is refunded, **Then** the refund equals that line's stored total to the fils and the customer, shift and ledger balances move by exactly that amount.
5. **Given** a negative amount (a return or a commission reversal) that falls exactly halfway between two fils, **When** it is rounded, **Then** it rounds away from zero, mirroring the positive case.

---

### User Story 2 - A new company starts in Kuwait, not Sri Lanka (Priority: P1)

A person who registers an account and creates a company gets Kuwaiti dinar as the currency and Kuwait as
the time zone without choosing anything. When they do choose, the currency choices are the Gulf
currencies only.

**Why this priority**: The product is sold in Kuwait and the Gulf. Sri Lankan defaults put the wrong
currency on every new company's prices, receipts and ledgers.

**Independent Test**: Register an account and create a company without touching the currency or time-zone
fields; the company shows KWD and Kuwait time. Open every currency chooser and count the options.

**Acceptance Scenarios**:

1. **Given** a new account and a new company created with no explicit choice, **When** they are saved, **Then** their currency is KWD and their time zone is Asia/Kuwait.
2. **Given** any screen that lets a user choose a currency for a company or an account, **When** the list opens, **Then** it offers exactly the supported Gulf currencies. The supported list is exactly KWD, BHD, OMR, SAR, AED and QAR (owner decision, 2026-12-03). Nothing is converted: no existing data is carried over. Subscription billing and the account wallet keep one fixed billing currency (the original product's) until the billing rework and are not offered as a choice; a company created for a country outside the Gulf receives KWD.
3. **Given** a request that names an unsupported currency, **When** it is submitted, **Then** it is rejected with a clear message and nothing is saved.
4. **Given** an appointment or report for a company with no time zone recorded, **When** a time is computed, **Then** Kuwait time is used.

---

### User Story 3 - Each currency shows its own decimals (Priority: P2)

A company in Saudi Arabia, the Emirates or Qatar sees two decimals; a company in Kuwait, Bahrain or Oman
sees three. This holds on every screen, receipt, export and message that shows money.

**Why this priority**: Showing a riyal amount with three decimals, or a dinar amount with two, is wrong on
a receipt and confuses customers. It depends on story 1 being in place.

**Independent Test**: Show the amount 1234.5 for a KWD company and for a SAR company on the same screen;
the first reads 1,234.500 and the second 1,234.50.

**Acceptance Scenarios**:

1. **Given** a KWD, BHD or OMR company, **When** any amount is displayed or printed, **Then** it has exactly three decimals.
2. **Given** a SAR, AED or QAR company, **When** any amount is displayed, entered or calculated, **Then** it has exactly two decimals and is rounded half-up to two decimals before it is stored.
3. **Given** a percentage, a quantity or an exchange rate, **When** it is displayed, **Then** its own precision is used, not the currency's.

---

### User Story 4 - Payroll, commissions and reports agree (Priority: P2)

An owner runs payroll, pays commissions and reads daily, shift and ledger reports. Every sum equals the
sum of the rows it is built from, to the fils.

**Why this priority**: Staff pay and accounting are where small rounding errors become disputes.

**Independent Test**: Build a pay period and a day of sales from fils-level amounts, then compare each
report total with a hand-added sum of its rows.

**Acceptance Scenarios**:

1. **Given** a base salary of 500 KWD and 5 % commission on sales above 500, **When** sales are 1,000 KWD, **Then** the commission is exactly 25.000.
2. **Given** salary components and deductions with fils values, **When** a salary slip is computed, **Then** net pay equals gross pay minus deductions exactly, and the payroll run total equals the sum of its slips.
3. **Given** a day with sales, returns and several payment methods, **When** the shift is closed, **Then** expected cash, counted cash and the difference are exact to the fils and a difference of 0.001 is reported, not hidden.
4. **Given** posted sales and purchases, **When** the ledger is read, **Then** total debits equal total credits exactly.

---

### User Story 5 - Vehicle businesses get the same exact money (Priority: P3)

A car service workshop or a dealership (work orders, parts, labour, insurance estimates, vehicle sales,
imports, dealer payments) records and sees amounts with the same precision rules as a shop or a
restaurant.

**Why this priority**: The owner decided to keep the vehicle modules; they must not be left on two decimals.

**Independent Test**: Create a work order with a part at 1.235 KWD and labour at 0.005 KWD per hour and read
its totals.

**Acceptance Scenarios**:

1. **Given** a work order with parts and labour priced to the fils, **When** it is totalled and invoiced, **Then** every amount keeps three decimals and the invoice equals the work order.
2. **Given** a vehicle sale, an import cost sheet or a dealer payment, **When** it is saved and read back, **Then** no amount has lost its third decimal.

### Edge Cases

- An amount exactly halfway between two minor units (0.0005 KWD, 0.005 SAR), positive and negative.
- The smallest amount (0.001 KWD) as a price, a payment, a refund and a ledger line.
- A discount given as a percentage whose result has more than three decimals; a document-level discount that must be shared across lines without losing or creating a fils.
- Tax included in the price versus added on top; several taxes on one line.
- A split payment whose parts must equal the total; an overpayment turned into customer credit.
- A partial refund of a discounted, taxed line.
- A quantity with three or four decimals (weighed goods, recipe ingredients) multiplied by a fils price.
- The largest amount a field can hold: it is rejected with a message, never silently cut.
- A value typed with more decimals than the currency allows (1.2345 KWD, 1.235 SAR).
- A company whose recorded currency is not one of the supported ones.
- A two-decimal company and a three-decimal company owned by the same account, opened side by side.
- A payment provider that only accepts two decimals.
- Very large ledger totals (many billions) that still need three decimals. Decided (owner, 2026-12-03): ordinary money fields hold up to eleven whole-number digits; the ledger, payment, bank, budget, shift-closing, dealer and vehicle-import fields that hold twelve or thirteen today keep thirteen.

## Requirements *(mandatory)*

### Functional Requirements

**Storage and precision**

- **FR-001**: The system MUST store every money amount with three decimal places, in every module, including car service, dealership and insurance records. Exception (owner decision, 2026-12-03): per-message provider costs, which are already finer than three decimals, keep their precision. Unit costs are money with three decimals.
- **FR-002**: The system MUST classify every numeric field as money, quantity, rate, percentage or other, and MUST leave non-money fields at their present precision. The classification is the column inventory that accompanies this specification.
- **FR-003**: No money field may be able to hold a smaller whole-number amount after the change than before it. (Owner decision, 2026-12-03: two widths, so nothing narrows.)
- **FR-004**: An amount too large for its field MUST be rejected with a clear error; it MUST NOT be truncated, wrapped or rounded to fit.

**Currencies and defaults**

- **FR-005**: The default currency for new accounts, companies, price lists, ledgers and payment records MUST be the Kuwaiti dinar (KWD).
- **FR-006**: The supported currencies MUST be the six Gulf currencies: KWD, BHD and OMR with three decimals; SAR, AED and QAR with two. (Owner decision, 2026-12-03.)
- **FR-007**: Currencies shipped by the original product (LKR, USD and the others) MUST NOT be offered as defaults or as choices for a company or an account. By owner decision (2026-12-03) three things are outside this requirement until their own tasks: subscription billing and the account wallet, which keep one fixed billing currency independent of the account's display preference; and vehicle-import cost sheets, which keep their purchase currency and home-country duties as they are.
- **FR-008**: The system MUST reject an unsupported currency wherever a currency is submitted. A company created for a country outside the Gulf receives KWD; the default country for new accounts and companies is Kuwait.
- **FR-009**: The default time zone for new accounts and companies, and the fallback when none is recorded, MUST be Asia/Kuwait.

**Calculation**

- **FR-010**: All money arithmetic MUST be exact decimal arithmetic. No result may depend on binary floating-point behaviour.
- **FR-011**: Rounding MUST be half-up to the currency's decimals, and for negative amounts half away from zero, so that a refund is the exact mirror of its sale.
- **FR-012**: Rounding MUST happen at defined points and nowhere else. Decided (owner, 2026-12-03): rounding is half-up (away from zero) on each line and on each line's tax; document totals are the sum of the rounded lines. When one line carries several taxes included in its price, the total included tax is found once and shared among them so that the parts add up to it exactly (largest remainder first). A partial-quantity refund is the stored line amount × returned quantity ÷ sold quantity, and the last return of a line takes whatever remains, so partial refunds add up exactly to the stored line.
- **FR-013**: A document total MUST equal the sum of its stored line amounts; a split payment's parts MUST equal the amount paid; a shared (document-level) discount MUST be distributed so that the parts sum to the whole.
- **FR-014**: The number of decimals used in any money calculation or display MUST come from the currency in use, never from a fixed "2".
- **FR-015**: There MUST be exactly one place in the product that defines rounding, money arithmetic and money formatting; every money calculation and every money display MUST go through it.

**Display and entry**

- **FR-016**: Every screen, receipt, printout, export, notification and report MUST show money with the currency's decimals (three for KWD, BHD, OMR; two for SAR, AED, QAR).
- **FR-017**: Money entry fields MUST accept up to the currency's decimals and MUST reject or flag extra decimals instead of silently dropping them.
- **FR-018**: The change MUST NOT alter the layout, styling or structure of any screen; only the values and their formatting change.

**Integrity checks**

- **FR-019**: The system's own consistency checks (sales against lines, payments against sales, debits against credits, shift expected against counted) MUST compare to the minor unit, with no tolerance wider than zero.
- **FR-020**: Amounts sent to or received from an outside payment provider MUST follow that provider's format without changing the amount stored.

**Proof**

- **FR-021**: Automated tests MUST cover line totals, tax, discounts, split payments, refunds and returns, payroll and commission amounts and report sums, using values that two decimals cannot hold (0.005, 1.235, 10.999).
- **FR-022**: An automated check MUST fail if a money field is ever again created with fewer than three decimals.

### Key Entities

- **Currency**: A supported currency: its code, its English and Arabic names, its symbol and its number of decimals (three or two).
- **Money amount**: A value in one currency, exact to that currency's decimals. Appears as prices, line amounts, taxes, discounts, totals, payments, refunds, balances, salaries, commissions and ledger debits and credits.
- **Quantity, rate, percentage**: Numbers that are multiplied with money but are not money; they keep their own precision.
- **Company and account**: Each records one currency and one time zone; these drive every calculation and display for that company or account.
- **Document and line**: Sales, returns, purchases, orders, work orders, estimates, layaways and their lines; the place where rounding rules apply.
- **Column inventory**: The list of every numeric field with its class and target precision ([column-inventory.md](./column-inventory.md)).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100 % of the fields classified as money in the inventory hold three decimals; 0 remain at two. (The only exception is the one FR-001 names.)
- **SC-002**: A sale, a purchase, a work order, a salary slip and a ledger entry built from 0.005, 1.235 and 10.999 KWD are stored and read back with no digit changed.
- **SC-003**: In the money test suite, every document total equals the sum of its lines and every report total equals the sum of its rows, with a difference of exactly 0.000.
- **SC-004**: A new account and a new company created without any choice show KWD and Kuwait time in 100 % of cases.
- **SC-005**: Every currency chooser offers the supported Gulf currencies and nothing else.
- **SC-006**: The same amount shows three decimals for a KWD, BHD or OMR company and two for a SAR, AED or QAR company on every money screen checked.
- **SC-007**: The worked example of the product requirements holds: 5 % commission on 500 KWD of qualifying sales is 25.000 KWD exactly.
- **SC-008**: No screen changes layout or styling as a result of this feature.
- **SC-009**: No Sri Lankan rupee or Colombo default remains anywhere a new record takes its default from.

## Assumptions

- **Owner decisions.** All reserved decisions were answered by the owner on 2026-12-03 (he chose the recommended option each time); the requirements and expected values above are final. The record, with the alternatives that were not chosen, is in research.md.
- **The account wallet and subscription billing are denominated in the original product's currency today**, independent of this feature. By owner decision they stay in that one fixed billing currency until the billing rework, and a wallet balance is always labelled with it, never with the account's display preference.
- **Vehicle import cost sheets mix currencies** (the purchase currency and the original product's home-country duties). This feature keeps their amounts exact; it does not convert or relabel them.

- **No data to convert.** Owner decision D7: no production database is carried over, so no stored amount or currency needs conversion. The scale migration therefore keeps every stored value exactly, and a populated table is physically rewritten under an ACCESS EXCLUSIVE lock; the rewrite time and the lock are paid on a developer database only.
- **Single currency per company.** Multi-currency selling and exchange-rate conversion are not part of this feature (the product requirements place them in the last phase).
- **Payment providers are unchanged.** Replacing the current card provider with a Gulf provider is a later task; this feature only keeps stored amounts exact.
- **The landing pages and shared screen components are owned by other work streams** and are not changed here; anything this feature needs from them is raised with the owner.
- **Language and layout are unchanged.** Arabic and right-to-left support are separate roadmap tasks; Arabic currency names are recorded now for later use.
- **Internal representation (owner decision, 2026-12-03):** how amounts are represented inside the software is recorded in research.md; it does not change any behaviour described here.
- **Cost precision (owner decision, 2026-12-03):** unit costs are money with three decimals; exchange rates, loyalty-point factors and per-message provider costs keep their present, finer precision.
- **Time-zone lists** keep world time zones as choices; only the default and the fallback change.
