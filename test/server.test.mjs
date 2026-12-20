import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { extract, validPath } from '../dist/extract.js'
import { Scan } from '../dist/scan.js'
import { pdfText } from '../dist/read.js'

test('only approved applicant paths', () => {
  for (const path of [
    'https://example.org',
    '//other.com',
    '/login',
    '/common/2?x=o',
    '/mycolleges/3/delete',
    '/common/../logout',
    '/common/7%2f1',
    '/common/7#t',
    '/mycolleges/99/submit',
  ])
    assert.ok(!validPath(path), path)
  for (const path of [
    '/common/7/9001',
    '/mycolleges/900001/about',
    '/mycolleges/900001/800001/800002',
    '/mycolleges/900001/recassign',
    '/mycolleges/900001/submitws',
  ])
    assert.ok(validPath(path))
})
test('discovery respects college, documents and common scopes', () => {
  const doc = (path, ...links) => ({ path, links: links.map((path) => ({ path })) })
  const home = doc(
    '/dashboard',
    '/common/7',
    '/mycolleges/20/about',
    '/mycolleges/25/about',
    '/mycolleges/25/444',
    '/search',
  )
  const college = doc(
    '/mycolleges/25/about',
    '/mycolleges/25/submitws',
    '/mycolleges/25/123/456',
    '/mycolleges/25/recassign',
    '/common/6/33',
  )
  const a = new Scan('documents', 25)
  a.discover(home)
  a.discover(college)
  assert.deepEqual([...a.pending], ['/mycolleges/25/about', '/mycolleges/25/submitws'])
  const b = new Scan('common')
  b.discover(home)
  b.discover(doc('/common/7/9001', '/common/7/9002'))
  assert.deepEqual([...b.pending], ['/common/7', '/common/7/9002'])
  const c = new Scan('all')
  c.discover(home)
  c.discover(college)
  assert.equal(c.pending.size, 7)
})
test('extract repeated records, selected answers and essay text, ignore hidden controls', async () => {
  const b = await chromium.launch({ channel: 'chrome' })
  try {
    const p = await b.newPage()
    await p.setContent(`<main><h1>Activities</h1><ca-add-another-sub-group><h2>Activity 1</h2>
      <ca-control-wrapper><ca-control-wrapper-label>Role</ca-control-wrapper-label><textarea>Designer</textarea></ca-control-wrapper>
      <ca-control-wrapper><ca-control-wrapper-label>Grades</ca-control-wrapper-label><label><input type=checkbox>10</label><label><input type=checkbox checked>11</label></ca-control-wrapper>
      <ca-control-wrapper><ca-control-wrapper-label>Timing</ca-control-wrapper-label><label><input type=radio checked>Summer</label><label><input type=radio>Term</label></ca-control-wrapper>
      <ca-control-wrapper><select><option>Art</option><option selected>Robotics</option></select></ca-control-wrapper>
      <ca-control-wrapper><div contenteditable=true><p>One</p><p>Two</p></div></ca-control-wrapper></ca-add-another-sub-group>
      <input type=password value="secret"><input type=hidden value="private"><div hidden><input value="invisible"></div></main>`)
    const d = await p.evaluate(extract)
    assert.equal(d.fields.length, 5)
    assert.equal(d.fields[0].group, 'Activity 1')
    assert.deepEqual(
      d.fields.slice(0, 4).flatMap((f) => f.answer),
      ['Designer', '11', 'Summer', 'Robotics'],
    )
    assert.match(d.fields[4].answer[0], /One\s+Two/)
    assert.doesNotMatch(JSON.stringify(d), /secret|private|invisible/)
    const data = await pdfText(await p.pdf())
    assert.match(data[0], /Activities/)
  } finally {
    await b.close()
  }
})
test('stdio handshake, safe invalid input and cache lifecycle', async () => {
  const client = new Client({ name: 'commonapp-test', version: '1' })
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['dist/index.js'] }),
  )
  try {
    const { tools } = await client.listTools()
    assert.equal(
      tools.find((t) => t.name === 'commonapp_draft_fields').annotations.readOnlyHint,
      true,
    )
    const writer = tools.find((t) => t.name === 'commonapp_write_draft')
    assert.equal(writer.annotations.readOnlyHint, false)
    assert.equal(writer.annotations.destructiveHint, true)
    assert.equal(writer.inputSchema.properties.confirm.default, false)
    const call = (name, args = {}) =>
      client.callTool({ name: 'commonapp_' + name, arguments: args })
    assert.equal((await call('status')).structuredContent.cached, 0)
    assert.equal(
      (
        await call('write_draft', {
          path: '/mycolleges/99/submitapp',
          field_id: '0'.repeat(24),
          value: 'a',
          expected: '',
          confirm: true,
        })
      ).isError,
      true,
    )
    assert.equal((await call('fetch', { path: '/logout' })).isError, true)
    assert.equal((await call('fetch', { path: 'https://apply.commonapp.org/' })).isError, true)
    assert.equal((await call('search', { query: 'abc' })).structuredContent.total, 0)
    assert.equal((await call('stop', { clear: true })).structuredContent.cached, 0)
  } finally {
    await client.close()
  }
})
