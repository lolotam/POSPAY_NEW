# Feature Specification: Constant-time password recovery responses

**Feature Branch**: `feat/forgot-password-constant-time`

**Created**: 2026-12-12

**Status**: Draft

**Input**: Make account and staff password recovery responses indistinguishable across account existence, tenant existence, account linkage, rate limiting and email delivery outcomes. Preserve existing recovery behavior and rate limits without introducing infrastructure.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Request account recovery privately (Priority: P1)

As an account holder, I want to request password recovery without revealing whether my email address is registered.

**Why this priority**: The current response time depends on whether the service generates a reset link and contacts the email provider.

**Independent Test**: Submit valid recovery requests for registered and unregistered addresses while the email provider is deliberately slow. Compare responses and verify delivery separately.

**Acceptance Scenarios**:

1. **Given** a registered address, **When** recovery is requested, **Then** the requester receives the generic acknowledgement and the account receives its reset instructions.
2. **Given** an unregistered address, **When** recovery is requested, **Then** the acknowledgement has the same status, body and timing characteristics, and no email is sent.
3. **Given** a slow or failing email provider, **When** recovery is requested, **Then** the acknowledgement remains unchanged and independent of delivery completion.

---

### User Story 2 - Request staff recovery privately (Priority: P1)

As a staff member, I want to recover access without publicly revealing my employer, membership or linkage to a separate account.

**Why this priority**: Staff recovery currently performs different amounts of work depending on tenant, membership and account linkage.

**Independent Test**: Exercise missing and inactive tenants, missing and inactive staff, linked staff and staff-only users. Compare acknowledgements and verify the intended email for each recipient.

**Acceptance Scenarios**:

1. **Given** a missing or inactive tenant, **When** recovery is requested, **Then** the generic staff acknowledgement is returned and no email is sent.
2. **Given** a missing or inactive staff member, **When** recovery is requested, **Then** the same acknowledgement is returned and no email is sent.
3. **Given** an eligible staff-only user, **When** recovery is requested, **Then** the user receives the existing company-scoped reset instructions.
4. **Given** an eligible linked user, **When** recovery is requested, **Then** the user receives account recovery guidance without a staff reset token.
5. **Given** any of these outcomes, **Then** the public response does not distinguish them through status, body or timing.

---

### User Story 3 - Retain recovery request limits (Priority: P1)

As an account holder or staff member, I want repeated recovery requests to remain limited without exposing whether the limit has been reached.

**Why this priority**: Moving delivery outside the response must preserve the protection against excessive recovery emails.

**Independent Test**: Submit four requests within one hour, including overlapping requests, and verify the number of permitted deliveries and the response contract.

**Acceptance Scenarios**:

1. **Given** three attempts within the current window, **When** another request arrives, **Then** it receives the same acknowledgement without triggering recovery work.
2. **Given** an expired window, **When** a new request arrives, **Then** the normal allowance becomes available again.
3. **Given** an unsuccessful lookup or delivery, **Then** the attempt still counts toward the existing limit.

### Edge Cases

- Concurrent requests for the same recovery identity.
- Email addresses differing only in normalized letter case.
- The same staff email belonging to different companies.
- Missing signing configuration, lookup errors, signing errors and email delivery rejection.
- A linked account whose saved email differs from the requested staff email.
- Unsupported or absent locale preferences.
- Invalid JSON, unsupported content type and invalid request fields.
- Application shutdown after acknowledgement and before delivery finishes.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Both recovery endpoints MUST return HTTP 200 for every schema-valid request, regardless of eligibility, throttling or delivery outcome.
- **FR-002**: Each endpoint MUST preserve its existing `SUCCESS_RESPONSE` exactly across all valid-request outcomes.
- **FR-003**: Response completion MUST be independent of account lookup, tenant lookup, staff lookup, account linkage, token generation, message composition and email delivery.
- **FR-004**: Every valid request MUST follow the same response-producing sequence within its endpoint, including rate-limited requests.
- **FR-005**: Account recovery MUST retain its limit of three attempts per normalized email per one-hour window.
- **FR-006**: Staff recovery MUST retain its limit of three attempts per normalized email and tenant slug per one-hour window.
- **FR-007**: The service MUST account for an attempt before acknowledging it. Concurrent requests MUST NOT exceed the existing allowance.
- **FR-008**: Rate-limited requests MUST NOT perform recipient lookups, generate reset tokens or send email.
- **FR-009**: Eligible requests MUST retain existing recipients, reset destinations, token audiences, purposes, expiration periods and language selection.
- **FR-010**: Linked staff MUST receive account recovery guidance without a staff reset token. Missing or inactive recipients MUST receive nothing.
- **FR-011**: Staff recovery MUST preserve tenant isolation and verify active membership within the requested company.
- **FR-012**: Processing failures MUST remain observable internally without exposing secrets, reset links, tokens or recipient details through the response or new logging.
- **FR-013**: Existing request validation responses MUST remain unchanged. Invalid requests MUST NOT initiate recovery processing.
- **FR-014**: The change MUST operate within the existing application runtime without additional services, persistent storage or deployment configuration.

### Key Entities

- **Recovery request**: A normalized email, optional language preference and, for staff, company slug.
- **Recovery allowance**: The existing attempt count and expiration time for a recovery identity.
- **Recovery recipient**: An eligible account or active staff member, including the existing linked-account relationship.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of valid-request cases return HTTP 200 and the exact existing response body for their endpoint, with no outcome-specific application headers.
- **SC-002**: With email delivery delayed by 2,000 ms or held pending, every handler completes before delivery settles.
- **SC-003**: Under identical controlled timing conditions, every valid-request path completes after the same amount of simulated response time, with zero recipient-dependent operations before acknowledgement.
- **SC-004**: In an isolated, warmed runtime with at least 200 interleaved observations per path, each endpoint's pairwise median differences remain within 5 ms and p95 differences within 10 ms, including slow and failing delivery.
- **SC-005**: A simultaneous burst of ten eligible requests for one identity produces exactly three permitted delivery attempts within the window. The fourth and subsequent requests receive indistinguishable acknowledgements.
- **SC-006**: All eligible, ineligible and linked-recipient scenarios produce exactly their expected delivery behavior, including zero cross-tenant deliveries.
- **SC-007**: All existing recovery, localization and linked-account regression tests pass without weakened assertions.

## Assumptions

- Constant-time means no outcome-dependent response work and measurable timing equivalence within the defined bounds. Network scheduling and runtime pauses remain variable.
- The timing thresholds are proposed acceptance targets for an isolated test environment.
- Existing per-process rate-limit persistence and delivery guarantees remain the baseline.

### Dependencies / Out of scope

- Distributed rate limiting, durable delivery queues, automatic retries and additional infrastructure.
- Changes to reset-token consumption, password policies, OTP recovery or registration.
- Changes to public wording, validation contracts, email templates or recovery screens.
- Absolute timing guarantees across different networks, application instances or cold starts.
