export function addCommunityFixtures(add, { accounts, guardians, onDate, scopes }) {
  for (const { roster, teacher } of scopes) {
    const student = roster[0]
    const parent = guardians.get(student._id)
    for (const participant of [student, parent]) {
      const conversation = add('Conversation', { studentId: student._id, teacherId: teacher._id, otherId: participant._id }, onDate(-3))
      const messages = [
        { from: teacher, to: participant, text: 'The lesson notes are ready.', read: true },
        { from: participant, to: teacher, text: 'Thank you for the update.', read: true },
        { from: teacher, to: participant, text: 'Please review the example before the next class.', read: false },
      ]
      messages.forEach(({ from, to, text, read }, index) => {
        const sent = onDate(-3 + index)
        add('Message', { conversationId: conversation._id, senderId: from._id,
          clientMsgId: `example-message-${index + 1}`, text, read }, sent)
        add('Notification', { userId: to._id, text: 'New chat message', read }, sent)
      })
    }
  }
  for (const role of Object.values(accounts)) {
    add('Notification', { userId: role[0]._id, text: 'The example school calendar is ready.', read: false })
  }
}
