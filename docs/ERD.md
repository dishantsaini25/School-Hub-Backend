# SchoolHub V5 database ERD

Source commit: `e32b5b870d9474e9480ffd46bd31c0364effe7a4`. Model names and collections come from the [registered schemas](../src/models/index.js).

The registry has **36 models**, **33 declared indexes**, and **58 explicit reference fields**. Every model has an ID, version metadata, timestamps, an `archived` flag defaulting to false, and an optional `archiveReason`. The index inventory lists `schema.indexes()` declarations. MongoDB adds its own `_id` index. Empty options denote an ordinary index.

## Cross-domain overview

```mermaid
erDiagram
    User ||..o{ Login : "userId"
    User ||..o{ ParentLink : "studentId"
    User ||..o{ ParentLink : "parentId"
    User ||..o{ Enrollment : "studentId"
    Section ||..o{ Enrollment : "sectionId"
    AcademicSession ||..o{ Section : "sessionId"
    Class ||..o{ Section : "classId"
    Media ||..o{ CMS_gallery : "imageId"
    Exam ||..o{ Mark : "examId"
    User ||..o{ Mark : "studentId"
    Assignment ||..o{ Submission : "assignmentId"
    User ||..o{ Submission : "studentId"
    Section ||..o{ Assignment : "sectionId"
    Conversation ||..o{ Message : "conversationId"
    User ||..o{ Conversation : "teacherId"
    Application o|..o| Invoice : "applicationId"
    Invoice ||..o| Payment : "invoiceId"
    User ||..o{ Knowledge : "uploadedBy"
```

Dotted connectors represent non-identifying Mongoose references. The target end is exactly one for a required path and zero-or-one for an optional path. The referencing end is zero-or-many, or zero-or-one where the individual reference field is uniquely indexed. MongoDB does not enforce the existence, active status, or role of a referenced record. Services check these conditions where the operation requires them. Bare entities have no links in that view. The overview repeats selected relationships shown in the detailed diagrams.

## Identity, authentication and sessions

**Domain ownership:** S1.

