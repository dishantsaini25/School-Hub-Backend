export function check(ok, status = 400, message = 'Invalid request') {
  if (!ok) throw Object.assign(new Error(message), { http: status })
  return ok
}
