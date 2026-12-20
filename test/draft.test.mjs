import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { draftFields, writeDraft, isDraftPath, matchesAnswer } from '../dist/draft.js'
import { origin } from '../dist/browser.js'

const path = '/common/7/9001'
const url = 'https://api99.commonapp.org/answer/v2'
const row = { questionId: 42, response: 'example', memberQuestionTemplateId: null }
test('draft access is limited to numeric question pages and single-answer requests', () => {
  for (const s of [path, '/mycolleges/900001/800001/800002']) assert.ok(isDraftPath(s))
  for (const s of [
    '/dashboard',
    '/common/7',
    '/mycolleges/900001/submitapp',
    '/mycolleges/900001/recassign',
    path + '?test',
    origin + path,
  ])
    assert.equal(isDraftPath(s), false)
  assert.ok(matchesAnswer(url, { Answers: [row] }, 42))
  for (const body of [
    null,
    { Answers: [] },
    { Answers: [row, row] },
    { Answers: [{ ...row, questionId: 43 }] },
    { Answers: [row], submit: true },
    { Answers: [{ ...row, submit: true }] },
  ])
    assert.equal(matchesAnswer(url, body, 42), false)
  for (const target of [
    url + '?x',
    url + '/submit',
    url.replace('api99', 'other'),
    url.replace('https', 'http'),
  ])
    assert.equal(matchesAnswer(target, { Answers: [row] }, 42), false)
})

function form(saved) {
  const field = (id, kind, html, title = kind) =>
    '<ca-' +
    kind +
    '><ca-control-wrapper><ca-control-wrapper-label id="title_ques_' +
    id +
    '">' +
    title +
    '</ca-control-wrapper-label>' +
    html +
    '</ca-control-wrapper></ca-' +
    kind +
    '>'
  return (
    '<nav><a href="/common/7">Activities</a></nav><main><ca-section><h1>Example questions</h1>' +
    field(
      42,
      'long-answer',
      '<div class="ck-editor__editable" contenteditable="true"><p>Old</p></div>',
    ) +
    field(
      43,
      'single-select-radio',
      '<label><input type="radio" name="a" checked>Yes</label><label><input type="radio" name="a">No</label>',
    ) +
    field(
      44,
      'multi-select-checkbox',
      '<label><input type="checkbox" checked>Arts</label><label><input type="checkbox">Music</label>',
    ) +
    field(
      45,
      'single-select-dropdown',
      '<ng-select><div class="ng-select-container"><input role="combobox" type="text" value="One"></div><div class="ng-option">One</div><div class="ng-option">Two</div></ng-select>',
    ) +
    field(46, 'short-answer', '<textarea maxlength=10>Old</textarea>') +
    field(47, 'short-answer', '<textarea readonly>Locked</textarea>') +
    field(48, 'short-answer', '<textarea></textarea>', 'Signature') +
    '<button id="sectionContinue9001">Continue</button></ca-section></main><script>' +
    'const saved=' +
    JSON.stringify(saved).replaceAll('<', '\\u003c') +
    ';const url=' +
    JSON.stringify(url) +
    ';' +
    '(' +
    function setup() {
      const editor = document.querySelector('[contenteditable]')
      const radio = document.querySelectorAll('[type=radio]')
      const boxes = document.querySelectorAll('[type=checkbox]')
      const dropdown = document.querySelector('[role=combobox]')
      const text = document.querySelector('textarea')
      let change
      const record = (questionId, response) => {
        change = { questionId, response, memberQuestionTemplateId: null }
      }
      editor.ckeditorInstance = {
        setData(html) {
          editor.innerHTML = html
          record(42, html)
        },
      }
      if (saved[42]) editor.innerHTML = saved[42]
      radio.forEach((input, i) => {
        if (saved[43]) input.checked = i === 1
        input.onchange = () => record(43, String(i))
      })
      boxes.forEach((input) => {
        if (saved[44]) input.checked = saved[44].includes(input.parentNode.innerText)
        input.onchange = () =>
          record(
            44,
            [...boxes].filter((b) => b.checked).map((b) => b.parentNode.innerText),
          )
      })
      if (saved[45]) dropdown.value = saved[45]
      document.querySelectorAll('.ng-option').forEach(
        (el) =>
          (el.onclick = () => {
            dropdown.value = el.innerText
            record(45, el.innerText)
          }),
      )
      if (saved[46]) text.value = saved[46]
      text.oninput = () => record(46, text.value)
      document.querySelector('button').onclick = () =>
        fetch(url, { method: 'POST', body: JSON.stringify({ Answers: [change] }) })
    }.toString() +
    ')()</script>'
  )
}

test('offline previews, stale answers, exact labels, saved values and failed verification', async (t) => {
  const b = await chromium.launch({ channel: 'chrome' })
  t.after(() => b.close())
  const ctx = await b.newContext({ offline: true, serviceWorkers: 'block' })
  const saved = {}
  let writes = 0,
    invalidated = 0
  await ctx.route('**/*', (route) =>
    route.request().url() === origin + path && route.request().method() === 'GET'
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: form(saved) })
      : route.abort(),
  )
  const fields = await draftFields(ctx, path)
  assert.deepEqual(
    fields.map((f) => f.kind),
    ['essay', 'radio', 'checkbox', 'dropdown', 'text'],
  )
  assert.deepEqual((await draftFields(ctx, path, fields[3].field_id))[0].options, ['One', 'Two'])
  const edit = (index, value, extra = {}, persist = true) => {
    const f = fields[index]
    return writeDraft(
      ctx,
      { path, field_id: f.field_id, expected: f.value, value, confirm: true, ...extra },
      () => invalidated++,
      async (route) => {
        writes++
        const [row] = route.request().postDataJSON().Answers
        if (persist) saved[row.questionId] = row.response
        await route.fulfill({
          status: 200,
          json: {},
          headers: { 'access-control-allow-origin': origin },
        })
        return true
      },
    )
  }
  assert.equal((await edit(0, 'New', { confirm: false })).status, 'preview')
  assert.equal((await edit(0, 'Old')).status, 'unchanged')
  await assert.rejects(edit(0, 'New', { expected: 'Different' }), /differs/)
  await assert.rejects(edit(1, 'N'), /exact option/)
  await assert.rejects(edit(2, ['Arts', 'Arts']), /unique checkbox/)
  await assert.rejects(edit(4, 'x'.repeat(11)), /field limit/)
  assert.equal(writes, 0)
  assert.equal(invalidated, 0)
  const values = ['First & <em>text</em>\n\n中文', 'No', ['Music'], 'Two', 'New']
  for (const [i, value] of values.entries()) {
    const result = await edit(i, value)
    assert.equal(result.status, 'verified')
    assert.deepEqual(result.value, value)
  }
  assert.match(saved[42], /&lt;em&gt;/)
  assert.equal(writes, 5)
  assert.equal(invalidated, 5)
  await assert.rejects(edit(4, 'Changed', { expected: 'New' }, false), /unverified/)
  assert.equal(writes, 6)
  assert.equal(invalidated, 6)
})
