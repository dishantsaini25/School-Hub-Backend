import { view } from './academicView.service.js'

// Student views take identity from the authenticated actor. Session selection only changes the academic scope.
export function getStudentDashboard(input) {
  return view(input.actor.id, 'dashboard', input.query)
}

export function getStudentAttendance(input) {
  return view(input.actor.id, 'attendance', input.query)
}

export function getStudentTimetable(input) {
  return view(input.actor.id, 'timetable', input.query)
}

export function getStudentExams(input) {
  return view(input.actor.id, 'exams', input.query)
}

export function getStudentResults(input) {
  return view(input.actor.id, 'results', input.query)
}

export function getStudentTeachers(input) {
  return view(input.actor.id, 'teachers', input.query)
}

export function getStudentAssignments(input) {
  return view(input.actor.id, 'assignments', input.query)
}

export function getStudentProfile(input) {
  return view(input.actor.id, 'profile', input.query)
}

export function getStudentResources(input) {
  return view(input.actor.id, 'resources', input.query)
}
