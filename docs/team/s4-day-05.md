# S4 Day 5 — Consolidated backend integration proof

- Student: Sonu Singh (S4)
- Branch: `feature/s4-d05-backend-integration-proof`
- Approved revised HEAD: `7b73ce815b33dfeb32177765ce07dffc45b2a896`
- Committed tree: `f7e656db28dd6ac8dec9ea3f324ae762287c2331`
- Previous approved baseline: `c99cd0f11034e342ed4a02df858555f71398653a`
- Repository: School-Hub-Backend. Origin: https://github.com/dishantsaini25/School-Hub-Backend.git

## Evidence and execution boundary

**PASS — Day 5 technical verification accepted by Nikhil.** The feature branch is based on the approved revised HEAD. The working tree was clean at preparation entry, develop and cached origin/develop matched the approved commit, and ancestry verification returned exit 0. PRs #25–29 are incorporated. The accepted local runtime results are 643/643 regression tests, 90/90 original Postman requests, 1/1 supplemental request and 332 collection assertions. All four Day 5 deliverables are uncommitted. This document is a post-verification reconciliation of the recorded evidence. No further runtime or Git operation is authorized by this document.

Four stash identities preserved:

| Stash | SHA |
| --- | --- |
| 0 | `fdac2e67821b6d2931d78760b5733474ff645dac` |
| 1 | `9cfd75d8c302263a849164943033f58dfd0e08c8` |
| 2 | `6553af7cc7b4dcf4a3bb659ac37baac668d91142` |
| 3 | `fa174e13842aff7b3873fc7dbde3049b2946d474` |

### Revised baseline changes

| Path | Change and implication for S4 |
| --- | --- |
| `export.js` | New metadata exporter. Imports contract and model registry and serializes API/model/form metadata. No database connection or listener. Useful for inventory. |
| `docs/ERD.md` | New ERD for 36 model mappings and reference/index relationships. Use schema definitions as authoritative for behavior. |
| `docs/postman/s1-day5.postman_collection.json` | S1 collection with per-request assertions and disabled default execution. S4 uses compatible conventions. |
| `scripts/postman/s1-day5-plan.json` | S1-specific plan and fixture approvals. |
| `scripts/postman/s1-day5-run.mjs` | S1-specific runner verifies collection fingerprint, uses disposable replica and binds loopback, and includes outbound guard and cleanup. It is not a generic S4 runner. Its execution approval does not transfer. |
| `src/services/media.service.js` | Media upload targets schoolhub asset folder and reports sanitized diagnostic categories. No Family routes or model contract affected. |
| `test/s1-day4.test.js` | Expands upload response/failure assertions. The revised full regression was subsequently executed and passed 643 tests. |

No S4-owned source path changed from the prior approved baseline to this revision.

## Day 4 review reconciliation

REV-025-01 accepted and closed. REV-025-02 authorized only payment service and payment test corrections. The published correction commit `e3f04ec6cbed3913fd7f9d5827390a19698b7666` is an ancestor of the current baseline (exit 0). Both merged file blobs match the tested correction exactly:

- `src/services/payment.service.js` — `70105881bfd61924a88de01891d5c774e1a8dc12`.
- `test/payment.test.js` — `6b2598d3acb472c2e80dc809a1e9dcc5699d11d6`.

Previous evidence: 66 payment, 45 contract/migration/additive and 605 full regression tests passed, zero failures/skips, syntax/lint passed on the correction candidate. GitGuardian passed on that published correction. These results are historical MOCKED evidence for the earlier tested candidate, with exact unchanged payment files now verified. The reported 627/627 on an earlier integrated baseline is historical and has not been reproduced against this revised HEAD.

| Topic | Merged source and historical evidence |
| --- | --- |
| Callback payment verification | `paymentVerificationProvider.fetchPayment(providerId)` uses Razorpay SDK after test credentials, payer authorization and HMAC; authoritative amount/currency/order/payment identity/status/captured flag checked. Provider call outside write retry. Test verifies exact SDK identifier, pending/captured/malformed and sanitized failure. |
| Webhook | `app.js` mounts express.raw for JSON before general JSON parser; separate secret verifies raw bytes before DB lookup; local test credentials required; captures only valid event entity, duplicate event ownership enforced. Tests cover altered raw bytes, config denial and concurrent signed callbacks. |
| Atomic capture | `runWrite` changes Payment and Invoice, custom audit, notification (when payer set), WebhookEvent as applicable. Paid replays preserve timestamp; duplicate key retry handles event ownership. Tests cover rollback and concurrency. |
| Receipt | `readPaymentReceipt` validates payer via linked parent/session or private applicant token, confirmed paid state and stored amount; returns receiptNo, amountPaise, paidAt, currency. Tests cover unrelated guardians/applicants and missing/archived/inconsistent records. |

These rows describe historical Day 4 and preparation-stage evidence. Day 5 independently verified the revised baseline with mocked providers, as recorded below. The student reported Razorpay test credentials are configured. Values and correctness were not inspected. Actual provider acceptance remains pending. Hosted webhook configuration and provider delivery are deferred until an authorized deployment phase and require the corresponding test-environment secret. Live payments are outside the accepted scope.

## Metadata export and owned API inventory

