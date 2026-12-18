const istOffsetMs = 330 * 60 * 1000
export const today = () =>
  new Date(Date.now() + istOffsetMs).toISOString().slice(0, 10)
