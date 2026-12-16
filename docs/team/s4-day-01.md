# S4 Day 1 - External Service and Access Boundaries

- **Owner:** Sonu Singh, Student 4 (S4)
- **Branch:** `docs/s4-01-agree-external-boundaries`
- **Development database:** `schoolhub_dev_s4`
- **Status:** Day 1 design and verification note. Family, payment, and AI features described below are planned unless explicitly recorded as verified evidence.

## 1. Responsibilities and Day 1 objective

Student 4 owns the parent dashboard and linked-child access, admissions and enrollment, fee structures and invoices, Razorpay test-mode payments, payment receipts, leave requests, and role-aware policy retrieval. Student 4 also coordinates the family boundary with Student 1's identity foundation, Student 2's academic records, and Student 3's communication and knowledge-ingestion work.

The Day 1 objective is to agree the external-service, ownership, and data boundaries before implementation. This note therefore:

- defines the application-to-enrollment lifecycle and the actor responsible for each transition;
- separates anonymous applicant access, application status-token access, authenticated parent access, admin access, and signed provider access;
- records configuration names without values or credentials;
- keeps checkout disabled until approved Razorpay test configuration is confirmed;
- defines parent-child authorization and provider retry expectations;
- records AI policy boundaries while deferring AI implementation to the final project phase, subject to mentor approval; and
- distinguishes completed verification from pending provider and integration work.

No family model, API route, provider integration, or AI feature is implemented by this Day 1 task.

## 2. Admission, invoice, payment, and enrollment lifecycle

The planned lifecycle is:

```text
Public application submission
  -> applicant status tracking
  -> admin approval or rejection
  -> one admission invoice on approval
  -> one Razorpay test order for that invoice
  -> verified callback and/or signed webhook capture
  -> paid invoice
  -> transactional student account, parent account, ParentLink, and Enrollment
  -> authorized receipt and linked-child access
```

### 2.1 Public application and tracking

An anonymous visitor may submit `studentName`, `guardianName`, `email`, and `classId`. The server must validate the class, resolve the current `AcademicSession`, create an `Application` with status `submitted`, return an `applicationId` and one-time `statusToken`, and store only the token digest. The application is an applicant record; it is not a `User` account.

The status route requires both the application ID and the matching `X-Status-Token`. The token grants access only to that application's status, note, invoice, and local payment identifier. It is not a login credential and does not grant access to any child or family record.

### 2.2 Admin review and invoice creation

An authenticated admin may review a `submitted` application once and change it to `approved` or `rejected` with a note. Rejection ends the flow: it creates no invoice, payment, account, link, or enrollment.

Approval must locate the `FeeStructure` for the application's session and class with the exact head `Admission`. The backend creates one `Invoice` containing a snapshot of that head and `amountPaise`, linked to the application, with `paid: false`. Approval and invoice creation must succeed together; missing fee setup must not leave a partially approved application.

The reconciled V4 status contracts are:

- `Application.status`: `submitted`, `approved`, `rejected`, or `enrolled`.
- `Invoice`: no status enum; `paid` is a Boolean.
- `Payment.status`: `creating`, `created`, or `paid`.
- `pending` may be returned while the provider payment is not captured, but it is not a stored `Payment` status and does not authorize a receipt or enrollment.

### 2.3 Order, checkout, and verified capture

The payer submits only `invoiceId`. The backend loads the trusted invoice and calculates the order amount from `Invoice.amountPaise`; a client-supplied amount is never accepted. An admission invoice is authorized by its application status token. A student invoice is authorized by an authenticated parent with an active link to that student.

The backend reserves one local `Payment` per invoice with status `creating`, requests a Razorpay test order, then stores the provider order ID and changes the local status to `created`. A successful checkout screen or browser callback is only an input to verification.

Callback verification must validate the HMAC over the saved order ID and provider payment ID using `RAZORPAY_KEY_SECRET`, fetch the provider payment, and require the saved order, exact amount, `INR` currency, and `captured` state. The signed webhook must independently verify the original raw body with `RAZORPAY_WEBHOOK_SECRET` before parsing it.