PASS — `node export.js <unique-temporary-directory>` exported **196 unique operations, 36 models, 74 forms**. Contract verification confirmed 163 frozen operations and 33 approved additions, eight native router groups, one API mount and all 31 Family operations. The S1 exporter is compatible with the accepted S4 baseline. The export imports only contract/validator/model metadata. No environment secrets, provider requests, listener or DB connection. The second preparation export ran with collection validation in one isolated process and removed its generated api.json, models.json and forms.json and its own empty temporary directory. The first temporary export was sandbox-scoped and unavailable to a later command. No project export files were written.

All 31 Family entries in `src/contracts/family.contract.js` match the method/path order in `src/routers/family.router.js`; controllers use shared requestContext and response utilities. All paths below are relative to /api/v1. Body/query schemas are strict. A path :id must be a 24-character lowercase hex ObjectId. Required body keys are listed, ? denotes optional. Optional sessionId uses current session when absent; page/limit default 1/25 (bounds 1–10000/1–100). Logs and token values are private. Success envelope is {success:true,message:"OK",data}; paginated routes also include pagination {page,limit,total,totalPages}. Errors include success:false, code, message, fieldErrors. General authentication and invalid input rules apply to every applicable operation.

| # | Operation | Access | Body or headers | Query | Success / data | Negative or isolation expectation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /parent/children` | parent | — | — | 200 / ParentLink[] with student name | 401 missing bearer; 403 wrong role; 400 unknown query; excludes archived links/students, orphan and non-student references |
| 2 | `GET /parent/children/:id/leaves` | parent | — | — | 200 / LeaveRequest[] | 403 unrelated/archived link or student; 400 malformed ID; other guardian’s requests excluded |
| 3 | `GET /parent/children/:id/invoices` | parent | — | — | 200 / Invoice[] | 403 unrelated child; 400 malformed ID; other child's invoices excluded |
| 4 | `GET /parent/children/:id/dashboard` | parent | — | sessionId | 200 / name, section, rollNo, attendancePercent, latestResult, assignments, duePaise | 403 unlinked; 404 missing session/enrollment; 400 malformed ID/query |
| 5 | `GET /parent/children/:id/attendance` | parent | — | sessionId | 200 / days, percentage, records[] | 403 unlinked; 404 no enrollment; archived and another child's rows excluded |
| 6 | `GET /parent/children/:id/timetable` | parent | — | sessionId | 200 / Timetable[] | 403 unlinked; 404 no enrollment; unrelated section/session excluded |
| 7 | `GET /parent/children/:id/exams` | parent | — | sessionId | 200 / Exam[] | 403 unlinked; 404 no enrollment; unrelated section excluded; schedules include unpublished exams |
| 8 | `GET /parent/children/:id/results` | parent | — | sessionId | 200 / published paper scores, percentage, grade[] | 403 unlinked; 404 no enrollment; unpublished/other student's marks excluded |
| 9 | `GET /parent/children/:id/teachers` | parent | — | sessionId | 200 / Allocation[] with names | 403 unlinked; 404 no enrollment; other section/archived allocation excluded |
| 10 | `GET /parent/children/:id/assignments` | parent | — | sessionId | 200 / Assignment[] with submission | 403 unlinked; 404 no enrollment; draft assignments and other student's submissions excluded |
| 11 | `GET /parent/children/:id/progress` | parent | — | sessionId | 200 / results[], monthly[] | 403 unlinked; 404 no enrollment; monthly totals and published marks scoped |
| 12 | `POST /parent/children/:id/leaves` | parent | fromDate, toDate, reason | — | 201 / LeaveRequest | 400 invalid dates/reason; 403 unlinked; 404 no enrollment; 409 pending overlap |
| 13 | `GET /parent/payments` | parent | — | — | 200 / Payment[] | 401 no bearer; 403 wrong role; other/unset payers excluded |
| 14 | `GET /admin/fee-structures` | admin | — | page, limit | 200 / FeeStructure[] + pagination | 401/403 auth; 400 invalid page/limit; active only |
| 15 | `GET /admin/fee-structures/:id` | admin | — | — | 200 / FeeStructure | 404 missing/archived fee; 400 malformed ID |
| 16 | `POST /admin/fee-structures` | admin | sessionId, classId, head, amountPaise | — | 201 / FeeStructure | 400 invalid amount/reference; 409 duplicate active key; 403 wrong role |
| 17 | `PATCH /admin/fee-structures/:id` | admin | sessionId?, classId?, head?, amountPaise? | — | 200 / FeeStructure | 400 invalid reference/amount; 409 conflicting active key; 404 archived fee |
| 18 | `DELETE /admin/fee-structures/:id` | admin | reason | — | 200 / FeeStructure | 400 missing reason; 404 already archived; 403 wrong role |
| 19 | `GET /admin/invoices` | admin | — | page, limit | 200 / Invoice[] + pagination | 401/403 auth; 400 invalid pagination; V4 list includes archived invoices |
| 20 | `POST /admin/invoices` | admin | studentId, feeId, dueDate | — | 201 / Invoice | 400 caller-supplied amount/head or class mismatch; 404 missing enrollment/fee/section; 403 wrong role |
| 21 | `GET /public/classes` | public | — | — | 200 / Class[] | 400 unexpected query; archived classes excluded |
| 22 | `POST /public/applications` | public | studentName, guardianName, email, classId | — | 201 / applicationId, statusToken | 400 invalid email/class/body; 404 missing active class/current session; 409 existing user email; 429 sixth request |
| 23 | `GET /public/applications/:id/status` | applicant | — | — | 200 / status, note, invoice, paymentId | 403 absent/wrong/modified/cross-application token; 400 malformed ID; 429 request 31 |
| 24 | `GET /admin/applications` | admin | — | page, limit | 200 / Application[] + pagination | 401/403 auth; 400 invalid pagination; token hash excluded |
| 25 | `PATCH /admin/applications/:id/status` | admin | status, note | — | 200 / Application | 400 bad status/note; 404 missing exact Admission fee; 409 already reviewed; 403 wrong role |
| 26 | `POST /admin/applications/:id/enroll` | admin | sectionId, rollNo, studentEmail, studentPassword, parentPassword | — | 201 / Enrollment | 409 unpaid/rejected/already enrolled/full section or email/roll conflict; 400 section/class/session mismatch; 403 wrong role |
| 27 | `POST /ai/query` | any | question | — | 200 / answer, grounded, sources[] | 401 missing/invalid session; 400 sensitive/invalid question; 429 ninth request; 500 provider/malformed vectors; 200 fallback |
| 28 | `POST /payments/orders` | payer | invoiceId | — | 201 / paymentId, orderId, keyId, amount, currency | 403 unrelated payer; 400 invalid body/amount; 409 paid/conflicting/reserved/config; 500 provider failure |
| 29 | `POST /payments/verify` | payer | razorpay_order_id, razorpay_payment_id, razorpay_signature | — | 200 / paymentId, status | 400 invalid signature/proof; 403 unrelated payer; 409 state/config; 500 provider failure |
| 30 | `POST /payments/webhook` | signed | raw JSON + X-Razorpay-Signature + X-Razorpay-Event-Id for capture | — | 200 / paymentId, status or null | 400 invalid raw HMAC/event/entity; 409 missing/live API configuration or conflicting event; no bearer required |
| 31 | `GET /payments/:id/receipt` | payer | — | — | 200 / receiptNo, amountPaise, paidAt, currency | 403 unrelated payer; 400 malformed ID/amount; 404 unavailable payment/invoice; 409 pending/inconsistent |

