import { digest, secret } from '../utils/crypto.util.js'

function addBilling(add, { current, classes, scopes, onDate }) {
  const fees = classes.map(({ _id: classId }, index) => {
    const fields = { sessionId: current._id, classId }
    const admission = add('FeeStructure', { ...fields, head: 'Admission', amountPaise: 125000 + index * 5000 })
    const tuition = add('FeeStructure', { ...fields, head: 'Tuition', amountPaise: 350000 + index * 10000 })
    return { admission, tuition }
  })

  scopes.forEach(({ roster }, index) => {
    const fee = fees[Math.floor(index / 2)].tuition
    for (const student of roster.slice(0, 2)) {
      add('Invoice', { studentId: student._id, head: fee.head, amountPaise: fee.amountPaise, dueDate: onDate(20), paid: false })
    }
  })

  for (let index = 0; index < 9; index += 1) {
    const grade = index % classes.length
    const status = ['submitted', 'approved', 'rejected'][index % 3]
    const application = add('Application', {
      sessionId: current._id, classId: classes[grade]._id,
      studentName: `Example applicant ${index + 1}`, guardianName: `Example applicant guardian ${index + 1}`,
      email: `applicant${index + 1}@school.test`, tokenHash: digest(secret()), status,
      ...(status === 'rejected' ? { note: 'No places in this example intake.' } : {}),
    }, onDate(-6))
    if (status === 'approved') {
      const fee = fees[grade].admission
      add('Invoice', {
        applicationId: application._id, head: fee.head, amountPaise: fee.amountPaise, dueDate: onDate(-2), paid: false,
      }, onDate(-2))
    }
  }
}

const notices = [
  'Library hours', 'Science exhibition sign-up', 'Uniform reminder', 'Reading week', 'Sports practice',
  'Term calendar', 'Classroom materials', 'School office hours', 'Club registration', 'Family meeting',
]
const events = ['Art display', 'Reading circle', 'Science exhibition', 'Culture day', 'Family meeting', 'Sports afternoon']
const questions = [
  'Where is the school office?', 'When is the library open?', 'How can families update their details?',
  'Where are term dates published?', 'How do families report a planned absence?', 'When do clubs meet?',
  'How can students borrow books?', 'Where are published notices listed?', 'How are new places announced?',
  'What should a new student bring?', 'Where are events listed?', 'How do families send an enquiry?',
]
const answers = [
  'Visit reception by the main entrance.', 'The library opens during the school day.',
  'Contact the school office.', 'The school publishes dates in its term calendar.',
  'Use the parent portal to submit a leave request.', 'Club schedules appear in published notices.',
  'Ask the library desk about borrowing.', 'Open the notices page.',
  'Check the admissions page for the current intake.', 'Follow the welcome note from the school office.',
  'Open the school events page.', 'Use the public enquiry form.',
]

function addContent(add, onDate) {
  add('CMS_pages', { slug: 'example-welcome', title: 'Welcome', body: 'Welcome to the example school.', status: 'published' })
  add('CMS_pages', { slug: 'example-handbook', title: 'Draft handbook', body: 'The next edition is being reviewed.', status: 'draft' })
  add('CMS_settings', { title: 'School office', body: 'Office hours are Monday to Saturday.', status: 'published' })

  notices.forEach((title, index) => add('CMS_notices', {
    title, body: `${title} details are available from the school office.`, status: index < 8 ? 'published' : 'draft',
  }, onDate(-index)))
  events.forEach((title, index) => add('CMS_events', {
    title, body: `Families can ask the office about ${title.toLowerCase()}.`,
    date: onDate(index * 5 - 5), status: index < 5 ? 'published' : 'draft',
  }))
  questions.forEach((title, index) => add('CMS_faqs', {
    title, body: answers[index], status: index < 10 ? 'published' : 'draft',
  }))

  for (let index = 1; index <= 15; index += 1) {
    add('Enquiry', { name: `Example visitor ${index}`, email: `visitor${index}@school.test`,
      message: `Could you share more information about ${events[index % events.length].toLowerCase()}?` }, onDate(-index))
  }
}

export function addOfficeFixtures(add, { accounts, onDate, current, classes, scopes }) {
  addBilling(add, { current, classes, scopes, onDate })
  addContent(add, onDate)
  add('Audit', {
    actorId: accounts.admin[0]._id, action: 'Synthetic dataset prepared', target: 'schoolhub-synthetic-v1',
  })
}
