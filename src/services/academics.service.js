import { Assignment } from '../models/assignment.model.js'
import { Resource } from '../models/resource.model.js'
import { Submission } from '../models/submission.model.js'
import { AcademicSession } from '../models/academicSession.model.js'
import { Allocation } from '../models/allocation.model.js'
import { Attendance } from '../models/attendance.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Exam } from '../models/exam.model.js'
import { Mark } from '../models/mark.model.js'
import { Section } from '../models/section.model.js'
import { Subject } from '../models/subject.model.js'
import { Timetable } from '../models/timetable.model.js'
import { active, get, same } from '../utils/records.util.js'
import { check } from '../utils/error.util.js'
import { guardActiveAccount } from './identity.service.js'
import { allowed, seat } from './academicScope.service.js'
import { archiveRecord, saveRecord, scopedFind, scopedList } from './crud.service.js'
import { runWrite } from './write.service.js'
import { findTeacherRoster } from './teacherScope.service.js'
import { notify } from './notification.service.js'

const validateAcademicSession = async (doc, ctx) => {
  check(doc.endDate > doc.startDate, 400, 'End date must be later than start date')
  if (ctx.key)
    check(
      !(await Exam.exists({
        sectionId: {
          $in: (
            await Section.find({ sessionId: ctx.key, ...active }).select('_id')
          ).map((section) => section._id),
        },
        ...active,
        $or: [
          { date: { $lt: doc.startDate } },
          { date: { $gt: doc.endDate } },
        ],
      })),
      409,
      'Session dates exclude an active exam',
    )
}

const guardAcademicSessionArchive = async (doc) => {
  check(!doc.isCurrent, 409, 'Cannot archive the current session')
  check(
    !(await Section.exists({ sessionId: doc._id, ...active })),
    409,
    'Session has active sections',
  )
}

const guardClassArchive = async (doc) =>
  check(
    !(await Section.exists({ classId: doc._id, ...active })) &&
      !(await Subject.exists({ classId: doc._id, ...active })),
    409,
    'Class has active sections or subjects',
  )

const validateSection = async (doc, ctx) => {
  await get(AcademicSession, doc.sessionId)
  await get(Class, doc.classId)
  check(await guardActiveAccount(doc.classTeacherId, 'teacher'), 404, 'Teacher unavailable')
  if (ctx.key && ctx.body.capacity !== undefined) {
    const locked = await Section.findOneAndUpdate(
      { _id: doc._id, ...active },
      { $inc: { __v: 1 } },
      { returnDocument: 'after', timestamps: false },
    )
    check(locked, 404, 'Section unavailable')
    doc.set('__v', locked.__v)
    const enrollmentCount = await Enrollment.countDocuments({
      sectionId: doc._id,
      ...active,
    })
    check(
      doc.capacity >= enrollmentCount,
      409,
      'Capacity is below active enrollment count',
    )
  }
}

// Assignments and resources also depend on the section, even after its roster has been cleared.
const guardSectionArchive = async (doc) =>
  check(
    !(await Enrollment.exists({ sectionId: doc._id, ...active })) &&
      !(await Allocation.exists({ sectionId: doc._id, ...active })) &&
      !(await Timetable.exists({ sectionId: doc._id, ...active })) &&
      !(await Exam.exists({ sectionId: doc._id, ...active })) &&
      !(await Attendance.exists({ sectionId: doc._id, ...active })) &&
      !(await Assignment.exists({ sectionId: doc._id, ...active })) &&
      !(await Resource.exists({ sectionId: doc._id, ...active })),
    409,
    'Section has active academic or communication records',
  )

const validateSubject = (doc) => get(Class, doc.classId)

