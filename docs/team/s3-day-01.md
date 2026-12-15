# S3 Day 1 — Teacher Authority and Communication Design

**Branch:** `docs/s3-01-trace-teacher-authority`
**Owner:** Student 3 (S3)
**Status:** Design note; the academic and communication features below are planned unless explicitly identified as existing.

## 1. Current foundation and scope

The existing backend provides an Express app, MongoDB connection and transaction helper, shared Zod and Mongoose helpers, identity models, authentication functions, route registration, role checks, pagination, audit support, and consistent JSON success and error responses. `src/app.js` currently registers `GET /api/v1/health` under `/api/v1`. Its declared success status is **200**, confirmed by S3's manual Postman verification below.

`src/identity/models.js` already defines `User`, `Login`, `ParentLink`, and `Audit`. `src/identity/auth.js` already defines `identify`, `account`, and `linked`, among other authentication functions. The inspected source contains no Teacher, academic, assignment, submission, resource, notification, conversation, or message model or route. Authentication functions existing in source does not mean login or chat endpoints are registered: the only declared route currently found is health. `src/fixtures.js` returns an empty object.

This document defines authorization rules for later implementation. A role check is only the first gate: every operation must also prove the relevant relationship using current database records.

### Day 1 Backend Verification

S3 manually started the backend with `npm run dev` and verified these requests in Postman:

| Request | Expected status | Observed status | Result |
| --- | --- | --- | --- |
| `GET /api/v1/health` | 200 OK | 200 OK | Pass |
| `GET /api/v1/unknown` | 404 Not Found | 404 Not Found | Pass |
| `GET /api/v1/health?extra=1` | 400 Bad Request | 400 Bad Request | Pass |
| `GET /api/v1/health` with `Origin: https://example.invalid` | 403 Forbidden | 403 Forbidden | Pass |

The health endpoint returns the app's static status response; it does not continuously monitor database health. The Teacher and Communication scenarios in Section 7 remain planned and unexecuted.

## 2. Teacher authority and academic boundaries (planned)

**Class teacher:** The planned `Section.classTeacherId` relationship grants class teacher authority for that section. Daily attendance and leave decisions require the authenticated teacher to be the relevant section's class teacher. A teacher role alone, or a section ID supplied by the caller, is insufficient.

**Subject teacher:** Planned `Allocation` records grant authority for a particular teacher, subject, section, and academic session. Subject attendance, marks, assignments, and resources require a current relevant allocation. Being a class teacher does not automatically grant authority over every subject; having one subject allocation does not grant authority over other subjects or sections.

Every check must resolve the target's **academic session**, **section**, and, for subject work, **subject** from trusted records. It must reject a relationship from another session, section, or subject. Student-specific operations must additionally verify an **active enrollment** of that student in the relevant section and session. A historical or archived relationship must not authorize current work. The precise active-status fields, archive rules, and session transition behavior are pending the S2 model handoff; code must use the agreed S2 schema rather than assume field names.

## 3. Academic dependency handoff (planned)

S2 owns these six base academic models, expected by **Day 2 at noon**. Academic ownership service helpers are scheduled for **Day 3**. None is present in the inspected backend source.

| Planned model | Relationship S3 needs to confirm with S2 |
| --- | --- |
| `AcademicSession` | Defines the session boundary and how a session becomes current or inactive. |
| `Class` | Defines the class identity and how sections belong to it. |
| `Section` | Belongs to a class and session; `Section.classTeacherId` is the stated class teacher authority field. Confirm its exact schema and active rules. |
| `Subject` | Defines subject identity and how a subject is valid for a class or section. |
| `Enrollment` | Connects a student to a section and session; confirm active enrollment and transfer/history behavior. |
| `Allocation` | Connects a teacher to subject teaching in a section and session; confirm exact fields and active/archive behavior. |

**Before implementation:** obtain S2's actual model exports, reference fields, indexes, active predicates, and field names after the Day 2 handoff, then align with the Day 3 ownership service helpers. Confirm how class/session/section/subject consistency is enforced. No placeholder field name in this design should become an application contract without that review.

## 4. Assignment and submission lifecycle (planned)

An `Assignment` is created by a teacher with a valid current allocation for its subject, section, and session. It targets students through their active enrollment in that section and session. A `Submission` belongs to one assignment and the authenticated enrolled student who sent it; the assignment's authorized teacher reviews and grades it.

