# Synthetic development dataset

Seed and reset use the existing ignored `.env`. Set `NODE_ENV=development`,
keep the existing shared `MONGODB_URI` credential, and supply the synthetic
account `SEED_PASSWORD` (at least 12 characters and at most 72 bytes). The
URI must select `schoolhub_dev_s1`, `schoolhub_dev_s2`, `schoolhub_dev_s3`,
`schoolhub_dev_s4`, or `schoolhub_demo`. Use the private database assigned
to you. The seed takes its reference date from the current school date in
Indian Standard Time.

Run the commands from the backend repository after approval to use the
configured database.

| Operation | Command |
|---|---|
| Seed an empty approved database | `npm run seed` |
| Reset the configured private development database | `npm run seed:reset` |
| Reset the configured demo database | `npm run seed:reset -- --confirm=schoolhub_demo` |

Stop the application and every other writer before reset. Confirm that
`.env` selects the intended database and preserve any work needed later.
The existing shared development credential can write to multiple student
databases. The seed verifies the configured and connected database names.
It cannot enforce which student owns a target or prevent writes made
directly with that credential.

Initial seed refuses data in any registered application model collection.
Reset deletes only registered model records, including old login sessions,
and inserts the synthetic dataset in the same transaction. A failed write
rolls back those record changes. Collections and indexes prepared before
the transaction may remain. Unrelated collections are outside the reset
scope. The command prints the target, reference date, and record counts.

## Dataset

The existing accounts are `admin`, `teacher`, `teacher2`, `student`,
`student2`, `student3`, `student4`, `parent`, and `parent2`, all at
`@school.test`. The sibling links and deliberately unlinked student are
preserved.

| Domain | Included |
|---|---|
| Identity | 2 admins, 12 teachers, 120 students, 90 parents, 119 guardian links |
| Academics | 2 sessions, 6 classes, 14 sections, 48 class-specific subjects, 140 enrollments, 24 allocations |
| Attendance and timetable | 4,320 attendance records, 144 timetable entries, 12 leave requests |
| Schoolwork | 24 assignments, 72 submissions, 12 resources, 12 exams, 96 marks |
| Office | 12 fee structures, 27 unpaid invoices, 9 applications, 15 enquiries, 1 synthetic audit record |
| CMS | 2 pages, 1 setting, 10 notices, 6 events, 12 FAQs |
| Communication | 24 conversations, 72 messages, 324 notifications |

The same school date produces the same logical fixture graph. MongoDB IDs,
password hashes, and unused application tracking hashes vary. The dataset
contains no seeded login sessions, payments, provider records, uploaded media,
or policy embeddings.
