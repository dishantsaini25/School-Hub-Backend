import { z } from 'zod'
import { crud } from '../http.js'
import { account } from '../identity/auth.js'
import { active, check, date, get, id, positive, text } from '../schema.js'
import {
  AcademicSession,
  Allocation,
  Class,
  Enrollment,
  Section,
  Subject,
} from './models.js'

crud(
  '/admin/sessions',
  AcademicSession,
  {
    name: text,
    startDate: date,
    endDate: date,
    isCurrent: z.boolean(),
  },
  {
    validate: (doc) =>
      check(
        doc.endDate > doc.startDate,
        400,
        'End date must be later than start date',
      ),
    remove: async (doc) => {
      check(!doc.isCurrent, 409, 'Cannot archive the current session')
      check(
        !(await Section.exists({ sessionId: doc._id, ...active })),
        409,
        'Session has active sections',
      )
    },
  },
)

crud(
  '/admin/classes',
  Class,
  {
    name: text,
  },
  {
    remove: async (doc) =>
      check(
        !(await Section.exists({ classId: doc._id, ...active })) &&
          !(await Subject.exists({ classId: doc._id, ...active })),
        409,
        'Class has active sections or subjects',
      ),
  },
)

crud(
  '/admin/sections',
  Section,
  {
    sessionId: id,
    classId: id,
    name: text,
    capacity: positive,
    classTeacherId: id,
  },
  {
    patch: { name: text, capacity: positive, classTeacherId: id },
    validate: async (doc, ctx) => {
      await get(AcademicSession, doc.sessionId)
      await get(Class, doc.classId)
      check(
        await account(doc.classTeacherId, 'teacher'),
        404,
        'Teacher unavailable',
      )

      if (ctx.key && ctx.body.capacity !== undefined) {
        const previous = check(
          await Section.findOne({ _id: doc._id, ...active }),
          404,
          'Section unavailable',
        )
        if (doc.capacity < previous.capacity) {
          const enrollments = await Enrollment.countDocuments({
            sectionId: doc._id,
            ...active,
          })
          check(
            doc.capacity >= enrollments,
            409,
            'Capacity is below active enrollment count',
          )
        }
      }
    },
    remove: async (doc) =>
      check(
        !(await Enrollment.exists({ sectionId: doc._id, ...active })) &&
          !(await Allocation.exists({ sectionId: doc._id, ...active })),
        409,
        'Section has active enrollments or allocations',
      ),
  },
)

crud(
  '/admin/subjects',
  Subject,
  {
    classId: id,
    name: text,
    code: text,
  },
  {
    patch: { name: text, code: text },
    validate: (doc) => get(Class, doc.classId),
    remove: async (doc) =>
      check(
        !(await Allocation.exists({ subjectId: doc._id, ...active })),
        409,
        'Subject has active allocations',
      ),
  },
)
