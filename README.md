# SchoolHub Backend

Backend application for the SchoolHub school
management and AI portal.

## Project

Four-week MERN Stack Development Internship.

## Branches

- main: Stable, mentor-approved code.
- develop: Shared development branch.
- feature/*: Individual feature development.
- fix/*: Bug fixes.

## Development Rules

- Do not push directly to main after initialization.
- Create feature branches from develop.
- Test changes before creating a pull request.
- Obtain a code review before merging.
- Never commit credentials or environment secrets.
- Use dummy data for development.

## Synthetic dataset

See the [seed guide](docs/SEED_DATASET.md) for the development-only dataset
and reset commands.

## Public Enquiry API

`POST /api/v1/public/enquiries` returns `201` for a newly created ticket.
An identical replay with the original `Idempotency-Key` and `X-Enquiry-Token`
returns `200` with the same ticket ID. Reusing the proof with a changed payload
returns `409`. Invalid proof receives a generic denial. The API contract lists
`201` as the primary status and `200` in `alternateSuccessStatuses`.

## Login limits and recovery

Hosted login uses durable fixed windows of 15 requests per normalized network
per minute, 5 attempts per email and network per 15 minutes, and 10 password
comparisons per email per 15 minutes across all networks. Correct credentials
and dummy comparisons share that budget. Concurrent admissions use atomic
database counters, and a transaction retry rechecks the verified credential
instead of comparing it again. Users behind the same school NAT share the
network limit.

Verified-email recovery and authorized Admin-assisted replacement for eligible
legacy accounts use their existing controls. Replacement revokes sessions and
leaves login limits in force. The new password can be used when the applicable
windows have capacity. Sustained abuse can still delay password sign-in, and a
fixed-window boundary permits traffic from two successive windows close together.

## Metadata export

Run `node export.js <output-directory>` to write API, model, and form metadata.
The API output preserves supported alternate success statuses, documented
request headers, and replay statuses.

## Academic API

All endpoints are mounted under `/api/v1` and require a bearer token.

Admin CRUD: `/admin/enrollments`, `/admin/allocations`, `/admin/timetables`,
and `/admin/exams`.

Student reads: `/student/dashboard`, `/student/attendance`, `/student/results`,
`/student/assignments`, `/student/profile`, `/student/teachers`,
`/student/timetable`, `/student/exams`, and `/student/resources`.

Student reads are scoped to the signed-in student's enrollment for the optional
`sessionId` query parameter (current session by default). Exam schedules include
active exams regardless of publication status, while results include marks only
for published exams. Attendance summaries use daily (period-zero) records, and
assignments use the communication module's published status. Enrollment writes
reserve capacity transactionally. Timetable uniqueness is enforced by
teacher/session/day/period and section/day/period.

An authenticated Parent with an active guardian link can read a pending
Student's otherwise eligible academic and financial records. The link, account
role, archive state, and existing resource checks still apply. Pending Students
must activate before using Student endpoints.

Attendance and results are returned in chronological order. An empty daily
attendance summary has zero days and a null percentage. Result grades are A+
(90%+), A (80-89.99%), B (60-79.99%), C (40-59.99%), and F (below 40%);
absences use `isAbsent` and do not have a separate grade. Parent progress is
available through the shared academic view and contains `results` and
`monthly`; it is not exposed as a student `/progress` endpoint. The monthly
items contain the month and attendance percentage.