Both paths converge on one capture operation. In one database transaction, capture must mark the local `Payment` as `paid`, set the provider payment ID and paid time, set `Invoice.paid` to `true`, record the audit/event evidence, and optionally create the payer notification. A duplicate delivery must resolve to the same local payment and must not produce a second receipt or invoice update.

### 2.4 Transactional enrollment

Only an authenticated admin may enroll an application, and only when the application is `approved` and its admission invoice is paid. The selected `Section` must belong to the same `Class` and `AcademicSession`, have available capacity, and accept an unused roll number.

One transaction must create:

1. the student `User`;
2. the parent `User`;
3. the `ParentLink` with the agreed relation;
4. the `Enrollment` with student, session, section, and roll number;
5. `Application.studentId`; and
6. `Application.status = "enrolled"`.

If any step fails, including duplicate email, duplicate roll number, full section, or stale application state, every change must roll back. An existing parent must not be linked merely because an email matches; linking an existing family requires a separate admin verification decision.

## 3. Invoice, payment, and webhook event are different records

| Record | Purpose | Trusted identifier or state | Boundary |
| --- | --- | --- | --- |
| `Invoice` | States what the school charges and how much is due. | Local invoice ID, `amountPaise`, and `paid`. | The server owns the amount. An invoice is not proof that money moved. |
| `Payment` | Records the single attempt/order used to settle one invoice. | Local payment ID, provider order ID, provider payment ID, and `creating`/`created`/`paid`. | One payment is reserved per invoice. A browser callback alone cannot set it to paid. |
| `WebhookEvent` | Records delivery of a signed provider event for retry and replay handling. | Unique provider event ID linked to the local payment. | It is transport evidence, not a second payment. Replays must be idempotent. |

Receipts use the local `Payment` ID, not the provider payment ID. A receipt is available only after the local payment reaches `paid` through verified capture.

## 4. ParentLink-based child authorization

Every child-specific parent request must derive the parent ID from the authenticated JWT and treat the child ID in the path only as a lookup input. Before returning dashboard, academic, invoice, leave, chat, or receipt data, the backend must require:

1. an active parent `User` session;
2. an active `ParentLink` for the exact authenticated parent and requested student;
3. an active student `User`;
4. the relevant active `Enrollment` for academic views; and
5. resource-specific ownership, such as the invoice belonging to that student and the payment payer matching the acting parent where required.

The existing `linked(parentId, studentId)` helper checks an active `ParentLink` and active student account. It does not check enrollment, invoice ownership, payment ownership, teacher authority, or conversation membership; those checks remain mandatory in the relevant service.

Changing a URL, child ID, invoice ID, payment ID, or conversation ID cannot create authority. An unrelated parent must receive a denial without any data from the requested child, invoice, or receipt. An archived link must not authorize current access.

## 5. Team dependencies

| Dependency | Owner | Current availability | Required confirmation or handoff | Impact if unavailable |
| --- | --- | --- | --- | --- |
| Express, configuration, schema, HTTP transaction, audit, and error foundation | S1 | Available | Review external-call and transaction boundaries. | Family routes cannot integrate consistently. |
| `User`, `Login`, `ParentLink`, authentication, and shared user-creation rules | S1 | Models/helpers available; final mounted identity contract still required | Confirm account creation, password hashing, and parent-link administration. | Parent authentication and transactional enrollment remain blocked. |
| Raw webhook body ordering in `src/app.js` | S1 | Placeholder middleware available | Confirm the future S4 webhook receives untouched bytes before JSON parsing. | Razorpay webhook signatures cannot be trusted. |
| `AcademicSession`, `Class`, `Section`, and `Enrollment` | S2 | Base models available | Confirm current-session, active-enrollment, section-capacity, and seat-concurrency helpers. | Application placement and safe enrollment remain blocked. |
| Parent academic projections | S2 | Planned | Confirm child-scoped read service shape. | Parent dashboard would duplicate or bypass academic rules. |
| Notifications and knowledge ingestion | S3 | Planned | Confirm notification failure policy, approved knowledge contract, and role audience fields. | Payment notices and later AI integration remain incomplete. |
| S4 design review | S3 | Pending | Review signatures, child scope, chat child context, and knowledge/query boundary. | Day 1 boundary note lacks the assigned peer review. |
| Integration and merge | S1 | Pending | Review the single Day 1 file after S3 feedback and merge only after approval. | The team cannot rely on the documented boundary. |
| Razorpay test access, AI budget/provider, DNS plan, and project deviations | Mentor with S1 | Pending unless explicitly recorded below | Approve privately; no credentials in repository documentation. | Provider-dependent evidence and AI work remain pending. |

