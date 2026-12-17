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
reserve capacity transactionally, and timetable uniqueness is enforced by
session, day, period, teacher, and section.