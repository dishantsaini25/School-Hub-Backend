import { Knowledge } from '../models/knowledge.model.js'
import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { audit } from './audit.service.js'
import { embed, policy } from './policyQuery.service.js'
import { runWrite } from './write.service.js'

const chunkSize = 800
const overlap = 100
const dimensions = 512

function splitPolicyText(text) {
  const characters = Array.from(text)
  const chunks = []
  for (let start = 0; start < characters.length; start += chunkSize - overlap) {
    const end = start + chunkSize
    chunks.push(characters.slice(start, end).join(''))
    if (end >= characters.length) break
  }
  return chunks
}

export async function ingestKnowledge(input) {
  const { actor, body: { title, category, audience, text } } = input
  const normalized = text.replace(/\s+/gu, ' ').trim()
  policy(title)
  policy(normalized)
  const chunks = Object.freeze(splitPolicyText(normalized))
  const embeddings = await embed(chunks)
  check(Array.isArray(embeddings) && embeddings.length === chunks.length, 500, 'Embedding unavailable')
  const vectors = Object.freeze(Array.from(embeddings, (vector) => {
    check(Array.isArray(vector) && vector.length === dimensions, 500, 'Embedding unavailable')
    const copy = Array.from(vector)
    check(copy.every(Number.isFinite), 500, 'Embedding unavailable')
    return Object.freeze(copy)
  }))
  const prepared = Object.freeze({ title, category, audience, chunks, vectors, uploadedBy: actor.id })

  const action = 'POST /admin/knowledge'
  return runWrite(input, { action, auditMode: 'custom' }, async () => {
    const record = await Knowledge.create({
      ...prepared,
      chunks: [...prepared.chunks],
      vectors: prepared.vectors.map((vector) => [...vector]),
    })
    await audit(actor, action, record.id)
    return { docId: record.id, chunkCount: prepared.chunks.length }
  })
}

export function listKnowledge() {
  return Knowledge.find(active).select('-chunks -vectors').sort({ createdAt: -1, _id: -1 })
}

export function archiveKnowledge(input) {
  return runWrite(input, { action: 'DELETE /admin/knowledge/:id' }, async ({ key, body }) => {
    const record = await get(Knowledge, key)
    record.set({ archived: true, archiveReason: body.reason, vectors: [] })
    await record.save()
    const metadata = record.toJSON()
    delete metadata.chunks
    return metadata
  })
}
