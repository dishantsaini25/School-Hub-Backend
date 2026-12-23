# SchoolHub synthetic dataset

These commands are for the four private student databases and `schoolhub_demo`.
They use one fixture graph. Treat the data as disposable and synthetic. Obtain
separate approval before running a seed or reset on any persistent database.

## Configuration

For private seeding, keep the ordinary ignored `.env` and set:

- `NODE_ENV=development`
- `SEED_STUDENT` to your assigned `s1`, `s2`, `s3`, or `s4`
- `MONGODB_URI` to the matching `schoolhub_dev_s1` through `schoolhub_dev_s4` database, with the database name in the URI path
- `SEED_PASSWORD` to a private synthetic login password of at least 12 characters and at most 72 bytes
- `SEED_REFERENCE_DATE` to an ISO school date (`YYYY-MM-DD`) no later than today in the school's timezone

Private seed commands reject an inherited `MONGODB_URI`, `SEED_STUDENT`, or
`NODE_ENV` that conflicts with a value in `.env`. Unset the conflicting shell
variable before running the command. Normal `npm run dev` and application
startup keep their existing configuration behavior.

For demo seeding, place the development-only seed settings in `.env.demo` and
omit `SEED_STUDENT`. Use a URI targeting `schoolhub_demo`. A missing profile or a
conflicting inherited seed setting prevents the command from running. The demo
seed loader uses this explicit file and does not load the default `.env`.

Keep all settings and credentials local. The seed does not need the JWT secret
or provider credentials. A running application still has its normal runtime
configuration requirements.

## Before persistent use

An authorized database owner must approve and provision the target and the
following controls before anyone runs these commands.

1. Use a replica set or sharded topology and provision the exact target
   database. Create a collection named `__schoolhub_seed_control` containing one
   record with `_id: "target"`, `target: "<exact database name>"`, and
   `revision: 0`. This is operational metadata and is excluded from fixture data
   counts. The seed cannot provision that record or select a database by name
   alone.
2. A student can use the existing private application credential. MongoDB must
   report one authenticated principal with exactly the built-in `readWrite`
   role on the database assigned to `SEED_STUDENT`. No special private username
   is required. Use `schoolhub_demo_seed` for initial demo seeding and reserve
   `schoolhub_demo_seed_operator` for authorized demo resets. Each demo
   credential must have only `readWrite` on `schoolhub_demo`. Keep demo seed
   credentials separate from the demo application credential. Keep seed
   credentials and control records off production infrastructure.
3. For an initial seed, leave data collections empty and keep application
   writers stopped until the operation completes.
4. Before a private reset, the owner must stop the application and every other
   writer, prevent concurrent writes, and take any required backup. Private
   reset requires exact confirmation and the seed control record.
5. Before a demo reset, secure the same operational isolation and place a
   single-use maintenance grant on the control record. Set `maintenance.owner`
   to the authenticated demo reset operator, `maintenance.exclusive` to
   `true`, and `maintenance.expiresAt` to a BSON Date no more than 30 minutes
   ahead. The demo reset checks and consumes this grant inside the transaction.
6. Confirm the dataset version and reference date with the team. Choose a
   reference date near the intended demo to keep the generated current session
   and dates useful. Never seed against existing work you need to preserve.

## Commands

Run `npm run seed` in the backend directory for an approved initial private
seed. For a reset, use the command for your assigned database:

| Student | `SEED_STUDENT` | Reset command |
|---|---|---|
| S1 | `s1` | `npm run seed:reset -- --confirm=schoolhub_dev_s1` |
| S2 | `s2` | `npm run seed:reset -- --confirm=schoolhub_dev_s2` |
| S3 | `s3` | `npm run seed:reset -- --confirm=schoolhub_dev_s3` |
| S4 | `s4` | `npm run seed:reset -- --confirm=schoolhub_dev_s4` |

Demo operators use the separately configured profile:

```sh
npm run seed:demo
npm run seed:demo:reset -- --confirm=schoolhub_demo
```

The commands check the requested operation, parsed URI database, actual
connection, scoped principal, and provisioned control record before model
initialization. Initial seeding refuses populated data collections. Reset
deletes the registered model records, including old sessions, and rebuilds the
fixture in one transaction. It refuses populated collections outside the
registered model set. Updating the control record inside the transaction
serializes seed and reset commands for that database. The database owner is
responsible for excluding application and direct database writers. A principal
with `readWrite` can make direct database changes outside the seed command.
A failed reset preserves existing records and, for demo, its maintenance
grant. Collections and indexes prepared before the transaction may remain.

The command prints only the database name, reference date, and record counts.
It never prints the URI, password, auth values, or application tracking tokens.

## Dataset v1

The legacy accounts are `admin`, `teacher`, `teacher2`, `student`,
`student2`, `student3`, `student4`, `parent`, and `parent2`, all at
`@school.test`. `parent` retains two children, `parent2` retains
`student3`, and `student4` is unlinked. One other parent has no child.

| Domain | Seed contents |
|---|---|
| Identity | 2 admins, 12 teachers, 120 students, 90 parents, and 119 guardian links |
| Academics | 2 sessions, 6 classes, 12 current and 2 historical sections, 48 class-specific subjects across 8 names, 140 enrollments, 24 teacher allocations |
| Attendance and timetable | 30 school days, 3,600 daily records, 720 period records, 144 timetable entries, 12 leave requests |
| Schoolwork | 24 assignments, 72 submissions, 36 graded submissions, 12 resources, 12 exams (8 published), and 96 marks |
| Office | 9 applications across submitted, approved, and rejected stages, 12 fee structures, 27 unpaid invoices, and 15 enquiries |
| CMS | 2 pages, 1 setting, 10 notices, 6 events, and 12 FAQs with draft and published examples |
| Communication | 24 conversations, 72 messages, and 324 notifications with read and unread states |

The two additional historical sections support returning student views. The
same fixture version and reference date produce equivalent records and
relationships. MongoDB IDs, password hashes, and deliberately unavailable
application tracking credentials vary. Application tracking credentials are
generated but the plaintext is discarded.

No login sessions, payment or webhook records, media uploads, or policy
embeddings are seeded. Checkout, paid or enrolled admission snapshots,
media-backed CMS, and provider-backed policy retrieval remain deferred.

## Disposable verification

`node --test test/seedTarget.test.js test/seedDataset.test.js` runs guard and
dataset tests. The integration test uses the existing local replica harness
and rejects URIs outside its disposable loopback target. A local `mongod` is
required. `npm test` runs the full regression. It includes Supertest's ephemeral
loopback listeners and does not start the standalone backend.
