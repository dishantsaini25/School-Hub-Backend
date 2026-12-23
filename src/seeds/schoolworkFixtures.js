function addWork(add, { teacher, section, allocations, roster, onDate }) {
  const shared = { teacherId: teacher._id, sectionId: section._id, subjectId: allocations[0].subjectId }
  const assignment = add('Assignment', {
    ...shared, title: 'Read and reflect', description: 'Write a short response to the class reading.',
    maxMarks: 20, dueDate: onDate(-8), status: 'published',
  }, onDate(-16))
  add('Assignment', {
    ...shared, subjectId: allocations[1].subjectId, title: 'Next lesson worksheet',
    description: 'Prepare the worksheet before publication.', maxMarks: 25, dueDate: onDate(7), status: 'draft',
  })
  add('Resource', { ...shared, title: 'Lesson reference', description: 'Review the key terms from this unit.' })
  roster.forEach(({ _id: userId }, index) => {
    add('Notification', { userId, text: 'Assignment published: Read and reflect', read: index % 3 === 0 }, onDate(-16))
    if (index >= 6) return
    const isLate = index % 3 === 2
    const submitted = onDate(isLate ? -7 : -9)
    const grade = index < 3 ? { marks: 15 + index, feedback: 'Clear explanation with a relevant example.' } : {}
    add('Submission', {
      assignmentId: assignment._id, studentId: userId,
      text: 'My example connects the reading to the class discussion.', isLate, ...grade,
    }, submitted)
    if (index < 3) add('Notification', { userId, text: 'Assignment graded: Read and reflect', read: index === 0 }, onDate(-5))
  })
}

function addExam(add, { index, teacher, section, allocations, roster, admin, onDate }) {
  const published = index % 3 !== 2
  const exam = add('Exam', {
    sectionId: section._id, subjectId: allocations[0].subjectId, name: 'Mid-unit assessment',
    date: onDate(-12), maxMarks: 50, published, ...(published ? { publishedBy: admin._id } : {}),
  }, onDate(-20))

  const marked = published ? roster : roster.slice(0, 4)
  marked.forEach(({ _id: studentId }, position) => {
    const isAbsent = position === 8
    add('Mark', {
      examId: exam._id, studentId, enteredBy: teacher._id,
      marksObtained: isAbsent ? 0 : 28 + ((position * 5 + index) % 23), isAbsent,
    }, onDate(-11))
    if (published) add('Notification', { userId: studentId, text: 'Exam results published: Mid-unit assessment',
      read: position % 2 === 0 }, onDate(-10))
  })
}

function addLeave(add, { index, roster, guardians, section, teacher, onDate }) {
  const student = roster[0]
  const parent = guardians.get(student._id)
  const status = ['pending', 'approved', 'rejected'][index % 3]
  const day = onDate(status === 'pending' ? 3 : -4)
  add('LeaveRequest', {
    studentId: student._id, parentId: parent._id, sectionId: section._id,
    fromDate: day, toDate: day, reason: 'Family appointment', status,
    ...(status === 'pending' ? {} : { note: 'Reviewed by the class teacher.' }),
  }, onDate(status === 'pending' ? 0 : -6))
  add('Notification', {
    userId: status === 'pending' ? teacher._id : parent._id,
    text: status === 'pending' ? 'Leave pending' : `Leave ${status}`,
    read: false,
  }, onDate(status === 'pending' ? 0 : -5))
}

export function addSchoolworkFixtures(add, { accounts, guardians, onDate, scopes }) {
  scopes.forEach((scope, index) => {
    addWork(add, { ...scope, onDate })
    addExam(add, { ...scope, index, admin: accounts.admin[0], onDate })
    addLeave(add, { ...scope, index, guardians, onDate })
  })
}
