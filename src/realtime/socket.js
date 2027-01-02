import { clearTimeout, setTimeout } from 'node:timers'
import { Server } from 'socket.io'
import { identifyForRealtime } from '../services/auth.service.js'
import { requireConversationAccess } from '../services/chat.service.js'
import { realtimeCapacity, validOrigin } from '../config/env.js'
import { createSaturationReporter, exactPayload, realtimeEvents as events, realtimeId } from './events.js'
const subscriptionLimit = 8
const revalidateMs = 20_000
const userRoom = (id) => 'user:' + id
const conversationRoom = (id) => 'conversation:' + id
const unavailable = () => Object.assign(new Error('Realtime unavailable'), { data: { code: 'UNAVAILABLE' } })
const unauthorized = () => Object.assign(new Error('Realtime authorization failed'), { data: { code: 'UNAUTHORIZED' } })
const deny = (ack, code) => ack({ ok: false, code })

export function attachRealtime(server, {
  origin, config, identify = identifyForRealtime, reportFailure = () => console.warn('Realtime operation failed'),
}) {
  const capacity = realtimeCapacity(config)
  if (!validOrigin(origin)) throw new TypeError('Realtime requires an exact portal origin')
  const acceptsOrigin = (req) => req.headers.origin === origin
  const io = new Server(server, {
    path: '/socket.io',
    allowRequest: (req, done) => done(null, acceptsOrigin(req) &&
      io.engine.clientsCount < capacity.global + capacity.handshakes),
    cors: { origin },
    maxHttpBufferSize: 8192,
    connectTimeout: 8000,
  })
  // Engine.IO runs this on the handshake and the subsequent polling and upgrade requests.
  io.engine.use((req, _res, next) => next(acceptsOrigin(req) ? undefined : new Error('Origin denied')))
  const identities = new Map()
  const accounts = new Map()
  const sessions = new Map()
  let authentications = 0

  function increment(counts, key) {
    const total = (counts.get(key) ?? 0) + 1
    counts.set(key, total)
  }

  function decrement(counts, key) {
    const total = counts.get(key)
    if (total === 1) counts.delete(key)
    else counts.set(key, total - 1)
  }

  function reserve(socket, identity, bearer) {
    const { userId, sessionId } = identity
    if (identities.size >= capacity.global || (accounts.get(userId) ?? 0) >= capacity.account ||
      (sessions.get(sessionId) ?? 0) >= capacity.session) return false
    increment(accounts, userId)
    increment(sessions, sessionId)
    function release() {
      if (!identities.delete(socket.id)) return
      socket.conn.off('close', release)
      decrement(accounts, userId)
      decrement(sessions, sessionId)
    }
    identities.set(socket.id, { bearer, identity, subscriptions: new Set(), socket, release })
    socket.conn.once('close', release)
    return true
  }

  io.use(async (socket, next) => {
    if (identities.size >= capacity.global || authentications >= capacity.handshakes)
      return next(unavailable())
    const auth = socket.handshake.auth
    if (!exactPayload(auth, ['accessToken']) || typeof auth.accessToken !== 'string' ||
      auth.accessToken.length < 1 || auth.accessToken.length > 4096) return next(unauthorized())

    authentications++
    const bearer = auth.accessToken
    delete auth.accessToken
    let settled = false
    function closeHandshake() {
      if (settled) return false
      settled = true
      clearTimeout(deadline)
      socket.conn.off('close', closeHandshake)
      return true
    }
    const deadline = setTimeout(() => {
      if (closeHandshake()) next(unavailable())
    }, capacity.timeoutMs)
    deadline.unref()
    socket.conn.once('close', closeHandshake)
    try {
      const identity = await identify(bearer)
      if (!closeHandshake() || socket.conn.readyState !== 'open') return
      if (+identity.expiresAt <= Date.now()) return next(unauthorized())
      if (!reserve(socket, identity, bearer)) return next(unavailable())
      next()
    } catch (error) {
      if (!closeHandshake()) return
      if (error.http !== 401) reportFailure()
      next(error.http === 401 ? unauthorized() : unavailable())
    } finally {
      // A timed-out read may still be running. Retain its work permit until it settles.
      authentications--
    }
  })

  function invalidate(state, code) {
    if (code) state.socket.emit(events.invalidated, { code })
    state.socket.disconnect(true)
  }

  function currentIdentity(state) {
    if (!state.socket.connected) return Promise.resolve(false)
    if (+state.identity.expiresAt <= Date.now()) {
      state.denial = 'SESSION_EXPIRED'
      invalidate(state, 'SESSION_EXPIRED')
      return Promise.resolve(false)
    }
    if (state.identityCheck) return state.identityCheck
    const previous = state.identity
    const result = identify(state.bearer).then((current) => {
      if (!state.socket.connected) return false
      if (current.userId !== previous.userId || current.sessionId !== previous.sessionId || current.role !== previous.role) {
        invalidate(state)
        return false
      }
      if (current.rotation !== previous.rotation) {
        invalidate(state, 'SESSION_ROTATED')
        return false
      }
      if (+current.expiresAt <= Date.now()) {
        invalidate(state, 'SESSION_EXPIRED')
        return false
      }
      state.identity = current
      if (+current.expiresAt !== +previous.expiresAt) state.scheduleExpiry?.()
      return true
    }).catch((error) => {
      // The S1 helper deliberately reports rotation, revocation and account denial as the same 401.
      if (error.http !== 401) reportFailure()
      const expired = +previous.expiresAt <= Date.now()
      state.denial = expired ? 'SESSION_EXPIRED' : error.http === 401 ? 'FORBIDDEN' : 'UNAVAILABLE'
      invalidate(state, expired ? 'SESSION_EXPIRED' : undefined)
      return false
    }).finally(() => { state.identityCheck = undefined })
    state.identityCheck = result
    return result
  }

  async function stillAuthorized(state, conversationId) {
    const { userId: id, role } = state.identity
    try {
      await requireConversationAccess({ id, role }, conversationId)
      return state.socket.connected
    } catch (error) {
      if (![403, 404].includes(error.http)) {
        reportFailure()
        invalidate(state)
        return false
      }
      return false
    }
  }

  function leave(state, conversationId, revoked = false) {
    const previouslyJoined = state.subscriptions.delete(conversationId)
    void state.socket.leave(conversationRoom(conversationId))
    if (previouslyJoined && revoked) state.socket.emit(events.revoked, { conversationId })
  }

  io.on('connection', (socket) => {
    const state = identities.get(socket.id)
    if (!state) return socket.disconnect(true)
    void socket.join(userRoom(state.identity.userId))
    let expires
    let sweep
    let eventsInWindow = 0
    let windowStart = Date.now()
    let pendingConversation
    let closed = false

    function limit(args) {
      const now = Date.now()
      if (now - windowStart >= 10_000) {
        windowStart = now
        eventsInWindow = 0
      }
      if (++eventsInWindow > 30) {
        socket.disconnect(true)
        return null
      }
      const [payload, ack] = args
      if (typeof ack !== 'function' || args.length !== 2) return null
      if (!exactPayload(payload, ['conversationId']) || !realtimeId(payload.conversationId)) {
        deny(ack, 'INVALID')
        return null
      }
      return { conversationId: payload.conversationId, ack }
    }

    socket.on(events.subscribe, async (...args) => {
      const request = limit(args)
      if (!request) return
      const { conversationId, ack } = request
      if (pendingConversation || (state.subscriptions.size >= subscriptionLimit && !state.subscriptions.has(conversationId)))
        return deny(ack, 'UNAVAILABLE')
      const pending = { conversationId, cancelled: false }
      pendingConversation = pending
      try {
        if (!await currentIdentity(state)) return deny(ack, state.denial ?? 'UNAVAILABLE')
        if (!await stillAuthorized(state, conversationId)) {
          leave(state, conversationId, true)
          return deny(ack, socket.connected ? 'FORBIDDEN' : 'UNAVAILABLE')
        }
        if (pending.cancelled || !socket.connected) return deny(ack, 'UNAVAILABLE')
        await socket.join(conversationRoom(conversationId))
        if (pending.cancelled || !socket.connected) {
          leave(state, conversationId)
          return deny(ack, 'UNAVAILABLE')
        }
        state.subscriptions.add(conversationId)
        ack({ ok: true })
      } finally {
        pendingConversation = undefined
      }
    })

    socket.on(events.unsubscribe, (...args) => {
      const request = limit(args)
      if (!request) return
      const { conversationId, ack } = request
      if (pendingConversation?.conversationId === conversationId) pendingConversation.cancelled = true
      leave(state, conversationId)
      ack({ ok: true })
    })

    async function revalidate() {
      if (!await currentIdentity(state)) return
      for (const conversationId of state.subscriptions) {
        if (!await stillAuthorized(state, conversationId)) leave(state, conversationId, true)
        if (!socket.connected) return
      }
    }
    function scheduleSweep(delay = revalidateMs) {
      sweep = setTimeout(() => {
        const start = Date.now()
        const watchdog = setTimeout(() => invalidate(state), 10_000)
        watchdog.unref()
        void revalidate().catch(() => {
          reportFailure()
          invalidate(state)
        }).finally(() => {
          clearTimeout(watchdog)
          if (!closed) scheduleSweep(Math.max(0, revalidateMs - (Date.now() - start)))
        })
      }, delay)
      sweep.unref()
    }

    function scheduleExpiry() {
      clearTimeout(expires)
      const remaining = +state.identity.expiresAt - Date.now()
      if (remaining <= 0) return invalidate(state, 'SESSION_EXPIRED')
      expires = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647))
      expires.unref()
    }

    socket.on('disconnect', () => {
      closed = true
      clearTimeout(expires)
      clearTimeout(sweep)
      state.release()
    })
    state.scheduleExpiry = scheduleExpiry
    scheduleExpiry()
    scheduleSweep()
  })

  let deliveries = 0
  const reportDeliverySaturation = createSaturationReporter('socket-delivery')
  async function publish(name, payload, recipient) {
    const isMessage = name === events.message
    const fields = isMessage ? ['conversationId', 'messageId'] : ['notificationId']
    if ((!isMessage && name !== events.notification) || !exactPayload(payload, fields) ||
      !fields.every((field) => realtimeId(payload[field])) || (!isMessage && !realtimeId(recipient))) return
    if (deliveries >= 8) return reportDeliverySaturation()
    deliveries++
    try {
      const room = isMessage ? conversationRoom(payload.conversationId) : userRoom(recipient)
      const members = [...(io.sockets.adapter.rooms.get(room) ?? [])]
      for (const id of members) {
        const state = identities.get(id)
        if (!state || !await currentIdentity(state)) continue
        if (isMessage) {
          if (!state.subscriptions.has(payload.conversationId)) continue
          if (!await stillAuthorized(state, payload.conversationId)) {
            leave(state, payload.conversationId, true)
            continue
          }
          if (!state.subscriptions.has(payload.conversationId)) continue
        }
        state.socket.volatile.emit(name, payload)
      }
    } finally {
      deliveries--
    }
  }

  return { io, publish }
}