## 6. Configuration names and ownership

Only names from `.env.example` are documented. Values and credentials remain private.

| Variable | Purpose and boundary |
| --- | --- |
| `PORT` | Backend HTTP port. Example configuration uses 5000. |
| `MONGODB_URI` | Private MongoDB connection targeting S4's `schoolhub_dev_s4`; must support transactions. |
| `JWT_SECRET` | Private access-token signing secret; current startup validation requires at least 40 characters. |
| `SEED_PASSWORD` | Private dummy-account seed password; it is not required for this Day 1 document. |
| `PORTAL` | Exact allowed portal origin. |
| `SITE` | Exact allowed public-site origin. |
| `NODE_ENV` | Controls development/production security behavior. |
| `CLOUDINARY_URL` | Private Cloudinary provider configuration; access is unverified. |
| `RAZORPAY_KEY_ID` | Razorpay test key identifier; when present it must begin with `rzp_test_`. |
| `RAZORPAY_KEY_SECRET` | Private Razorpay API credential and checkout-signature secret; backend only. |
| `RAZORPAY_WEBHOOK_SECRET` | Separate private webhook-signing secret; backend only. |
| `OPENAI_API_KEY` | Private proposed AI-provider key; use requires mentor approval. |
| `AI_MIN_SCORE` | Proposed policy-retrieval threshold; example value is 0.45 and requires later tuning. |

`MONGODB_URI`, secrets, tokens, passwords, provider identifiers, and personal data must not be committed, copied into this note, or exposed in screenshots.

## 7. Razorpay test-mode-only policy

Checkout remains disabled until the mentor or authorized owner confirms approved Razorpay test access and all three required settings: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. A missing setting, an unapproved setting, or a key that does not begin with `rzp_test_` must fail closed. Live-mode keys are prohibited.

The API secret and webhook secret authenticate different messages:

- `RAZORPAY_KEY_SECRET` authenticates backend API use and verifies the checkout callback composed from the saved order ID and provider payment ID.
- `RAZORPAY_WEBHOOK_SECRET` verifies Razorpay's signature over the exact raw webhook bytes.

The webhook environment must use an HTTPS URL ending at `/api/v1/payments/webhook`, subscribe to `payment.captured`, preserve raw bytes before JSON parsing, require `X-Razorpay-Signature` and `X-Razorpay-Event-Id`, and process retries idempotently.

### Valid expectations

- The order request contains only an authorized `invoiceId`; the server supplies amount and `INR` currency.
- Test configuration is complete and the key ID is test-mode.
- Callback signature is valid, provider lookup matches the saved order and payment IDs, amount and currency match the invoice, and provider status is `captured`.
- Webhook raw-body signature and event ID are valid, and the event maps to the saved payment.
- A replay of the same valid event returns the same payment outcome without a second receipt, invoice update, or enrollment.
- Receipt access requires the paid local payment and the matching applicant token or authorized linked payer.

### Invalid or pending expectations

- Missing, live, or unapproved configuration: keep checkout disabled and record provider testing as pending.
- Client-supplied amount or unknown request field: reject validation; do not create a paid record.
- Invalid callback or webhook signature: reject; do not change payment or invoice state.
- Mismatched order, provider payment, amount, currency, or non-captured provider state: do not mark paid and do not issue a receipt.
- Missing or conflicting event identity: reject or require reconciliation; never create a second payment result.
- Duplicate delivery for the same event and payment: return the existing result idempotently.
- Order stuck in `creating` after a provider timeout: stop automatic retry and reconcile with S1 before allowing another checkout.
- Unauthorized applicant or parent: deny without exposing invoice, payment, or receipt data.

## 8. Provider and infrastructure status

