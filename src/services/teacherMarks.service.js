import { check } from '../utils/error.util.js'
import { active, get, same } from '../utils/records.util.js'
import { audit } from './audit.service.js'
import { runWrite } from './write.service.js'
import { teacherAcademicScope, allocationPairs, pairFilter, checkSectionStudents, allowedSubject, checkStudentMembership } from './teacherScope.service.js'
import { Exam } from '../models/exam.model.js'
import { Mark } from '../models/mark.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { guardAcademicReference } from './academicScope.service.js'

export function checkExamScore(marks, absent, maxMarks) {
  check(Number.isSafeInteger(marks) && marks >= 0 && marks <= maxMarks, 400, 'Invalid exam marks')
  check(!absent || marks === 0, 400, 'Absent students must receive zero marks')
}

async function unpublishedExam(teacherId, examId) {
  const exam = await get(Exam, examId)
  const section = await allowedSubject(teacherId, exam.sectionId, exam.subjectId)
  check(!exam.published, 409, 'Published exams cannot receive mark changes')
  return { exam, section }
}

async function lockExamForMarks(exam) {
  // Like seat reservations, write the shared document to force concurrent retries.
  const result = await Exam.updateOne(
    { _id: exam._id, __v: exam.__v, published: false, ...active },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(result.modifiedCount === 1, 409, 'Exam changed before marks could be saved')
}

export async function listMarks({ actor }) {
  const { validAllocationsBySection } = await teacherAcademicScope(actor.id)
  const exams = await Exam.find({
    ...active,
    ...pairFilter(allocationPairs(validAllocationsBySection)),
  }).select('_id')
  return Mark.find({
    ...active,
    enteredBy: actor.id,
    examId: { $in: exams.map((exam) => exam._id) },
  }).sort({ createdAt: -1, _id: -1 })
}

// Check the whole batch before writing. One audit covers the exam rather than each individual score.
export function createMarks(input) {
  return runWrite(input, { action: 'POST /teacher/marks/bulk', auditMode: 'custom' }, async ({ actor, body }) => {
    const { exam, section } = await unpublishedExam(actor.id, body.examId)
    const enrollments = await checkSectionStudents(section, body.entries.map((entry) => entry.studentId))
    for (const entry of body.entries) checkExamScore(entry.marksObtained, entry.isAbsent, exam.maxMarks)
    await lockExamForMarks(exam)
    for (const enrollmentId of enrollments.map(({ id }) => id).sort())
      await guardAcademicReference(Enrollment, { _id: enrollmentId }, 409)
    const rows = await Mark.insertMany(body.entries.map((entry) => ({
      ...entry,
      examId: exam._id,
      enteredBy: actor.id,
    })))
    await audit(actor, 'POST /teacher/marks/bulk', String(exam._id))
    return rows
  })
}

// A current allocation alone cannot authorize edits to marks entered by another teacher.
export function correctMark(input) {
  return runWrite(input, { action: 'PATCH /teacher/marks/:id', auditMode: 'custom' }, async ({ actor, key, body }) => {
    const mark = await get(Mark, key)
    check(same(mark.enteredBy, actor.id), 403, 'Mark ownership required')
    const { exam, section } = await unpublishedExam(actor.id, mark.examId)
    await checkStudentMembership(section, mark.studentId)
    checkExamScore(body.marksObtained, body.isAbsent, exam.maxMarks)
    await lockExamForMarks(exam)
    const before = JSON.stringify({ marksObtained: mark.marksObtained, isAbsent: mark.isAbsent })
    mark.marksObtained = body.marksObtained
    mark.isAbsent = body.isAbsent
    await mark.save()
    await audit(actor, 'PATCH /teacher/marks/:id', key, body.reason, before)
    return mark
  })
}
