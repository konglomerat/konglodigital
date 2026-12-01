import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import { requestWaitlistCheck } from '../src/hooks/requestWaitlistCheck.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const run = async (doc, fetchMock) => {
  const calls = []
  const warnings = []
  globalThis.fetch = async (...args) => { calls.push(args); return fetchMock() }
  const result = await requestWaitlistCheck({ doc, req: { payload: { logger: { warn: (m) => warnings.push(m) } } } })
  assert.equal(result, doc)
  return { calls, warnings }
}
const accepted = () => new Response(null, { status: 202 })

test('visible, available products notify the website without sending data', async () => {
  const { calls, warnings } = await run({ published: true, status: 'available' }, accepted)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'https://digital.konglomerat.org/api/shop/waitlist/check')
  assert.equal(calls[0][1].method, 'POST')
  assert.equal(calls[0][1].body, undefined)
  assert.equal(warnings.length, 0)
})

test('hidden or unavailable products do not notify the website', async () => {
  for (const doc of [{ published: false, status: 'available' }, { published: true, status: 'soon' }, { published: true, status: 'soldout' }]) {
    assert.equal((await run(doc, accepted)).calls.length, 0)
  }
})

test('saving still works when the website is unreachable or fails', async () => {
  assert.equal((await run({ published: true, status: 'available' }, () => { throw new Error('offline') })).warnings.length, 1)
  assert.equal((await run({ published: true, status: 'available' }, () => new Response(null, { status: 500 }))).warnings.length, 1)
})