| Action | Planned access rule |
| --- | --- |
| Create or edit an assignment | Teacher with the relevant active subject allocation. Recheck the allocation on each write. |
| Read an assignment | Teacher with the relevant allocation; student with active enrollment in the assignment's section/session. Parent access, if needed, requires a separate agreed policy with S4 and an active child link. |
| Submit homework | Authenticated student for **self**, with active enrollment in the assignment's section/session. Derive student identity from the authenticated actor, never from a caller-controlled `studentId`. |
| Grade or give feedback | Teacher with the assignment's relevant active allocation; submission must belong to that assignment and an eligible student. |
| Read feedback | The submitting student and authorized teacher. Any parent view requires an agreed S4 policy plus active `ParentLink` verification. |

The planned submission rule is one submission per assignment and student, with an agreed edit/resubmit policy to be decided before implementation. Enforce duplicate prevention atomically in the database (for example, an agreed unique key), as a read-before-write check alone can race. Reject attempts to submit for another student even if a request includes that student's ID. Confirm assignment publication, deadline, grading, and resubmission rules with the team before coding.

## 5. Communication model responsibilities (planned)

| Model | Planned responsibility |
| --- | --- |
| `Assignment` | Teacher-created subject work scoped to an academic session, section, and subject. |
| `Submission` | One student's work for an assignment, with grading and feedback lifecycle. |
| `Resource` | Teacher-shared subject material scoped by a valid allocation and visible to eligible students. |
| `Notification` | Persisted notice for a recipient about an authorized school event; delivery must not grant access to the underlying record. |
| `Conversation` | Exactly two participants and a relevant student/child context, subject to current academic and family relationships. |
| `Message` | Persisted message belonging to a conversation and an authenticated participant, with retry-safe duplicate prevention. |

Conceptual relationships only; this is **not** an implemented Mongoose schema or a final field list. Diagram edges do not necessarily mean direct stored foreign keys. Final fields must follow the agreed v4 schemas:

```mermaid
erDiagram
    USER ||--o{ ALLOCATION : teaches
    SECTION ||--o{ ALLOCATION : has
    SUBJECT ||--o{ ALLOCATION : covers
    ACADEMIC_SESSION ||--o{ ALLOCATION : scopes
    USER ||--o{ ENROLLMENT : student
    SECTION ||--o{ ENROLLMENT : enrolls
    ACADEMIC_SESSION ||--o{ ENROLLMENT : scopes
    ALLOCATION ||--o{ ASSIGNMENT : authorizes
    ALLOCATION ||--o{ RESOURCE : authorizes
    ASSIGNMENT ||--o{ SUBMISSION : receives
    USER ||--o{ SUBMISSION : submits
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ CONVERSATION : participates
    USER ||--o{ CONVERSATION : child_context
    CONVERSATION ||--o{ MESSAGE : stores
    USER ||--o{ MESSAGE : sends
```

The `USER`–`CONVERSATION` edges are conceptual: each conversation must have exactly two distinct authorized participants. `child_context` identifies the student relevant to a teacher-parent conversation; for teacher-student chat, it is that student. S2 and S4 must confirm the final references and constraints.

## 6. Chat authorization and delivery (planned)

- Allow a **teacher-student** conversation only when the student has active enrollment in the relevant section/session and the teacher has an agreed current class teacher or subject allocation relationship to that student. The allowed relationship scope must match the conversation's purpose.
- Allow a **teacher-parent** conversation only for a specific child. Require active `ParentLink` between that parent and child, active enrollment for the child, and the teacher's relevant current academic relationship. The existing `linked(parentId, studentId)` helper checks for an active `ParentLink` **and** an active student `User`; it does not check enrollment or teacher authority.
- Require exactly two participants. On conversation lookup, send, and history read, authenticate the caller, verify participant membership, and recheck current child, parent, and teacher relationships. A conversation ID or membership alone grants no lasting access; deny message reads and sends when any required academic or family relationship is invalid.
- Store each authorized `Message` successfully before broadcasting or notifying recipients. A failed database write must not appear as a delivered message. Design an agreed per-sender retry identifier with a database uniqueness rule so a retry does not create a second message.
- Revalidate permissions after enrollment, allocation, class teacher, or parent-link changes; an old conversation must not preserve message read or send access. Define any permitted metadata or history policy with S1, S2, and S4 before implementation.

