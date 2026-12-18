// Explicit opt-in integration test. Only prints counts, never applicant answers.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const client = new Client({ name: 'commonapp-live', version: '1' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/index.js'] }))
async function call(name, args = {}) {
  const r = await client.callTool({ name: 'commonapp_' + name, arguments: args })
  if (r.isError) throw new Error(r.content[0].text.slice(0, 200))
  return r.structuredContent
}
try {
  console.log('tools', (await client.listTools()).tools.length)
  const home = await call('dashboard')
  assert.ok(home.sections.length)
  console.log('sections', home.sections.length, 'colleges', home.colleges.length)
  const path = home.sections.find((l) => /activities/i.test(l.title))?.path
  if (path) {
    let n = 0,
      k = 0,
      first
    do {
      const result = await call('fetch', { path, view: 'fields', offset: k })
      n += result.items.length
      k = result.next_offset
      first ??= result.items[0]?.question
      if (k === null) assert.equal(n, result.fields)
    } while (k !== null)
    console.log('activity fields', n)
    if (first) assert.ok((await call('search', { query: first.slice(0, 15), source: 'fields' })).total)
    let raw = '',
      offset = 0
    do {
      const part = await call('read_all', { prefix: path, offset })
      raw += part.fragment
      offset = part.next_offset
    } while (offset !== null)
    assert.equal(JSON.parse(raw)[0].fields.length, n)
  }
  if (home.colleges.length) {
    const college_id = Number(process.argv[2] ?? home.colleges[0].college_id)
    await call('fetch_all', { scope: 'documents', college_id })
    let result
    do {
      await wait(2500)
      result = await call('status')
    } while (result.scan.state === 'running')
    console.log('document scan', result.scan.state, result.scan.fetched, 'PDFs', result.scan.pdfs)
    assert.equal(result.scan.state, 'done')
    const list = await call('list', { prefix: '/mycolleges/' + college_id + '/' })
    assert.ok(list.total)
    for (const d of list.items.filter((d) => d.pdfPages)) {
      const r = await call('pdf', {
        college_id,
        kind: d.path.endsWith('ws') ? 'writing' : 'application',
      })
      assert.equal(r.total, d.pdfPages)
      assert.ok(r.data?.length || r.fragment?.length)
      console.log('PDF pages', r.total)
    }
  }
  assert.equal((await call('stop', { clear: true })).cached, 0)
} finally {
  await client.close()
}