const guardSubjectArchive = async (doc) =>
  check(
    !(await Allocation.exists({ subjectId: doc._id, ...active })) &&
      !(await Timetable.exists({ subjectId: doc._id, ...active })) &&
      !(await Exam.exists({ subjectId: doc._id, ...active })) &&
      !(await Attendance.exists({ subjectId: doc._id, ...active })) &&
      !(await Assignment.exists({ subjectId: doc._id, ...active })) &&
      !(await Resource.exists({ subjectId: doc._id, ...active })),
    409,
    'Subject has active academic or communication records',
  )

const validateEnrollment = async (doc) => {
  await get(AcademicSession, doc.sessionId)
  const section = await get(Section, doc.sectionId)
  check(same(section.sessionId, doc.sessionId), 400, 'Section session mismatch')
  await seat(doc)
}

// Marks and submissions reach the section indirectly through exams and assignments.
const guardEnrollmentArchive = async (doc) => {
  const exams = await Exam.find({ sectionId: doc.sectionId, ...active }).select('_id')
  const assignments = await Assignment.find({
    sectionId: doc.sectionId,
    ...active,
  }).select('_id')
  check(
    !(await Attendance.exists({
      studentId: doc.studentId,
      sectionId: doc.sectionId,
      ...active,
    })) &&
      !(await Mark.exists({
        studentId: doc.studentId,
        examId: { $in: exams.map((exam) => exam._id) },
        ...active,
      })) &&
      !(await Submission.exists({
        studentId: doc.studentId,
        assignmentId: { $in: assignments.map((assignment) => assignment._id) },
        ...active,
      })),
    409,
    'Enrollment has active attendance, results, or submissions',
  )
}

const validateAllocation = async (doc, ctx) => {
  check(await guardActiveAccount(doc.teacherId, 'teacher'), 404, 'Teacher unavailable')
  const section = await get(Section, doc.sectionId)
  const subject = await get(Subject, doc.subjectId)
  check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
  if (ctx.key)
    check(
      !(await Timetable.exists({
        ...active,
        sectionId: doc.sectionId,
        subjectId: doc.subjectId,
      })),
      409,
      'Allocation with timetable entries cannot be modified',
    )
}

const guardAllocationArchive = async (doc) =>
  check(
    !(await Timetable.exists({
      teacherId: doc.teacherId,
      sectionId: doc.sectionId,
      subjectId: doc.subjectId,
      ...active,
    })),
    409,
    'Allocation has active timetable entries',
  )

const validateTimetable = async (doc) => {
  const section = await get(Section, doc.sectionId)
  const subject = await get(Subject, doc.subjectId)
  check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
  const authorizedSection = await allowed(
    doc.teacherId,
    doc.sectionId,
    doc.subjectId,
  )
  doc.sessionId = authorizedSection.sessionId
}

const validateExam = async (doc, ctx) => {
  if (ctx.key) {
    const previous = await get(Exam, ctx.key)
    check(!previous.published, 409, 'Published exams cannot be modified')
    check(
      !(await Mark.exists({ examId: ctx.key, ...active })),
      409,
      'Exams with active marks cannot be modified',
    )
  }
  const section = await get(Section, doc.sectionId)
  const session = await get(AcademicSession, section.sessionId)
  const subject = await get(Subject, doc.subjectId)
  check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
  check(
    doc.date >= session.startDate && doc.date <= session.endDate,
    400,
    'Exam date must be within the academic session',
  )
  if (!ctx.key) doc.published = false
}

const guardExamArchive = async (doc) => {
  check(!doc.published, 409, 'Published exams cannot be archived')
  check(
    !(await Mark.exists({ examId: doc._id, ...active })),
    409,
    'Exam with results cannot be archived',
  )
}

export function listAcademicSessions(input) {
  return scopedList(AcademicSession, input)
}

export function getAcademicSession(input) {
  return scopedFind(AcademicSession, input)
}

export function createAcademicSession(input) {
  return runWrite(input, { action: 'POST /admin/sessions' }, (attempt) =>
    saveRecord(AcademicSession, attempt, { validate: validateAcademicSession }),
  )
}