| Service | Day 1 status | Evidence and remaining boundary |
| --- | --- | --- |
| MongoDB / backend startup | **Verified locally** | S4 reports successful backend startup using a temporary process-level Google DNS workaround. This proves the observed local startup only. A permanent DNS fix is still pending. |
| Razorpay | **Unverified / pending** | No approved test credentials, hosted checkout, provider fetch, or hosted webhook result is claimed in this note. Checkout remains disabled. |
| Cloudinary | **Unverified / pending** | No upload or provider-access result is claimed. |
| OpenAI / AI provider | **Unverified / pending** | No key, embedding, model response, vector search, or generated answer has been tested. |

The private MongoDB target is `schoolhub_dev_s4`. It must use credentials scoped to that database and a replica-set or compatible sharded topology for transactions. Shared, demo, or another student's database must not be used for daily work. No database seed or reset is part of this task.

## 9. Deferred AI policy boundary

Student 4 requests that AI implementation be deferred to the final project phase. This proposal requires mentor approval and does not change official milestones by itself. Admissions, payments, receipts, enrollment, parent authorization, notifications, and communication must remain functional without AI.

If approved later, the knowledge corpus may contain reviewed school policy text only in these categories: `faq`, `admission`, `fee`, `calendar`, and `notice`. Each document must have one audience: `admin`, `teacher`, `student`, `parent`, or `all`. Retrieval must filter active documents by the authenticated caller's role before ranking. The current proposed query contract is for authenticated roles; public visitors do not receive AI-query access unless the mentor approves a separate contract.

Student 3 owns reviewed knowledge ingestion and archive operations. Student 4 owns the proposed provider, privacy, ranking, and query boundary. The agreed `Knowledge` contract must preserve title, category, audience, source chunks, derived vectors, uploader, and archive state without exposing vectors in normal responses.

The corpus and provider request must never contain private student or family data, including names, contact details, IDs, roll numbers, attendance, marks, applications, invoices, payment identifiers, receipts, credentials, or ParentLink records. Human review is required because automated screening cannot identify every private record.

When no active permitted policy provides a relevant answer, the safe response is:

```json
{
  "grounded": false,
  "sources": [],
  "answer": "No verified information. Please contact the school office."
}
```

The AI provider, project key owner, model choice, permitted retention settings, rate limits, total spending cap, and small demonstration budget are all **pending mentor approval**. An empty-index fallback does not prove that AI retrieval works, and no AI capability is claimed by this Day 1 note.

## 10. Completed verification evidence

The following results were manually reported by S4 for the current backend work:

| Check | Observed result | Status |
| --- | --- | --- |
| `npm ci` | 240 packages installed | Pass |
| npm vulnerability report | 0 vulnerabilities reported | Pass |
| ESLint | Exit code 0 | Pass |
| `node --check src/server.js` | Syntax check completed successfully | Pass |
| `GET /api/v1/health` | 200 OK in 78 ms; `data.status` was `up` | Pass |
| `GET /api/v1/unknown` | 404 `NOT_FOUND` in 6 ms | Pass |
| `GET /api/v1/health?extra=1` | 400 `INVALID` in 5 ms | Pass |
| `GET /api/v1/health` with `Origin: https://unapproved.example` | 403 `FORBIDDEN` in 3 ms; message `Origin denied` | Pass |

These timings describe the reported manual runs only and are not performance guarantees. The health response proves that the HTTP handler answered during that run; it is not continuous monitoring of MongoDB, DNS, Cloudinary, Razorpay, or OpenAI.

## 11. Pending decisions, tests, and handoff

The following items remain open:

- permanent DNS resolution fix and confirmation that the temporary process-level workaround is no longer needed;
- mentor-approved Razorpay test account, API key ownership, separate webhook secret, hosted checkout, provider fetch, hosted webhook delivery, invalid-signature evidence, and replay evidence;
- Cloudinary access and upload testing;
- AI schedule, provider, small budget, model, data-retention policy, query limits, and corpus approval;
- S1 confirmation of shared user creation, webhook-parser integration, transaction boundaries, and merge expectations;
- S2 confirmation of current-session, active-enrollment, capacity, and seat-concurrency helpers;
- S3 confirmation of notification behavior, knowledge ingestion contract, policy audiences, chat child context, and peer review of this note; and
- S1 review and merge after S3 feedback and after all review comments are resolved.

Provider-dependent work must remain marked pending until actual approved evidence exists. This note contains no provider credentials or approval claims.