```mermaid
erDiagram
    User ||..o{ Login : "userId"
    User ||..o{ ParentLink : "studentId"
    User ||..o{ ParentLink : "parentId"
    User o|..o{ Audit : "actorId"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `User` | `users` | Account and role identity. Archiving blocks active identity checks. | `name`, `email`, `role`, `passwordHash`, `code` (optional), `phone` (optional) | None | `{"email":1}` `{"unique":true}`<br>`{"role":1,"code":1}` `{"unique":true,"partialFilterExpression":{"code":{"$type":"string"}}}` |
| `Login` | `logins` | Refresh session. Rotation and logout archive sessions. TTL provides expiry cleanup. | `tokenHash`, `expiresAt` | `userId` → `User` (required) | `{"tokenHash":1}` `{"unique":true}`<br>`{"expiresAt":1}` `{"expireAfterSeconds":0}` |
| `ParentLink` | `parentlinks` | Student-to-parent relationship. Access relies on active links and verified account roles. | `relation` | `studentId` → `User` (required), `parentId` → `User` (required) | `{"studentId":1,"parentId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Audit` | `audits` | Write audit metadata. Actor is optional. Target is a string whose meaning depends on the action. | `action`, `target` (optional), `reason` (optional), `before` (optional) | `actorId` → `User` (optional) | `{"createdAt":-1}` `{}` |

## CMS, public website and media

**Domain ownership:** S1.

```mermaid
erDiagram
    Enquiry
    CMS_pages
    CMS_notices
    CMS_events
    CMS_faqs
    CMS_settings
    Media ||..o{ CMS_heroes : "imageId"
    Media ||..o{ CMS_gallery : "imageId"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `Media` | `media` | Confirmed Cloudinary image URL and public ID. Soft archive affects the local row. | `url`, `publicId` | None | None |
| `Enquiry` | `enquiries` | Public contact ticket. Admin listing includes all records. There is no archive route. | `name`, `email`, `message` | None | None |
| `CMS_pages` | `cms_pages` | Page identified publicly by an active, published slug. | `title`, `body`, `status`, `slug` | None | `{"slug":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `CMS_heroes` | `cms_heroes` | Homepage image block. Public output requires an active, published row and active Media. | `title`, `body`, `status` | `imageId` → `Media` (required) | None |
| `CMS_gallery` | `cms_galleries` | Gallery image with the same publication and active Media requirements. | `title`, `body`, `status` | `imageId` → `Media` (required) | None |
| `CMS_notices` | `cms_notices` | Notice with draft and published states. | `title`, `body`, `status` | None | None |
| `CMS_events` | `cms_events` | Dated event with draft and published states. | `title`, `body`, `status`, `date` | None | None |
| `CMS_faqs` | `cms_faqs` | FAQ with draft and published states. | `title`, `body`, `status` | None | None |
| `CMS_settings` | `cms_settings` | Settings content with draft and published states. | `title`, `body`, `status` | None | None |

## Academic structure, enrollment and allocation

**Domain ownership:** S2.

```mermaid
erDiagram
    AcademicSession ||..o{ Section : "sessionId"
    Class ||..o{ Section : "classId"
    User ||..o{ Section : "classTeacherId"
    Class ||..o{ Subject : "classId"
    User ||..o{ Enrollment : "studentId"
    AcademicSession ||..o{ Enrollment : "sessionId"
    Section ||..o{ Enrollment : "sectionId"
    User ||..o{ Allocation : "teacherId"
    Section ||..o{ Allocation : "sectionId"
    Subject ||..o{ Allocation : "subjectId"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `AcademicSession` | `academicsessions` | Academic date range. At most one active current session. | `name`, `startDate`, `endDate`, `isCurrent` | None | `{"name":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"isCurrent":1}` `{"unique":true,"partialFilterExpression":{"isCurrent":true,"archived":false}}` |
| `Class` | `classes` | Class definition shared by sections, subjects, and admissions. | `name` | None | `{"name":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Section` | `sections` | Class and session cohort with capacity and a designated class teacher. | `name`, `capacity` | `sessionId` → `AcademicSession` (required), `classId` → `Class` (required), `classTeacherId` → `User` (required) | `{"sessionId":1,"classId":1,"name":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Subject` | `subjects` | Class-scoped subject with a code. | `name`, `code` | `classId` → `Class` (required) | `{"classId":1,"code":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Enrollment` | `enrollments` | Student placement and roll number for a session. | `rollNo` | `studentId` → `User` (required), `sessionId` → `AcademicSession` (required), `sectionId` → `Section` (required) | `{"studentId":1,"sessionId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"sectionId":1,"rollNo":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Allocation` | `allocations` | Teacher permission scope for one section and subject. | None | `teacherId` → `User` (required), `sectionId` → `Section` (required), `subjectId` → `Subject` (required) | `{"teacherId":1,"sectionId":1,"subjectId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |

## Attendance, timetable, examinations and results

**Domain ownership:** S2 academic administration and S3 teacher workflows.

```mermaid
erDiagram
    User ||..o{ Attendance : "studentId"
    Section ||..o{ Attendance : "sectionId"
    Subject o|..o{ Attendance : "subjectId"
    User ||..o{ Attendance : "markedBy"
    AcademicSession ||..o{ Timetable : "sessionId"
    User ||..o{ Timetable : "teacherId"
    Section ||..o{ Timetable : "sectionId"
    Subject ||..o{ Timetable : "subjectId"
    Section ||..o{ Exam : "sectionId"
    Subject ||..o{ Exam : "subjectId"
    User o|..o{ Exam : "publishedBy"
    Exam ||..o{ Mark : "examId"
    User ||..o{ Mark : "studentId"
    User ||..o{ Mark : "enteredBy"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `Attendance` | `attendances` | Student attendance for one date and period, recorded by a User. Subject is optional. | `date`, `period`, `status` | `studentId` → `User` (required), `sectionId` → `Section` (required), `subjectId` → `Subject` (optional), `markedBy` → `User` (required) | `{"studentId":1,"date":1,"period":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"sectionId":1,"date":-1}` `{}` |
| `Timetable` | `timetables` | Teacher, section, and subject slot. Teacher and section collisions use separate indexes. | `day`, `period`, `room` | `sessionId` → `AcademicSession` (required), `teacherId` → `User` (required), `sectionId` → `Section` (required), `subjectId` → `Subject` (required) | `{"teacherId":1,"sessionId":1,"day":1,"period":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"sectionId":1,"day":1,"period":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Exam` | `exams` | Section and subject assessment. Initially unpublished. Publication stores the publishing actor. | `name`, `date`, `maxMarks`, `published` | `sectionId` → `Section` (required), `subjectId` → `Subject` (required), `publishedBy` → `User` (optional) | `{"sectionId":1,"subjectId":1,"name":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"sectionId":1,"date":1}` `{}` |
| `Mark` | `marks` | Active result per student and exam. Stores absence, marks, and the recorder. | `marksObtained`, `isAbsent` | `examId` → `Exam` (required), `studentId` → `User` (required), `enteredBy` → `User` (required) | `{"examId":1,"studentId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |

## Assignments, submissions, communication and notifications

**Domain ownership:** S2 student submissions and S3 teacher and communication workflows.

```mermaid
erDiagram
    Section ||..o{ Assignment : "sectionId"
    Subject ||..o{ Assignment : "subjectId"
    User ||..o{ Assignment : "teacherId"
    Section ||..o{ Resource : "sectionId"
    Subject ||..o{ Resource : "subjectId"
    User ||..o{ Resource : "teacherId"
    Assignment ||..o{ Submission : "assignmentId"
    User ||..o{ Submission : "studentId"
    User ||..o{ Conversation : "studentId"
    User ||..o{ Conversation : "teacherId"
    User ||..o{ Conversation : "otherId"
    Conversation ||..o{ Message : "conversationId"
    User ||..o{ Message : "senderId"
    User ||..o{ Notification : "userId"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `Assignment` | `assignments` | Teacher-owned work. Publication can notify students. Existing submissions restrict edits to status and maximum marks. | `title`, `description`, `maxMarks`, `dueDate`, `status` | `sectionId` → `Section` (required), `subjectId` → `Subject` (required), `teacherId` → `User` (required) | None |
| `Resource` | `resources` | Teacher-owned learning resource with an optional URL. | `title`, `description`, `url` (optional) | `sectionId` → `Section` (required), `subjectId` → `Subject` (required), `teacherId` → `User` (required) | None |
| `Submission` | `submissions` | Student response. Stores lateness and optional marks and feedback. | `text`, `isLate`, `marks` (optional), `feedback` (optional) | `assignmentId` → `Assignment` (required), `studentId` → `User` (required) | `{"assignmentId":1,"studentId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Conversation` | `conversations` | Teacher chat with a student or linked parent. Student context and counterpart are separate User references. | None | `studentId` → `User` (required), `teacherId` → `User` (required), `otherId` → `User` (required) | `{"studentId":1,"teacherId":1,"otherId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Message` | `messages` | Chat message with sender, read flag, and client replay ID. | `text`, `clientMsgId`, `read` | `conversationId` → `Conversation` (required), `senderId` → `User` (required) | `{"conversationId":1,"senderId":1,"clientMsgId":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}`<br>`{"conversationId":1,"createdAt":-1}` `{}` |
| `Notification` | `notifications` | User-scoped notice with a read flag. | `text`, `read` | `userId` → `User` (required) | `{"userId":1,"createdAt":-1}` `{}` |

## Admissions, parent access, fees, payments and leave

**Domain ownership:** S4 family and finance and S3 teacher leave review.

```mermaid
erDiagram
    AcademicSession ||..o{ Application : "sessionId"
    Class ||..o{ Application : "classId"
    User o|..o{ Application : "studentId"
    AcademicSession ||..o{ FeeStructure : "sessionId"
    Class ||..o{ FeeStructure : "classId"
    User o|..o{ Invoice : "studentId"
    Application o|..o| Invoice : "applicationId"
    Invoice ||..o| Payment : "invoiceId"
    User o|..o{ Payment : "payerId"
    Payment ||..o{ WebhookEvent : "paymentId"
    User ||..o{ LeaveRequest : "studentId"
    User ||..o{ LeaveRequest : "parentId"
    Section ||..o{ LeaveRequest : "sectionId"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `Application` | `applications` | Applicant record with hashed status credential. The student link is optional until enrollment. | `studentName`, `guardianName`, `email`, `tokenHash`, `status`, `note` (optional) | `sessionId` → `AcademicSession` (required), `classId` → `Class` (required), `studentId` → `User` (optional) | None |
| `FeeStructure` | `feestructures` | Fee in paise for a session, class, and head. | `head`, `amountPaise` | `sessionId` → `AcademicSession` (required), `classId` → `Class` (required) | `{"sessionId":1,"classId":1,"head":1}` `{"unique":true,"partialFilterExpression":{"archived":false}}` |
| `Invoice` | `invoices` | Fee obligation with optional student and application links. | `head`, `amountPaise`, `dueDate`, `paid` | `studentId` → `User` (optional), `applicationId` → `Application` (optional) | `{"applicationId":1}` `{"unique":true,"sparse":true}` |
| `Payment` | `payments` | Provider lifecycle for one invoice. Payer is optional. Order and provider IDs are opaque strings. | `orderId` (optional), `providerId` (optional), `status`, `paidAt` (optional) | `invoiceId` → `Invoice` (required), `payerId` → `User` (optional) | `{"invoiceId":1}` `{"unique":true}`<br>`{"orderId":1}` `{"unique":true,"sparse":true}`<br>`{"providerId":1}` `{"unique":true,"sparse":true}` |
| `WebhookEvent` | `webhookevents` | Provider event deduplication record linked to a payment. | `eventId` | `paymentId` → `Payment` (required) | `{"eventId":1}` `{"unique":true}` |
| `LeaveRequest` | `leaverequests` | Parent-requested absence and review state for a student in a section. | `fromDate`, `toDate`, `reason`, `status`, `note` (optional) | `studentId` → `User` (required), `parentId` → `User` (required), `sectionId` → `Section` (required) | None |

## Knowledge and policy data

**Domain ownership:** S3 knowledge administration and S4 policy retrieval.

```mermaid
erDiagram
    User ||..o{ Knowledge : "uploadedBy"
```

| Model | Collection | Purpose and lifecycle | Persisted fields | Explicit references | Declared indexes (keys, options) |
| --- | --- | --- | --- | --- | --- |
| `Knowledge` | `knowledges` | Anonymous policy metadata, chunks, and embeddings. Archiving clears vectors. | `title`, `category`, `audience`, `chunks`, `vectors` | `uploadedBy` → `User` (required) | None |

## Where the invariants live

- **Schema and indexes.** The shared schema defines required fields, enums, timestamps, optimistic concurrency, and JSON redaction. Partial unique indexes apply only to their displayed filters. `User.email` and `Payment.invoiceId` uniqueness are unfiltered. Login TTL is distinct from the service’s active-session checks. An archive route normally sets the archive flag and reason. Archive does not cascade. [Shared schema](../src/utils/schema.util.js) · [Archive helper](../src/services/crud.service.js)
- **Identity and parent access.** Bearer authentication checks the active login and account. Refresh rotates the login, logout archives the current login, and password changes revoke active logins. Parent access uses an active ParentLink and a role-scoped student account. [Auth](../src/services/auth.service.js) · [Parent links](../src/services/parentLink.service.js) · [Parent access](../src/services/parent.service.js)
- **Academic scope and results.** Enrollment capacity and session alignment are service rules. Allocation and timetable writes check section/subject compatibility and active roles. A designated class teacher does not by itself create an allocation. Exam publication locks the roster and requires a valid active mark for every eligible student. The transaction records `publishedBy` and result notifications. [Academic writes](../src/services/academics.service.js) · [Teacher scope](../src/services/teacherScope.service.js)
- **Assignments and chat.** Teacher work mutations check ownership and allocation, and student submission checks the published assignment and student scope. Chat requires active participants, current enrollment and teacher allocation, plus an active parent link for guardian chat. The message sender is a User reference. `clientMsgId` is a client replay identifier scoped by conversation and sender. Notifications belong to the referenced user. [Teacher work](../src/services/teacherWork.service.js) · [Student services](../src/services/student.service.js) · [Chat](../src/services/chat.service.js) · [Notifications](../src/services/notification.service.js)
- **Admissions, fees, and leave.** Approval can create an application invoice using a service-level fee lookup. Invoice has no FeeStructure reference. Enrollment requires a paid application invoice. Payment processing verifies the capture and changes the invoice and payment in one transaction. `eventId`, `orderId`, and `providerId` are external identifiers. Leave review is scoped through the teacher’s eligible section and student. [Admissions](../src/services/admission.service.js) · [Payments](../src/services/payment.service.js) · [Leave review](../src/services/teacherLeave.service.js)
- **CMS and media.** Gallery and hero mutations look up active Media. Public images expose only the URL and disappear from those projections after the linked Media is archived. `Media.publicId` identifies an external image. Soft archive makes no Cloudinary deletion. [CMS](../src/services/cms.service.js) · [Public projections](../src/services/publicContent.service.js) · [Media](../src/services/media.service.js)
- **Knowledge.** `chunks` is an embedded string array and `vectors` an embedded array of numeric arrays. Ingestion validates one 512-value vector per chunk. Vectors are excluded by default and cleared on archive. Retrieval filters active documents by the caller’s role or the `all` audience. Audience is a string without a reference. [Knowledge model](../src/models/knowledge.model.js) · [Ingestion](../src/services/knowledge.service.js) · [Policy retrieval](../src/services/policyQuery.service.js)
- **Logical identifiers and computed views.** `Audit.target` can refer to different kinds of records depending on its action. `Audit.before` is a persisted string. Neither field is an embedded document or a declared reference. Enquiry `ticketId` is the created Enquiry ID. Public and dashboard objects are computed DTOs. [Audit](../src/models/audit.model.js) · [Enquiries](../src/services/enquiry.service.js) · [Dashboard](../src/services/adminRead.service.js)