No conversation, message, real-time transport, or chat endpoint currently exists in the inspected source.

## 7. Authorization matrix — planned acceptance scenarios

All rows below are **synthetic planned acceptance tests, not executed tests**. “Evidence” names the record/check that a later test should establish; it is not a claim that such data or test results already exist.

| Actor | Action | Target | Required Relationship | Denial Case | Evidence |
| --- | --- | --- | --- | --- | --- |
| Teacher T1 | Record daily attendance | Student A in Section X | T1 is X's current class teacher; A has active enrollment in X/session | T2 guesses X's ID but is not its class teacher: deny | Planned `Section.classTeacherId`, active `Enrollment`, actor ID |
| Teacher T1 | Decide leave | Student A in Section X | Same relevant class teacher and active enrollment checks | Teacher assigned only to another section: deny | Planned section and enrollment records; S4 leave ownership contract |
| Teacher T3 | Record subject attendance | Student A in Subject M, Section X | T3 has an active allocation for M, X, and the session; A has active enrollment in X/session | No matching allocation, or an archived allocation: deny | Planned active `Allocation`, `Enrollment`, subject/section/session match |
| Teacher T3 | Create subject assignment | Subject M in Section X | Current allocation for T3, M, X, and session | T3 uses an archived allocation: deny | Planned active `Allocation` and matching target scope |
| Teacher T3 | Grade submission | A's submission to M assignment | Current matching allocation; submission belongs to assignment and enrolled A | Teacher allocated to a different subject: deny | Planned `Allocation`, `Assignment`, `Submission`, `Enrollment` |
| Student A | Submit homework | A's M assignment | Authenticated A; active enrollment; no existing submission under agreed rule | A supplies Student B's ID to submit for B: deny | Actor ID, planned enrollment and assignment; unique submission key |
| Parent P1 | Open child-related conversation | Child A | Active P1–A link, A's enrollment, authorized teacher relationship, membership | P1 targets unrelated Child B: deny | Existing `ParentLink`/`linked`; planned enrollment and conversation |
| Teacher T3 | Read conversation messages | Conversation with enrolled A | Authenticated participant plus current teacher academic relationship | Unlisted teacher guesses conversation ID: deny | Planned participant records, enrollment, allocation/class teacher check |
| Student A | Send message | Conversation with T3 about A | Authenticated member; current enrollment and teacher relationship | A is not a participant, or relationship expired: deny | Planned conversation membership and current academic records |

## 8. Engineering principles and integration sequence

- Keep teacher operations and communication responsibilities modular, maintainable, and testable. Reuse the shared `route`, `crud` where suitable, `check`, Zod schemas, `active`, `one`, `ref`, `model`, transactions, audit, and identity helpers rather than duplicating them.
- Keep validation centralized and API responses consistent with `src/http.js`. Enforce authorization on the server for every read and write; client-provided IDs are lookup inputs, not proof of permission.
- Use database-driven academic and family relationships. Do not hardcode user IDs, class IDs, credentials, demo records, or environment-specific URLs in application logic.
- Avoid unnecessary dependencies and duplicated code. Isolate any external AI provider integration from core school operations; assignment, resource, notification, and chat features must work independently of AI availability. Keep interfaces suitable for later AI integration without major refactoring.
- **Proposal only:** implement an AI chatbot in the final integration phase after core features work. This schedule change needs S1 and S4 agreement. This note does not change official milestones.

## 9. Team handoff and review requests

| Teammate | Ownership / needed handoff |
| --- | --- |
| S1 | Backend foundation and authentication. Review route, session, audit, and authorization integration assumptions. |
| S2 | Six base academic models by Day 2 noon; academic ownership service helpers on Day 3. Confirm exact fields, references, active predicates, and authority checks before S3 implementation. |
| S3 | Teacher operations and communication design and later implementation after dependencies are agreed. |
| S4 | Family models, leave requests, and AI retrieval dependencies. Review parent access, `ParentLink` use, leave decision ownership, and chat child context. |

**Review requested:** S4 and S1 should review this design note. S2's Day 2 base-model handoff and Day 3 ownership-helper handoff are required before fixing model-specific implementation details.