Access details: parent/admin require bearer with active Login and User; authenticated any accepts four roles; public is anonymous; applicant requires X-Status-Token verified by digest; payer accepts authenticated parent or applicant token and checks invoice ownership and recorded payer; signed verifies raw HMAC independently. Parent/child services use linked(), and payment history/receipts belong to the recorded payer even if both guardians may see invoices. Current V4-compatible child invoice and leave history queries do not add active-record filtering to the invoice/leave rows themselves. Do not silently change this. The teacher leave decision and Knowledge CRUD are S3 dependencies, not S4-owned inventory. Auth login/me/logout are S1 dependencies.

## Accepted Day 5 verification evidence

The following results were executed against the approved baseline and accepted by Nikhil. They replace the preparation-stage runtime disposition in the historical matrices that follow. The current reconciliation did not repeat any tests.

### Full regression — accepted local execution

| Verification | Actual result |
| --- | --- |
| `node --version` | v24.15.0 |
| `npm --version` | 11.12.1 |
| `npm test` | 643 passed, 0 failed, 0 skipped, 0 cancelled, exit code 0 |
| Test duration | 42.257 seconds (42,257.1508 ms in the original output) |
| Command wall duration | 43.304 seconds |
| Successful run | 2026-12-19 09:19:09–09:19:52 UTC |
| `npm run lint` | Passed, exit code 0 |
| `node --check` on 15 relevant files during preparation | Passed, exit code 0 |

The full command uses `node --test test/*.test.js`. The previously proposed focused commands below were not independently executed on the revised Day 5 baseline. Their scenario coverage was established through the full regression. The earlier 66 payment, 45 contract/migration/additive and 605 full project results relate to the prior Day 4 correction candidate. The 627-test figure is historical. Two preliminary guarded attempts were blocked by a Windows preload path issue and listener-registration ordering. After a disposable loopback compatibility probe passed, the corrected guarded full regression passed all 643 tests. No source or existing test was changed to obtain the result.

### Isolated Postman — accepted execution

| Measurement | Actual result |
| --- | ---: |
| Original collection requests | 90/90 passed |
| Expected-success scenarios | 58 |
| Expected-error scenarios | 32 |
| Collection assertions | 332 passed |
| Supplemental pending-payment order | 1/1 passed, expected HTTP 201, actual HTTP 201 |
| Total application HTTP requests | 91 |
| Failed / skipped / blocked | 0 / 0 / 0 |
| Runtime command exit code | 0 |
| Committed mutation scenarios | 22 |
| Read-only and idempotency scenarios | 36 |
| Negative-request no-mutation checks | 32 |

HTTP distribution for the original 90 requests was 49 × 200, 9 × 201, 10 × 400, 3 × 401, 12 × 403, 1 × 404, 5 × 409 and 1 × 500. Each matched its expected status. The 500 was the expected sanitized response to an injected OpenAI failure. The supplemental 201 request is accounted for separately.

Final static acceptance passed all 90 individually mapped requests, 40 distinct operations, 31/31 Family operations, 19 provider-gated requests and 181 compiled collection scripts. Dependency ordering, runner JavaScript syntax, plan JSON syntax, collection metadata comparisons and protected-file checks passed. Three controlled isolation probes were blocked intentionally, and six synthetic allowlist cases passed. The final static acceptance command was `node scripts/postman/s4-day5-run.mjs --static-acceptance`; the full execution command is recorded in the reproduction section below.