export function updateAcademicSession(input) {
  return runWrite(input, { action: 'PATCH /admin/sessions/:id' }, (attempt) =>
    saveRecord(AcademicSession, attempt, { validate: validateAcademicSession }),
  )
}

export function archiveAcademicSession(input) {
  return runWrite(input, { action: 'DELETE /admin/sessions/:id' }, (attempt) =>
    archiveRecord(AcademicSession, attempt, { remove: guardAcademicSessionArchive }),
  )
}

export function listClasses(input) {
  return scopedList(Class, input)
}

export function getClass(input) {
  return scopedFind(Class, input)
}

export function createClass(input) {
  return runWrite(input, { action: 'POST /admin/classes' }, (attempt) =>
    saveRecord(Class, attempt),
  )
}

export function updateClass(input) {
  return runWrite(input, { action: 'PATCH /admin/classes/:id' }, (attempt) =>
    saveRecord(Class, attempt),
  )
}

export function archiveClass(input) {
  return runWrite(input, { action: 'DELETE /admin/classes/:id' }, (attempt) =>
    archiveRecord(Class, attempt, { remove: guardClassArchive }),
  )
}

export function listSections(input) {
  return scopedList(Section, input)
}

export function getSection(input) {
  return scopedFind(Section, input)
}

export function createSection(input) {
  return runWrite(input, { action: 'POST /admin/sections' }, (attempt) =>
    saveRecord(Section, attempt, { validate: validateSection }),
  )
}

export function updateSection(input) {
  return runWrite(input, { action: 'PATCH /admin/sections/:id' }, (attempt) =>
    saveRecord(Section, attempt, { validate: validateSection }),
  )
}

export function archiveSection(input) {
  return runWrite(input, { action: 'DELETE /admin/sections/:id' }, (attempt) =>
    archiveRecord(Section, attempt, { remove: guardSectionArchive }),
  )
}

export function listSubjects(input) {
  return scopedList(Subject, input)
}

export function getSubject(input) {
  return scopedFind(Subject, input)
}

export function createSubject(input) {
  return runWrite(input, { action: 'POST /admin/subjects' }, (attempt) =>
    saveRecord(Subject, attempt, { validate: validateSubject }),
  )
}

export function updateSubject(input) {
  return runWrite(input, { action: 'PATCH /admin/subjects/:id' }, (attempt) =>
    saveRecord(Subject, attempt, { validate: validateSubject }),
  )
}

export function archiveSubject(input) {
  return runWrite(input, { action: 'DELETE /admin/subjects/:id' }, (attempt) =>
    archiveRecord(Subject, attempt, { remove: guardSubjectArchive }),
  )
}

export function listEnrollments(input) {
  return scopedList(Enrollment, input)
}

export function getEnrollment(input) {
  return scopedFind(Enrollment, input)
}

export function createEnrollment(input) {
  return runWrite(input, { action: 'POST /admin/enrollments' }, (attempt) =>
    saveRecord(Enrollment, attempt, { validate: validateEnrollment }),
  )
}

export function updateEnrollment(input) {
  return runWrite(input, { action: 'PATCH /admin/enrollments/:id' }, (attempt) =>
    saveRecord(Enrollment, attempt, { validate: validateEnrollment }),
  )
}

export function archiveEnrollment(input) {
  return runWrite(input, { action: 'DELETE /admin/enrollments/:id' }, (attempt) =>
    archiveRecord(Enrollment, attempt, { remove: guardEnrollmentArchive }),
  )
}

export function listAllocations(input) {
  return scopedList(Allocation, input)
}

export function getAllocation(input) {
  return scopedFind(Allocation, input)
}

export function createAllocation(input) {
  return runWrite(input, { action: 'POST /admin/allocations' }, (attempt) =>
    saveRecord(Allocation, attempt, { validate: validateAllocation }),
  )
}

export function updateAllocation(input) {
  return runWrite(input, { action: 'PATCH /admin/allocations/:id' }, (attempt) =>
    saveRecord(Allocation, attempt, { validate: validateAllocation }),
  )
}

