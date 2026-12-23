import { states } from '../utils/attendanceStates.util.js'

const subjectNames = {
  MAT: 'Mathematics',
  ENG: 'English',
  SCI: 'Science',
  HIS: 'History',
  GEO: 'Geography',
  ART: 'Art',
  CSC: 'Computing',
  PED: 'Physical Education',
}

function schoolDays(onDate) {
  const days = []
  for (let offset = 0; days.length < 30; offset -= 1) {
    const date = onDate(offset)
    if (new Date(date).getUTCDay() !== 0) days.unshift(date)
  }
  return days
}

function attendanceStatus(student, day) {
  const sample = (student * 7 + day * 3) % 23
  return sample < 3 ? states[sample + 1] : 'present'
}

function addSchedule(add, scope, sessionId, days) {
  const { section, roster, teacher, allocations } = scope
  for (let day = 1; day <= 6; day += 1) {
    allocations.forEach(({ subjectId }, index) => {
      add('Timetable', { sessionId, teacherId: teacher._id, sectionId: section._id,
        subjectId, day, period: index + 1, room: scope.room })
    })
  }

  days.forEach((date, dayIndex) => {
    roster.forEach(({ _id: studentId }, index) => {
      const record = {
        studentId, sectionId: section._id, date, period: 0, markedBy: teacher._id,
        status: attendanceStatus(index, dayIndex),
      }
      add('Attendance', record, date)
      if (dayIndex >= 24) {
        add('Attendance', { ...record, period: 1, subjectId: allocations[0].subjectId }, date)
      }
    })
  })
}

export function addAcademicFixtures(add, { accounts, onDate }) {
  const current = add('AcademicSession', {
    name: 'Example current academic session', startDate: onDate(-90), endDate: onDate(150), isCurrent: true,
  })
  const previous = add('AcademicSession', {
    name: 'Example previous academic session', startDate: onDate(-365), endDate: onDate(-91), isCurrent: false,
  })
  const days = schoolDays(onDate)
  const classes = []
  const scopes = []

  for (let classIndex = 0; classIndex < 6; classIndex += 1) {
    const grade = 6 + classIndex
    const classroom = add('Class', { name: `Grade ${grade}` })
    classes.push(classroom)
    const classId = classroom._id
    const subjects = Object.entries(subjectNames).map(([code, name]) => add('Subject', { classId, name, code }))

    for (const [sectionIndex, name] of ['A', 'B'].entries()) {
      const index = classIndex * 2 + sectionIndex
      const teacher = accounts.teacher[index]
      const teacherId = teacher._id
      const roster = accounts.student.slice(index * 10, index * 10 + 10)
      const sectionFields = { classId, name, capacity: 14, classTeacherId: teacherId }
      const section = add('Section', { ...sectionFields, sessionId: current._id })
      const sectionId = section._id
      const historicSection = classIndex === 0
        ? add('Section', { ...sectionFields, sessionId: previous._id })
        : null
      roster.forEach(({ _id: studentId }, studentIndex) => {
        const rollNo = String(studentIndex + 1).padStart(2, '0')
        add('Enrollment', { studentId, sessionId: current._id, sectionId, rollNo })
        if (historicSection) {
          add('Enrollment', { studentId, sessionId: previous._id, sectionId: historicSection._id, rollNo }, onDate(-150))
        }
      })
      const subjectIndexes = [index % subjects.length, (index + 1) % subjects.length]
      const allocations = subjectIndexes.map((subjectIndex) => add('Allocation', {
        teacherId, sectionId, subjectId: subjects[subjectIndex]._id,
      }))
      const scope = { section, roster, teacher, allocations, room: `Room ${grade}${sectionIndex + 1}` }
      scopes.push(scope)
      addSchedule(add, scope, current._id, days)
    }
  }

  return { current, classes, scopes }
}
