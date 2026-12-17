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

Student reads: `/student/dashboard`, `/student/profile`, `/student/teachers`,
`/student/attendance`, `/student/timetable`, `/student/exams`,
`/student/assignments`, `/student/resources`, `/student/results`, and
`/student/progress`.

Student reads are scoped to the signed-in student's current enrollment and only
return published academic records. Enrollment writes reserve section capacity
within a transaction; timetable writes reject overlapping section or teacher
schedules.