### Seven accepted payment paths

| Collection ID | Path classification | Observed result and persistence |
| --- | --- | --- |
| 09.01 | Parent completion through signed webhook | HTTP 200; one fresh paid Payment/Invoice transition, one capture audit, notification and event record. |
| 08.01 | Parent callback after webhook completion | HTTP 200; idempotent replay verified, paid timestamp and persisted records unchanged. Fresh completion count remains one. |
| 08.04 | Applicant completion through callback | HTTP 200; fresh paid Payment/Invoice transition and one capture audit; no parent-payer notification or webhook event added. |
| 08.03 | Pending provider proof | HTTP 200; Payment remained created, Invoice remained unpaid and snapshot unchanged. |
| 09.03 | Duplicate signed webhook replay | HTTP 200; original event and payment timestamp preserved, no duplicate persistence. |
| 08.02 | Invalid callback signature | HTTP 400; provider lookup was not executed, database snapshot unchanged. |
| 09.02 | Invalid webhook signature | HTTP 400; provider lookup was not executed, database snapshot unchanged. |

Applicable payment, invoice, audit, event and notification records were compared with actual isolated database state. The parent and applicant receipt requests verified authorized access, stored payment timestamp and invoice amount. Another guardian's payer receipt was denied, an unknown payment returned 404 and an unpaid receipt returned 409. Successful receipt reads and rejected requests left the relevant persisted state unchanged.

| Mock boundary | Calls in accepted Postman execution |
| --- | ---: |
| Razorpay SDK | 6 |
| OpenAI embeddings | 3 |
| OpenAI responses | 1 |
| Cloudinary attempts | 0 |
| Actual external provider calls | 0 |

The provider evidence is local, mocked verification. Actual Razorpay and OpenAI acceptance and hosted webhook delivery remain pending. Duplicate prevention has been verified. Stranded reservation recovery and invoice amount immutability remain proposals.

### Cross-module integration

| Dependency or workflow | Accepted evidence |
| --- | --- |
| S1 metadata and contracts | 196 operations (163 frozen + 33 additive), 36 models, eight groups, one API mount and all 31 Family operations preserved. |
| S2 academic views | Authorized linked-child dashboard, attendance, timetable, exam/results, teaching, assignments and progress; current and alternate-session selection; unrelated access denied. |
| S2 enrollment and capacity | Applicant payment completed before enrollment. Full-section enrollment rejected without mutation; valid enrollment persisted the linked account and section placement. |
| S3 leave | Parent submission persisted a pending leave and teacher notification; overlap from the second guardian denied; teacher approval persisted the parent notification and repeated decision rejected. |
| S3 payment notification | The authorized parent inbox returned Payment received after the completed payment, with the inbox owner checked. A separate unrelated-user lookup of that same payment notification was outside direct collection coverage. Existing inbox privacy regression passed independently. |
| S3/S4 Knowledge | Anonymous approved Knowledge ingested through the actual S3 API with aligned vectors; S4 returned an exact grounded quote using eligible audience content. After archive, subsequent query returned safe fallback while the teacher-only document remained excluded. |

Broader archived-record, concurrency, transaction rollback and resource-ownership cases in the historical matrices were covered by the existing full regression where applicable. Neither a complete real-provider payment nor production AI or webhook delivery was tested.

### Isolation and cleanup — separate execution evidence

| Full regression isolation | Observed result |
| --- | ---: |
| Owned loopback listeners opened / closed | 1,564 / 1,564 |
| Guarded loopback connections | 1,996 |
| Active listeners remaining | 0 |
| Blocked external network attempts during successful run | 0 |
| Remaining disposable mongod processes / replica directories / guard files | 0 / 0 / 0 |

The full regression used process-scoped dotenv devNull paths, synthetic credentials, existing disposable replica helper and provider mocks. A temporary loopback guard was removed after execution.

| Postman runtime isolation | Observed result |
| --- | ---: |
| Deliberately rejected isolation probes | 3 |
| Unexpected blocked destinations | 0 |
| Unauthorized destinations accessed | 0 |
| Owned listeners opened / closed | 2 / 2 |
| Authorized loopback connections | 133 |
| Active owned listeners remaining | 0 |
| Remaining owned mongod processes / replica directories | 0 / 0 |

The original runtime JSON recorded disposable database identity, loopback binding, writable primary and transaction support as verified. Mongoose disconnected, the owned replica process stopped, its temporary directory was removed, the replica endpoint was released and zero owned resources remained. Independent post-run resource inspection confirmed these results.

### Accepted harness corrections A–E

| Correction | Accepted implementation |
| --- | --- |
| A — Database network isolation | Explicitly register the owned replica endpoint before bootstrap and permit only the owned MongoDB endpoint and ephemeral HTTP listener. Controlled denial probes establish rejection without external access. |
| B — Provider initialization | Install Razorpay and OpenAI SDK mocks and Cloudinary fail-closed handlers before application provider initialization or method capture. |
| C — Payment-path evidence | Separate fresh webhook/callback completion from replay, pending proof and rejected signatures, with payment, invoice, notification, event and audit checks. |
| D — Cleanup | Track owned listener, bootstrap/Mongoose connections, mongod process and replica directory. Verify closure, termination and removal on all outcomes. |
| E — Reproducibility | Verify approved baseline ancestry, inspect committed/staged/unstaged/untracked differences, permit only the four deliverable paths and preserve the original collection fingerprint. Record actual execution HEAD, tree and hashes. |

