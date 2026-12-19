# Day 5 Academic Fixture Sequence

The end-to-end fixture is covered by the `Day 5 academic fixture sequence joins enrollment, grading and teacher scope` scenario in `test/teacher.test.js`. It creates fresh synthetic actors and academic records in the disposable MongoDB replica used by the teacher test suite; it does not add persistent seed users or credentials.

## Synthetic authorization actors

- **Subject teacher**: allocated to Grade A / Section A / Mathematics; authorized for that roster, exam marks, assignment, and grading.
- **Other teacher**: allocated to Grade A / Section B / Science; denied access to Section A and its work.

The fixture also creates an admin, two Section A students, and one Section B student. IDs and bearer tokens are generated for each test run.

## Workflow order

1. Admin enrolls two students in Section A and one in Section B.
2. Admin allocates Subject teacher to Section A / Mathematics and Other teacher to Section B / Science.
3. Subject teacher reads the Section A roster; Other teacher is denied.
4. Admin creates the Section A exam. Subject teacher records marks for the full roster; Other teacher is denied. Admin then publishes the complete exam, and a Section A student verifies the published result.
5. Subject teacher publishes a Section A assignment; Other teacher cannot create work for that scope.
6. An enrolled Section A student submits. Subject teacher retrieves the submission; the Section B student is denied.
7. Subject teacher grades the submission; Other teacher is denied. The student verifies the grade and feedback through their assignment list and sees the grading notification in their inbox.

## Run

```powershell
node --test test/teacher.test.js
```

The test starts its own loopback-only replica set and cleans it up afterward. At preparation, the branch was based on develop commit `6382220dbd4b3e720d267ecb4e5fdfb156c98267`.
