import { check } from '../utils/error.util.js'
import { page } from '../utils/pagination.util.js'
import { active, get, same, one } from '../utils/records.util.js'
import { runWrite } from './write.service.js'
import { notify } from './notification.service.js'
import { findTeacherRoster, teacherWorkScope, allowedSubject } from './teacherScope.service.js'
import { Assignment } from '../models/assignment.model.js'
import { Resource } from '../models/resource.model.js'
import { Submission } from '../models/submission.model.js'
import { Section } from '../models/section.model.js'
import { Subject } from '../models/subject.model.js'
import { guardAcademicReference } from './academicScope.service.js'

export async function listTeacherResources(ctx) {
  const scope = await teacherWorkScope(ctx)
  return page(Resource.find(scope), ctx.query)
}

export async function getTeacherResource(ctx) {
  const scope = await teacherWorkScope(ctx)
  return one(Resource, { ...scope, _id: ctx.key })
}

export async function listTeacherAssignments(ctx) {
  const scope = await teacherWorkScope(ctx)
  return page(Assignment.find(scope), ctx.query)
}

export async function getTeacherAssignment(ctx) {
  const scope = await teacherWorkScope(ctx)
  return one(Assignment, { ...scope, _id: ctx.key })
}

export async function getOwnedAssignment({ actor, key }) {
  const assignment = await get(Assignment, key)
  check(same(assignment.teacherId, actor.id), 403, 'Assignment ownership required')
  return assignment
}

export function findAssignmentSubmissions(assignmentId) {
  return Submission.find({ assignmentId, ...active }).populate('studentId', '_id name')
}

async function checkAssignmentChanges(assignment, changes) {
  const changesMaxMarks = changes.maxMarks !== undefined && changes.maxMarks !== assignment.maxMarks
  const isDraft = (changes.status ?? assignment.status) === 'draft'
  if (!changesMaxMarks && !isDraft) return
  if (!(await Submission.exists({ assignmentId: assignment._id }))) return

  check(!changesMaxMarks, 409, 'Cannot change maximum marks after submissions exist')
  check(!isDraft, 409, 'Cannot set assignment to draft after submissions exist')
}

// Notify each eligible student once per transition into published status, including initial publication.
async function notifyPublication(doc, section, previousStatus) {
  if (doc.status !== 'published' || previousStatus === 'published') return
  const roster = await findTeacherRoster(section)
  const studentIds = new Set(roster.map((row) => String(row.studentId._id)))
  for (const studentId of studentIds) {
    await notify(studentId, `Assignment published: ${doc.title}`)
  }
}

// Ownership survives reassignment, so edits also require a current allocation for the section and subject.
async function loadTeacherWorkForWrite({ actor, key }, Model) {
  const isAssignment = Model === Assignment
  const doc = isAssignment ? await getOwnedAssignment({ actor, key }) : await get(Model, key)
  if (!isAssignment) check(same(doc.teacherId, actor.id), 403, 'Teacher ownership required')
  const section = await allowedSubject(actor.id, doc.sectionId, doc.subjectId)
  return { doc, section }
}

export function createTeacherAssignment(input) {
  return runWrite(input, { action: 'POST /teacher/assignments' }, async ({ actor, body }) => {
    const section = await allowedSubject(actor.id, body.sectionId, body.subjectId)
    await guardAcademicReference(Section, { _id: body.sectionId })
    await guardAcademicReference(Subject, { _id: body.subjectId })
    const doc = await Assignment.create({ ...body, teacherId: actor.id })
    await notifyPublication(doc, section)
    return doc
  })
}

export function updateTeacherAssignment(input) {
  return runWrite(input, { action: 'PATCH /teacher/assignments/:id' }, async (ctx) => {
    check(Object.keys(ctx.body).length, 400, 'Empty edit')
    const { doc, section } = await loadTeacherWorkForWrite(ctx, Assignment)
    const previousStatus = doc.status
    await checkAssignmentChanges(doc, ctx.body)
    doc.set(ctx.body)
    await doc.save()
    await notifyPublication(doc, section, previousStatus)
    return doc
  })
}

export function archiveTeacherAssignment(input) {
  return runWrite(input, { action: 'DELETE /teacher/assignments/:id' }, async (ctx) => {
    const { doc } = await loadTeacherWorkForWrite(ctx, Assignment)
    doc.archived = true
    doc.archiveReason = ctx.body.reason
    return doc.save()
  })
}

export function createTeacherResource(input) {
  return runWrite(input, { action: 'POST /teacher/resources' }, async ({ actor, body }) => {
    await allowedSubject(actor.id, body.sectionId, body.subjectId)
    await guardAcademicReference(Section, { _id: body.sectionId })
    await guardAcademicReference(Subject, { _id: body.subjectId })
    const doc = await Resource.create({ ...body, teacherId: actor.id })
    return doc
  })
}

export function updateTeacherResource(input) {
  return runWrite(input, { action: 'PATCH /teacher/resources/:id' }, async (ctx) => {
    check(Object.keys(ctx.body).length, 400, 'Empty edit')
    const { doc } = await loadTeacherWorkForWrite(ctx, Resource)
    doc.set(ctx.body)
    await doc.save()
    return doc
  })
}

export function archiveTeacherResource(input) {
  return runWrite(input, { action: 'DELETE /teacher/resources/:id' }, async (ctx) => {
    const { doc } = await loadTeacherWorkForWrite(ctx, Resource)
    doc.archived = true
    doc.archiveReason = ctx.body.reason
    return doc.save()
  })
}