## Historical preparation — Family and admission verification matrix

This matrix preserves the earlier planning and static-coverage assessment. Any NOT RUN status in the historical matrices predates the accepted Day 5 executions above.

Fixture plan: one disposable new replica/database per existing suite, two synthetic guardians A/B actively linked to an active child, a third unlinked guardian, teacher/class teacher, admin, second student in same section, another section, alternate active session, full section, pending/decided/archived leave, published/draft exams/assignments, distinct attendance/mark/submission rows, and valid/invalid fee/invoice/application fixtures. Use a fresh run identifier for emails and unique fee heads. Do not seed or use existing development records. Check response envelope/status, privacy and before/after snapshots for each negative mutation.

| Scenario | Positive and negative verification | Source/test evidence and status |
| --- | --- | --- |
| Parent login and session | Real synthetic login, active bearer, me role; wrong password, missing/expired/revoked token, teacher/admin denied parent routes | `auth.test.js`, `family.test.js`; STATIC VERIFIED coverage, revised run NOT RUN |
| Children and linked scope | two guardians see same child; only active link/active student; exclude archived, missing and non-student refs; unlinked denied, empty list | family children and linked scopes; STATIC VERIFIED |
| Dashboard | Current/alternate session, exact due sum for all child invoices, zero unpaid; missing enrollment and unlinked denied | family dashboard tests; STATIC VERIFIED |
| Attendance/timetable/results | Active daily period=0 present/late ratio; sorted section timetable; published marks only, absent=0, other child and archived records excluded | family + academics tests; STATIC VERIFIED |
| Exams, teachers, assignments, progress | Unpublished exam schedule allowed; teachers active allocation names; published assignments with child's submission or null; monthly/results only | family academic-view scenarios; STATIC VERIFIED |
| Leave submit/history | pending request routes to class teacher; date order, overlap (both guardians), missing enrollment; own history only; rollback and concurrency | family Leave submission HTTP; STATIC VERIFIED |
| Leave decision | authorized class teacher approves/rejects pending, notification to submitting parent; unrelated teacher/parent, repeated decision denied | teacher.test.js; STATIC VERIFIED; cross-owner combined workflow still NOT RUN |
| Application | active classes, current session, fresh email, normalized input, token hash hidden, rate limits; invalid class/email and duplicate-user email denied | family Admission HTTP; STATIC VERIFIED |
| Status tracking | correct ID+private token, status/note/invoice/paymentId as available; missing/wrong/modified/cross-token rejected | family status tests; STATIC VERIFIED |
| Review | approved creates one unpaid Admission invoice using matching class/session fee; rejected no invoice; repeat/invalid/missing fee rejected; concurrent approval and rollback | family admission tests; STATIC VERIFIED |
| Enrollment | paid approved app -> student+parent+link+seat+enrollment; unpaid/rejected/repeat/full/mismatched section and email collisions denied, rollback | family and academics; STATIC VERIFIED |
| Fee + invoice visibility | admin CRUD active fees, compound uniqueness, archived fee excluded; invoice amount/head server-derived; guardian invoice scope and payer history isolation | family billing tests; STATIC VERIFIED |

Atal (S2) — verify current/enrolled/view/seat with capacity, section/class/session correspondence and published-result semantics. Existing source and test fixtures available. Aadi (S3) — confirm teacher leave decision, notification recipient/inbox and cross-owner end-to-end outcomes.

## Historical preparation — Payment verification matrix

Each row has existing source and automated test coverage in `test/payment.test.js` unless noted. MOCKED refers only to the earlier verified correction candidate; revised runtime is NOT RUN. All locally simulated tests require approved disposable replica. Real provider acceptance requires separate authority.

| Scenario | Positive | Negative / state assertion | Status |
| --- | --- | --- | --- |
| Order creation | parent or private applicant, server fee | unrelated payer, paid invoice, bad body | STATIC VERIFIED; local mock NOT RUN |
| Amount and currency | positive safe integer in paise, INR | caller amount/currency rejected, invalid stored amount, proof mismatch | STATIC VERIFIED; mock NOT RUN |
| Duplicate reservation | same invoice reuses created order | creating returns 409; concurrent reservation makes one provider order | STATIC VERIFIED; mock NOT RUN |
| Test checkout | test ID + nonblank API secret + webhook secret | missing/live keys or secret deny before reservation | STATIC VERIFIED; actual provider pending |
| Callback signature | HMAC order/payment ID | modified signature denied before provider lookup | STATIC VERIFIED; mock NOT RUN |
| Provider fetch | exact signed pay_ identifier | SDK failure sanitized, bad ID/order/amount/currency/status no write | STATIC VERIFIED; actual acceptance pending |
| Capture states | authorized stays pending, captured becomes paid | inconsistent state/replay with different provider rejected | STATIC VERIFIED; mock NOT RUN |
| Webhook signature | test config, raw JSON HMAC, separate secret | missing/invalid signature, modified bytes, malformed entity | STATIC VERIFIED; hosted setup pending |
| Duplicate event | same event replays, fresh event on paid adds only event | conflicting event ownership rejected | STATIC VERIFIED; mock NOT RUN |
| Atomic writes | Payment+Invoice+Audit+Notification+event commit | injected failure rolls back, retry no duplicated provider calls | STATIC VERIFIED; mock NOT RUN |
| Notifications | parent receives Payment received once | applicant has no payer notification, rollback removes notification | STATIC VERIFIED; Aadi coordination |
| Receipt | parent payer or private applicant sees stored fields | unrelated guardian, bad token, pending, archived payment or absent invoice denied | STATIC VERIFIED; mock NOT RUN |

