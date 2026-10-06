import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureInteractionOwner, notifyInteractionOwner } from '../src/interaction-wake.js'

test('a saved receipt only notifies its original Happy session and forwards no answers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mp-receipt-owner-'))
  const binding = { kind: 'happy-codex', threadId: 'thread-one', sessionId: 'session-one', pid: process.pid, pipe: 'test-pipe', token: 'test-token' }
  mkdirSync(join(root, 'happy-wake'))
  writeFileSync(join(root, 'happy-wake/thread-one.json'), JSON.stringify(binding))
  try {
    const owner = captureInteractionOwner({ CODEX_THREAD_ID: 'thread-one' }, root)
    assert.deepEqual(owner, { kind: 'happy-codex', threadId: 'thread-one', sessionId: 'session-one' })
    assert.equal(captureInteractionOwner({ CODEX_THREAD_ID: '../thread-one' }, root), null)
    const record = { id: 'i-a12345', stage: 'submitted', owner, response: { revision: 1, receiptId: 'receipt-one', answers: { value: 'not forwarded' } } }
    const sent = []
    const call = async (pipe, request) => { sent.push({ pipe, request }); return { status: 'accepted' } }
    await notifyInteractionOwner(record, { stateRoot: root, call })
    assert.equal(sent.length, 1)
    assert.ok(!JSON.stringify(sent).includes('not forwarded'))
    assert.equal(sent[0].request.receiptId, 'receipt-one')
    assert.equal((await notifyInteractionOwner({ ...record, owner: { ...owner, sessionId: 'other-session' } }, { stateRoot: root, call })).status, 'unavailable')
    for (const change of [{ deliveredAt: Date.now() }, { wakeAcceptedAt: Date.now() }, { stage: 'collecting' }]) {
      assert.equal((await notifyInteractionOwner({ ...record, ...change }, { stateRoot: root, call })).status, 'unneeded')
    }
    assert.equal(sent.length, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
