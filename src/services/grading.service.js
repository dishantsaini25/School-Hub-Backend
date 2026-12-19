import { Submission } from '../models/submission.model.js'
import { check } from '../utils/error.util.js'
import { get } from '../utils/records.util.js'
import { notify } from './notification.service.js'
import { allowedSubject, checkStudentMembership } from './teacherScope.service.js'
import { getOwnedAssignment } from './teacherWork.service.js'
import { runWrite } from './write.service.js'

export function gradeSubmission(input) {
  return runWrite(input, { action: 'PATCH /teacher/submissions/:id' }, async ({ actor, key, body }) => {
    const submission = await get(Submission, key)
    const assignment = await getOwnedAssignment({ actor, key: submission.assignmentId })
    const section = await allowedSubject(actor.id, assignment.sectionId, assignment.subjectId)
    await checkStudentMembership(section, submission.studentId)
    check(submission.marks === undefined && submission.feedback === undefined, 409, 'Submission is already graded')
    check(body.marks <= assignment.maxMarks, 400, 'Marks cannot exceed the assignment maximum')

    // The versioned save makes competing attempts retry or fail before notifying.
    submission.set({ marks: body.marks, feedback: body.feedback })
    await submission.save()
    await notify(submission.studentId, `Assignment graded: ${assignment.title}`)
    return submission
  })
}