No captured live payment or live webhook was attempted. A signed synthetic webhook is not evidence of provider delivery. Real Razorpay test-mode checkout/fetch and hosted signed delivery require separate authorization and isolated test records; the student reports hosted webhook setup is deferred.

## Historical preparation — AI verification matrix

S3 Knowledge ingestion is now merged: `knowledge.service.js` uses S4 `policy` and `embed`, normalized title/text screening, 800-code-point chunks with 100 overlap, 512 finite values per ordered chunk, approved:true validator, audience admin/teacher/student/parent/all; embeddings before write transaction; archive retains chunks and clears vectors. Query uses actor role + all and active documents, max 50 documents, dot product ranked at most four passages, default AI_MIN_SCORE 0.45, exact continuous quote from selected and rechecked source. Model is text-embedding-3-small; response model gpt-4.1-mini with store:false. Pattern checks reduce sensitive content exposure but do not prove complete anonymization.

| Scenario | Proposed positive/negative evidence | Existing source tests |
| --- | --- | --- |
| Embedding generation | deterministic valid vector; empty batch no provider; wrong count/index/dimension/nonfinite reject | s4-day4.test.js |
| Approved ingestion | anonymous approved policy, ordered chunks/vectors; invalid approval/audience or personal marker denied; provider error no insert | communication.test.js |
| Role isolation | parent + all, teacher-only excluded; no auth denied | s4-day4.test.js and communication.test.js |
| Grounding | exact quote sources, no fabricated passage or injected instructions | s4-day4.test.js |
| No match | exact safe fallback with empty sources; empty index no provider | s4-day4.test.js |
| Archive | archived doc excluded and vectors cleared; no leakage after provider race | communication.test.js, s4-day4.test.js |
| Provider errors | sanitized 500, distinguish no match; malformed vectors fail closed | s4-day4.test.js, communication.test.js |

All STATIC VERIFIED; local mocked integration NOT RUN on this revised tree; actual OpenAI acceptance pending. Use anonymous synthetic text only. Aadi to confirm shared model/audience alignment and paired ingestion → query → archive regression in one approved fixture.

## Payment architecture proposals — design only

### A — Safe reconciliation of stranded creating reservations

Current: unique invoice reservation commits `creating` before network I/O. Failure, lost provider response or DB finalization failure leaves a reservation; retry returns 409. Concurrent requests never blindly create another order. Proposal: admin-only reconciliation procedure with stable reservation receipt, controlled provider-side order lookup or independently verified order evidence; validate order receipt, amount, currency, status, association before transactional compare-and-set finalization. If provider cannot establish absence, preserve creating for investigation. A provider-supported idempotency mechanism must be confirmed before considering retry. Optional model metadata for attempts, reconciliation reason and timestamps requires shared model approval and parity review. API/role/audit contract and operator procedure need S1/mentor approval. Network calls outside transaction, actor and state rechecked inside, unique IDs and audit on success. Test lost response, uncertain lookup, duplicate/concurrent reconciliation, proof mismatch, existing paid state, rollback and retry. No recovery code added.

### B — Invoice amount integrity

Current: invoices created with server-derived amounts; existing routes have no amount update, but amountPaise is model-mutable and Payment lacks a snapshot. Finalization checks reservation amount against current invoice; capture and receipt rely on stored invoice amount. Failure: out-of-band/future edit after provider order can produce inconsistent reuse, provider mismatch or changed receipt. Proposal: immutable invoice pricing once order reserved (transactional guard) plus reviewed payment order amount/currency snapshot or immutable invoice version, compare capture against frozen values and serve receipt from confirmed snapshot. Legacy records and migrations need explicit policy. API implication: conflict on attempted edits, no silent price replacement. Concurrency guard on invoice plus unique payment reservation, audit and authorized correction workflow. Tests: edits before/after reservation/capture, concurrent edits, mismatch proof, historical receipt stability, migration compatibility. Requires S1 model/fingerprint/contract and mentor approval.

### C — Separate API checkout and signed webhook setup

Current: order checkout requires test API key/secret AND webhook secret; callback requires test API credentials; signed raw webhook requires separate signature secret and independently validates test API credentials. A local test-key prefix does not prove incoming event mode. Failure: hosted secret unset blocks checkout, mismatched secrets reject valid delivery, live webhook configuration erroneously connected to local test records may be unsafe. Proposal: explicitly approved independent configuration readiness for order/callback and signed webhook, verify test-mode-only provider setup, distinct secrets, controlled routing and startup/health diagnostics with no key exposure. Preserve existing requirement until policy reviewed. No model change necessarily required; config and response statuses/health API changes require S1 contract review. Tests missing/live keys, missing/wrong webhook secret, valid raw HMAC with bad config, cross-environment delivery rejection, replay and rollback. Hosted webhook acceptance later requires authorized test endpoint and provider environment proof.

## Historical Postman collection preparation and validation

