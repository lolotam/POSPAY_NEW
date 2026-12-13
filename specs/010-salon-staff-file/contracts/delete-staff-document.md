# DELETE — Remove a current staff document

**Path** `/api/hr/staff-documents/{userId}/{documentId}`  
**Handler** `src/app/api/hr/staff-documents/[userId]/[documentId]/route.ts`  
**Disposition** `C`

## Authorization

Apply the [shared authorization and error contract](./list-staff.md#shared-authorization-and-error-contract).

Require authenticated company scope, enabled HR and fresh `manageStaffDocuments`.

Authorized removal remains available for inactive staff.

## Request

| Parameter | Location | Type |
|---|---|---|
| `userId` | Path | UUID |
| `documentId` | Path | Current revision UUID |
| `confirm` | JSON body | Literal `true` |

```http
Content-Type: application/json
```

```json
{
  "confirm": true
}
```

The document UUID identifies the exact revision to remove.

Reject additional fields, caller-selected tenant identity and storage locators.

## Revision handling

After authorization and request validation:

1. Perform an initial lookup using tenant, user and document UUID together.
2. Return `404 DOCUMENT_NOT_FOUND` if the requested revision is unavailable at this lookup.
3. Acquire authoritative staff and document locks.
4. Recheck the previously verified revision.
5. Return `409 DOCUMENT_CONFLICT` if the revision changed between lookup and locked mutation.

Never remove another current revision as a substitute.

## Transactional effects

1. Revalidate the actor, company scope and permission.
2. Capture the private object locator and matching notification identities.
3. After platform integration, release applicable associated generic file rows using the shared guarded helper inside the tenant transaction.
4. Remove associated inbox notifications and reminder claims.
5. Remove the current document.
6. Decrement retained storage exactly once.
7. Write the mandatory tenant audit.
8. Commit once.

The platform release contract is:

```ts
releaseDocumentFiles(
  tx,
  tenantId,
  attachedToType,
  attachedToId,
  authorize,
)
```

The authorization callback must verify expected company ownership and document association, require company scope and enforce fresh `manageStaffDocuments`.

The helper locks matching rows in ID order. A foreign dependency refusal must occur before any file-row deletion.

`Error('FOREIGN_FILE_DEPENDENCIES')` must escape the transaction callback and map to `409 FOREIGN_FILE_DEPENDENCIES` after rollback.

Preserve the current document, storage charge, reminders and stored content on refusal.

## Response

`204 No Content`

```http
Cache-Control: private, no-store
```

No response body.

## Post-commit effects

- Invalidate the storage quota cache.
- Refresh affected inboxes.
- Pass all released internal locators to `deleteObjectIfUnreferenced`.
- Process the removed dedicated private object through the same guarded lifecycle.
- Preserve recoverable cleanup if object removal fails.

A physical cleanup failure after commit does not restore the removed document.

Repeated removal cannot decrement usage twice.

## Errors

Apply all common authentication, authorization and availability errors.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Malformed identifier or request |
| 400 | `DELETE_CONFIRMATION_REQUIRED` | Missing explicit confirmation |
| 404 | `DOCUMENT_NOT_FOUND` | Missing, foreign, mismatched, superseded or already removed revision at initial lookup |
| 409 | `DOCUMENT_CONFLICT` | Revision changed after successful lookup |
| 409 | `FOREIGN_FILE_DEPENDENCIES` | Guarded file-row release refused |
| 500 | `INTERNAL_ERROR` | Transaction or audit failure |

Conflict responses must contain no foreign tenant identity, dependency details or storage information.

This contract governs individual removal. Permanent tenant deletion follows `data-model.md` §11 and does not invoke the individual file dependency guard.

