import {
  getStudentDashboardSchema,
  getStudentAttendanceSchema,
  getStudentTimetableSchema,
  getStudentExamsSchema,
  getStudentResultsSchema,
  getStudentTeachersSchema,
  getStudentAssignmentsSchema,
  getStudentProfileSchema,
  getStudentResourcesSchema,
} from '../validators/student.validator.js'
import { entry } from './entry.js'

// Family contracts reuse these descriptions for the academic views shared with students.
export const reads = Object.freeze({
  dashboard:
    'name, section, rollNo, attendancePercent, latestResult, assignments',
  attendance: 'days, percentage, records[]',
  timetable: 'Timetable[]',
  exams: 'Exam[]',
  results: 'published paper scores, percentage, grade[]',
  teachers: 'Allocation[] with names',
  assignments: 'Assignment[] with submission',
  profile: 'student, enrollment, section',
  resources: 'Resource[]',
})

export const studentContract = [
  entry({
    method: 'GET',
    path: '/student/dashboard',
    access: 'student',
    status: 200,
    output: reads.dashboard,
    schema: getStudentDashboardSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/attendance',
    access: 'student',
    status: 200,
    output: reads.attendance,
    schema: getStudentAttendanceSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/timetable',
    access: 'student',
    status: 200,
    output: reads.timetable,
    schema: getStudentTimetableSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/exams',
    access: 'student',
    status: 200,
    output: reads.exams,
    schema: getStudentExamsSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/results',
    access: 'student',
    status: 200,
    output: reads.results,
    schema: getStudentResultsSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/teachers',
    access: 'student',
    status: 200,
    output: reads.teachers,
    schema: getStudentTeachersSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/assignments',
    access: 'student',
    status: 200,
    output: reads.assignments,
    schema: getStudentAssignmentsSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/profile',
    access: 'student',
    status: 200,
    output: reads.profile,
    schema: getStudentProfileSchema,
  }),
  entry({
    method: 'GET',
    path: '/student/resources',
    access: 'student',
    status: 200,
    output: reads.resources,
    schema: getStudentResourcesSchema,
  }),
]