export function archiveAllocation(input) {
  return runWrite(input, { action: 'DELETE /admin/allocations/:id' }, (attempt) =>
    archiveRecord(Allocation, attempt, { remove: guardAllocationArchive }),
  )
}

export function listTimetables(input) {
  return scopedList(Timetable, input)
}

export function getTimetable(input) {
  return scopedFind(Timetable, input)
}

export function createTimetable(input) {
  return runWrite(input, { action: 'POST /admin/timetables' }, (attempt) =>
    saveRecord(Timetable, attempt, { validate: validateTimetable }),
  )
}

export function updateTimetable(input) {
  return runWrite(input, { action: 'PATCH /admin/timetables/:id' }, (attempt) =>
    saveRecord(Timetable, attempt, { validate: validateTimetable }),
  )
}

export function archiveTimetable(input) {
  return runWrite(input, { action: 'DELETE /admin/timetables/:id' }, (attempt) =>
    archiveRecord(Timetable, attempt),
  )
}

export function listExams(input) {
  return scopedList(Exam, input)
}

export function getExam(input) {
  return scopedFind(Exam, input)
}

export function createExam(input) {
  return runWrite(input, { action: 'POST /admin/exams' }, (attempt) =>
    saveRecord(Exam, attempt, { validate: validateExam }),
  )
}

export function updateExam(input) {
  return runWrite(input, { action: 'PATCH /admin/exams/:id' }, (attempt) =>
    saveRecord(Exam, attempt, { validate: validateExam }),
  )
}

export function archiveExam(input) {
  return runWrite(input, { action: 'DELETE /admin/exams/:id' }, (attempt) =>
    archiveRecord(Exam, attempt, { remove: guardExamArchive }),
  )
}

async function lockSectionRoster(section) {
  const result = await Section.updateOne(
    { _id: section._id, __v: section.__v, ...active },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(result.modifiedCount === 1, 409, 'Section roster changed before publication')
}

export function publishExam(input) {
  return runWrite(
    input,
    { action: 'PATCH /admin/exams/:id/publish' },
    async ({ actor, key }) => {
      const exam = await get(Exam, key)
      check(!exam.published, 409, 'Exam is already published')
      const section = await get(Section, exam.sectionId)

      await lockSectionRoster(section)
      const published = await Exam.updateOne(
        {
          _id: exam._id,
          __v: exam.__v,
          published: false,
          ...active,
        },
        {
          $set: { published: true, publishedBy: actor.id },
          $inc: { __v: 1 },
        },
      )
      check(published.modifiedCount === 1, 409, 'Exam changed before publication')

      const roster = await findTeacherRoster(section)
      const eligibleStudents = new Set(
        roster.map((enrollment) => String(enrollment.studentId._id)),
      )
      check(eligibleStudents.size > 0, 409, 'Cannot publish an exam with an empty roster')
      const marks = await Mark.find({ examId: exam._id, ...active })
      const marksByStudent = new Map()
      for (const mark of marks) {
        const studentId = String(mark.studentId)
        check(eligibleStudents.has(studentId), 409, 'Exam contains marks outside the active roster')
        check(!marksByStudent.has(studentId), 409, 'Exam contains duplicate active marks')
        check(
          Number.isSafeInteger(mark.marksObtained) &&
            mark.marksObtained >= 0 &&
            mark.marksObtained <= exam.maxMarks &&
            typeof mark.isAbsent === 'boolean' &&
            (!mark.isAbsent || mark.marksObtained === 0),
          409,
          'Exam contains invalid marks',
        )
        marksByStudent.set(studentId, mark)
      }
      check(
        marksByStudent.size === eligibleStudents.size,
        409,
        'Exam marks are incomplete for the active roster',
      )

      for (const studentId of eligibleStudents)
        await notify(studentId, `Exam results published: ${exam.name}`)

      return get(Exam, exam._id)
    },
  )
}