Deliverable: [s4-day5.postman_collection.json](../postman/s4-day5.postman_collection.json). Postman Collection v2.1. Includes 90 requests, 58 expected-success and 32 expected-error scenarios, 40 distinct merged operations (31 Family plus S1/S3 dependencies), 19 provider-gated requests, 181 JavaScript event scripts compiled with node:vm. Default execution flags and credential/token variables are empty. Collection gate checks explicit isolated-mock mode and verified loopback base. Provider-specific gates require explicit mock confirmation. Individual Send only; runner progression stopped. No actual provider lane or embedded private keys. Capture IDs/tokens only into local collection variables. Synthetic webhook raw bytes/signature are supplied by approved fixture harness, not computed with real secrets. Do not share populated collection exports. The collection cannot by itself prove server/DB/provider isolation.

At preparation stage, PASS — JSON parsing, v2.1 structural and local script syntax checks; all request method/path pairs match exported metadata; valid expected statuses/body/query fields checked; all variable references declared; 31 Family routes match exact native registration order. Full external JSON schema validation was outside the executed checks, and Postman execution was pending at that stage. An initial validator invocation could not read a temp directory from a separate sandbox; rerun export and validation in one process passed. The later accepted static and runtime results are recorded in the accepted evidence section.

## Historical preparation command inventory

| Command or batch | Purpose | Result |
| --- | --- | --- |
| git branch --show-current; git rev-parse HEAD 'HEAD^{tree}'; git status --short --branch; git stash list --format='%gd %H'; git merge-base --is-ancestor approved HEAD | branch, baseline, stashes | PASS, ancestry 0 |
| git diff --name-status c99cd0f… 7b73ce8…; git log --oneline c99cd0f… ..7b73ce8… | revised paths and history | PASS |
| Get-Content and rg on exporter, metadata, contracts, routers, controllers, validators, models, services, package, tests, docs, S1 collection/runner | inspect requirements and safe import graph | STATIC VERIFIED |
| git merge-base --is-ancestor e3f04ec… HEAD; git ls-tree HEAD -- src/services/payment.service.js test/payment.test.js; git diff --name-only e3f04ec… HEAD -- those files | historical evidence equivalence | PASS, ancestry 0 |
| node export.js <unique metadata temp directory> with both dotenv paths devNull | export 196 API/36 models/74 forms | PASS |
| node --input-type=module (metadata import, JSON parsing, contract and router comparison, vm.Script compile) | validate collection against fresh export | PASS |
| node --check each of export.js, payment/policyQuery/knowledge/parent/admission/billing services, family router/controller/validator, S1 runner, family/payment/s4-day4/communication tests | syntax only | PASS, 15 files |
| npm run lint | lint src and test, no fixes | PASS, exit 0 |
| node --version; npm --version | runtime compatibility | PASS, Node v24.15.0, npm 11.12.1 |

The preparation-stage command batch did not execute test runners or HTTP requests. The later full regression and Postman run were separately authorized and are now accepted.

## Historical runtime approval plan

The following is the original runtime approval plan, preserved for reference. Nikhil subsequently authorized the isolated execution and accepted its results. Commands are historical proposed commands, except `npm test`, which was executed as described above. For the approved full regression, both dotenv paths were set to Node's devNull, inherited provider credentials and MONGODB_URI were blanked, unexpected TEST_MONGOD/NODE_OPTIONS were guarded, and installed local mongod was verified. Each suite supplied its own synthetic configuration:

```powershell
$testNull = node -p "require('node:os').devNull"
if ((Test-Path Env:TEST_MONGOD) -or (Test-Path Env:NODE_OPTIONS)) { throw "Review test overrides before running" }
$env:DOTENV_PATH = $testNull
$env:DOTENV_CONFIG_PATH = $testNull
$env:MONGODB_URI = ''
$env:OPENAI_API_KEY = ''
$env:RAZORPAY_KEY_ID = ''
$env:RAZORPAY_KEY_SECRET = ''
$env:RAZORPAY_WEBHOOK_SECRET = ''
$env:CLOUDINARY_URL = ''
```

| Approval item / exact command | Purpose and resources | Expected output / risks / cleanup |
| --- | --- | --- |
| `node --test test/contract.test.js test/migrationParity.test.js test/apiRegression.test.js` | metadata/migration/additive runtime assertions; no DB/listener intended; approval for test runner | pass/failed/skipped and contract parity; no source writes |
| `node --test test/auth.test.js test/family.test.js test/academics.test.js test/teacher.test.js` | scoped family/admission/leave/seat synthetic tests; local mongod and ephemeral Supertest loopback | exact counts; fixture mutation only in disposable replica; guards and cleanup in test/replica.js |
| `node --test test/payment.test.js` | payment, receipt, callback/webhook, simulated failure and concurrency; isolated replica with SDK mocks | passed/failed/skipped; network only loopback; verify cleanup |
| `node --test test/s4-day4.test.js test/communication.test.js test/s3-day4.test.js` | AI/Knowledge/notification and S3 regression; isolated local replica, mocked OpenAI | exact counts and audience/notification evidence; provider stubs only |
| `npm test` | full project regression; includes above suites | current real count, zero expected failures/skips; local temporary replicas, no Atlas. Prefer single full run if approval covers it; targeted runs only when needed to isolate failures |

For all DB suites, verify 127.0.0.1/private ephemeral port, test replica set and schoolhub_test selection before mutations; no production/shared DB, no fallbacks. `test/replica.js` allocates unique directory, initializes private replica, disconnects and kills spawned process in t.after and removes only that test directory. Verify no remaining schoolhub-test-* resources. Risk: unexpected environment override, malformed fixtures, process cleanup or port allocation failure. Stop on mismatch or unexpected provider/network call, preserve evidence, do not reset or seed existing databases. Provider-free local tests use stubbed SDK responses.

