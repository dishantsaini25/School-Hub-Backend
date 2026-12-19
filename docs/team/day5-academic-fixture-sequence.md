# Day 5 Academic Fixture Sequence

The end-to-end scenario is `Day 5 academic fixture sequence joins enrollment, grading and teacher scope` in `test/teacher.test.js`. It creates synthetic actors and academic records in the disposable replica used by that test file. It does not create persistent seed users or credentials.

## Actors and academic prerequisites

- **Admin** creates and maintains sessions, classes, sections, subjects, enrollments, allocations, timetables, and exams.
- **Subject teacher** is allocated Grade A / Section A / Mathematics. That exact active section/subject allocation authorizes the subject roster, period attendance, exam marks, assignments, and grading.
- **Class teacher** is the `classTeacherId` on Section A. Section-level attendance (period `0`) is authorized through this relationship; it is distinct from subject-teacher allocation.
- **Other teacher** is allocated Grade A / Section B / Science and must be denied Section A data and writes.
- **Student One** and **Student Two** are actively enrolled in Section A. **Outside Student** is enrolled in Section B.

Create prerequisites in dependency order:

1. Create a current academic session whose inclusive start/end dates contain today and the dates used for exams and attendance.
2. Create Grade A, then Section A and Section B under that class and session. Each section needs a valid teacher as its class teacher and enough capacity for the fixture roster.
3. Create Mathematics and Science under Grade A. A section and its subject must belong to the same class.
4. Create active enrollments: Student One and Student Two in Section A, Outside Student in Section B. The enrollment session must equal the section's session; roll numbers must be unique within the relevant scope.
5. Create the subject allocations: Subject teacher → Section A / Mathematics; Other teacher → Section B / Science. Allocation needs a teacher, section, and subject from matching classes.

### Attendance prerequisites

Attendance is a teacher-owned write and is separate from the admin's attendance reads/academic setup. Before creating attendance, the teacher must have an active current-session scope and every attendance entry must target an actively enrolled student in that section. The date must be a valid ISO calendar date, no later than today, and inside the current session.

- Use **period `0` with no `subjectId`** for section-level attendance by the section's class teacher.
- Use **periods `1`–`8` with a `subjectId`** for subject-period attendance by a teacher allocated to that section/subject pair.
- To exercise both authorization paths, submit one bulk record for the subject teacher's allocated period and one for the class teacher's section-level period. Do not have the unallocated Section B teacher target Section A.
- Correct attendance only after capturing the created attendance ID; corrections must use the original marking teacher and preserve active student membership.

### Timetable prerequisites

Create a timetable only after the session, class, section, subject, and matching teacher allocation exist. The section and subject must share a class, and the specified teacher must be authorized for that exact section/subject pair. Complete allocation changes before creating timetable entries: an active timetable entry prevents the allocation from being modified. The service derives the timetable's session from the section; callers do not choose it.

Use a day in `1`–`6`, a period in `1`–`8`, and a non-empty room. Do not reuse a teacher or section slot already occupied in that session. Create one valid entry before checking the teacher timetable; list/read it back to verify persistence. A second conflicting slot is a negative case, not a retry candidate.

## Ordered cross-module workflow

1. Admin creates the academic session, class, sections, subjects, enrollments, and allocations in the order above.
2. Admin creates a non-conflicting timetable entry. Subject teacher reads their scoped timetable; another teacher cannot see or act on Section A.
3. Class teacher records Section A period-`0` attendance; Subject teacher records Mathematics period attendance. Verify the records are persisted and that a Section B actor cannot access Section A.
4. Subject teacher reads the Section A roster. Admin creates an exam for Section A / Mathematics dated inside the current session.
5. Subject teacher records marks for every active Section A student. An out-of-scope teacher is denied and incomplete marks must not be published. Admin publishes only after marks cover the active roster.
6. A Section A student reads the published result; an unrelated Section B student must not receive Section A results.
7. Subject teacher publishes a Section A assignment. Student One submits; the teacher retrieves the submission and grades it. Verify the grade/feedback in the student's assignment view and the grading notification in the student's inbox. Section B access and submission attempts are denied.
8. For parent-view integration, use an explicitly linked synthetic parent and query only that child's academic projections. This is S4-owned authorization behavior; do not treat a parent token as a substitute for student or teacher authorization.

Each write must have a successful response and a subsequent persisted/read-model assertion. Stop after a timeout, uncertain write, or failed assertion; do not resend it. Cleanup is fixture teardown only, in reverse dependency order, against the disposable replica.

## Concurrency coverage boundary

The Day 5 fixture and collection verify sequential assignment grading, scope denial, and the resulting student/notification views. The existing S3 regression scenario `competing grades including the maximum produce a single committed winner` in `test/s3-day4.test.js` issues two grade requests with `Promise.all`, expects one `200` and one `409`, then verifies the committed grade. It does not use a synchronization barrier, so which grade wins is intentionally nondeterministic; the S2 collection does not repeat that race. This is an evidence boundary, not a claim that concurrent grading is unsupported. Aadi's review is requested on the S2 test addition and this concurrency evidence/limitation. Do not change S3-owned application logic as part of this S2 verification task.

## Test harness and runtime gate

The existing focused test command is:

```powershell
node --test test/teacher.test.js
```

It uses the test suite's loopback-only disposable MongoDB replica and cleanup hooks. The final regression gate for this delivery is the complete backend suite, not this focused command or the historical 627-test result. The stated baseline is 643 tests; report any newly added tests separately. Runtime execution remains pending explicit approval.

## Verification provenance and current gate

The earlier delivery reported **644/644 backend regression tests** and **78/78 Newman requests**. The original Newman report and full regression log were not retained, and the exact tested HEAD/tree were not recorded. These historical figures are preserved as reported results, but they are not independently auditable evidence for this candidate.

REV-032-01 preparation updates the runner to retain sanitized machine-readable evidence outside both Git repositories. The consolidated verification—including the isolated Newman workflow, full backend regression suite, repository lint, and deterministic two-directory S1 exporter comparison—has **not** been executed. It requires separate explicit runtime approval. Do not treat preparation or static checks as a completed runtime result.

The final regression gate expects 644 tests based on the stated 643-test baseline plus the one Day 5 test addition. Report the actual test count and separately identify the added test; investigate any discrepancy instead of silently accepting it.
