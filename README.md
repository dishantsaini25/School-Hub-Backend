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

For private development and demo fixtures, see the [synthetic dataset and
seed safety guide](docs/SEED_DATASET.md).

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

Attendance and results are returned in chronological order. An empty daily
attendance summary has zero days and a null percentage. Result grades are A+
(90%+), A (80-89.99%), B (60-79.99%), C (40-59.99%), and F (below 40%);
absences use `isAbsent` and do not have a separate grade. Parent progress is
available through the shared academic view and contains `results` and
`monthly`; it is not exposed as a student `/progress` endpoint. The monthly
items contain the month and attendance percentage.