At the preparation checkpoint, the S1 runner was limited to its own collection fingerprint, plan and fixture scope, and a separate S4 harness did not yet exist. The S4 runner and plan were subsequently prepared, reviewed, corrected and executed with isolated runtime authorization. Actual Razorpay test-mode and OpenAI acceptance still require a separate mentor-reviewed provider run with synthetic records and redacted evidence. Hosted webhook/deployment remains outside the completed Day 5 scope.

## Reproduction command and approved source

The exact accepted standalone S4 execution command was:

```bash
node scripts/postman/s4-day5-run.mjs --approved-isolated-run
```

This command is recorded for documentation and future reproducibility only. Another runtime execution requires separate approval. Node.js 24.x and existing installed dependencies/local mongod are required. The runner verifies approved-baseline ancestry, the four-file allowlist, original collection/document fingerprints and the execution repository state. It uses process-scoped synthetic configuration, disables private dotenv loading, installs SDK mocks before application imports, and verifies the owned loopback replica, database identity, primary status and transaction support before writing fixtures. The application uses an owned loopback listener. No external redirects or real provider calls are permitted. Negative and idempotent requests compare before/after database snapshots; successful writes verify applicable records. Cleanup closes the HTTP listener, disconnects Mongoose, stops the owned replica process, removes its temporary directory and releases its endpoint. The sanitized original JSON contains all individually recorded outcomes. The post-commit ancestry and protected-file method was statically reviewed and the accepted runtime ran at the exact approved baseline; no post-commit runtime was attempted.

The runner's execution-time document fingerprint is deliberately preserved in the runner and exported JSON. This post-verification Markdown update changes the document fingerprint. Consequently, the unchanged runner's original document-hash gate would require a separately reviewed reconciliation before any future rerun against this updated report. The accepted execution evidence remains tied to its original source and fingerprint. No rerun or runner modification is authorized here.

## Coordination and handoff

- Atal: S2 current/alternate session fixtures, seat capacity and exam/result visibility verified in accepted regression and applicable collection scenarios.
- Aadi: S3 class-teacher leave decision, private notifications, Knowledge ingestion, audience scope and archive proof verified by the accepted integrated regression and Postman workflow. The distinct unrelated-user lookup of the same payment notification remains outside the direct collection coverage.
- Nikhil: technically accepted the corrected harness and isolated runtime evidence, authorized this documentation-only reconciliation, and retains final Git authorization and any future architecture/provider approvals.

## Final artifact inventory and execution-time fingerprints

Current disposition: **PASS — technical verification accepted; awaiting final Git authorization.** The committed HEAD and tree remain the approved baseline. All four stash identities are preserved and the four authorized deliverables remain untracked. No application source, shared tests, dependencies or lockfiles were modified during Day 5.

Original execution-time fingerprints (SHA-256):

| Authorized repository deliverable | Original execution-time SHA-256 |
| --- | --- |
| `docs/team/s4-day-05.md` | `ffec3c2bc16faba0f493889966c09f892a9c603a1b988ccddfd2139d771dfbb6` |
| `docs/postman/s4-day5.postman_collection.json` | `3b237dce24d72f0057d65e6b407f46c224bb350b41c8745a5615a6370df70681` |
| `scripts/postman/s4-day5-run.mjs` | `1fecb980138bb6209872b436adf88638864ea4431352c6e7adb22a835bda7944` |
| `scripts/postman/s4-day5-plan.json` | `a3617f1b473353dc992b4c50be9a1df8d90a4f73bc7e2146746eb13d83563ac9` |

The complete original sanitized JSON was exported byte-for-byte outside the repository to the sibling review directory `S4-Day5-Review/s4-day5-runtime-evidence.json` at 24,225 bytes. Its SHA-256 is `fdb8d6a20363f90d28e695ed1faaa92bb8e9382fcce4b07fa5eb43a9a4d19474`. Runtime exit code 0 was recorded in the original command result separately from the JSON. This post-verification documentation reconciliation intentionally changes only the Markdown SHA-256. The new document fingerprint is calculated externally after finalization. The original runtime JSON and the other three deliverables are preserved byte-for-byte.

Final accepted repository checks included `git status --short --branch --untracked-files=all`, `git rev-parse HEAD 'HEAD^{tree}'`, `git stash list`, `git diff --check`, protected-path `git diff --exit-code HEAD -- ...` and untracked-file whitespace scans. Git history confirms merges #25–29. HEAD and tree are unchanged, staging remains empty and the approved four-file inventory is:

```text
?? docs/postman/s4-day5.postman_collection.json
?? docs/team/s4-day-05.md
?? scripts/postman/s4-day5-plan.json
?? scripts/postman/s4-day5-run.mjs
```

## Remaining limitations and authorization

- Actual Razorpay test-mode provider acceptance pending.
- Actual OpenAI provider acceptance pending.
- Hosted webhook configuration and provider delivery deferred until an authorized deployment phase.
- Invoice amount immutability and stranded payment reservation reconciliation remain architecture proposals. Separate checkout and webhook configuration decisions remain proposals.
- Final Git staging, commit, push and pull-request authorization pending.

No additional runtime execution, provider calls, implementation changes or Git-changing operations are authorized by this reconciliation.
