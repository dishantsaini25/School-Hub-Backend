import { z } from 'zod'
import { crud } from '../http.js'
import { date, id, positive, text } from '../schema.js'
import { AcademicSession, Class, Section, Subject } from './models.js'

crud('/academics/sessions', AcademicSession, {
  name: text,
  startDate: date,
  endDate: date,
  isCurrent: z.boolean(),
})

crud('/academics/classes', Class, {
  name: text,
})

crud('/academics/sections', Section, {
  sessionId: id,
  classId: id,
  name: text,
  capacity: positive,
  classTeacherId: id,
})

crud('/academics/subjects', Subject, {
  classId: id,
  name: text,
  code: text,
})
