import { createHash } from 'node:crypto'
import type { BrowserContext, Page, Route } from 'playwright-core'
import { origin } from './browser.js'
import { Issue, visit, expand } from './read.js'

export const isDraftPath = (path: string) =>
  /^\/(?:common|mycolleges\/\d{1,9})\/\d{1,9}\/\d{1,9}$/.test(path)

type Answer = string | string[]
type Edit = { path: string; field_id: string; expected: Answer; value: Answer; confirm: boolean }
type Field = {
  questionId: number
  question: string
  group: string
  kind: 'essay' | 'text' | 'radio' | 'checkbox' | 'dropdown' | 'select'
  value: Answer
  options?: string[]
  max_length?: number
}

// Runs in the page. Only support identifiable question controls in the active form.
function inspect(): Field[] {
  const main = document.querySelector('main')!
  const label = (el?: Element | null) =>
    (el as HTMLElement)?.innerText?.replace(/\s+/g, ' ').trim() || ''
  const enabled = (el: HTMLElement) =>
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden],[inert],[aria-disabled=true],[aria-hidden=true]') &&
    !el.matches(':disabled,[readonly],[aria-readonly=true]')
  if (
    Array.from(main.querySelectorAll('button,forge-button')).some((b) =>
      /^(Review Responses|Download PDF)$/i.test(label(b)),
    )
  )
    return []
  const rows: Field[] = []
  for (const w of main.querySelectorAll<HTMLElement>('ca-control-wrapper')) {
    if (w.querySelector('ca-control-wrapper') || !enabled(w)) continue
    const id = w.querySelector('[id^=title_ques_]')?.id.match(/^title_ques_(\d+)$/)
    const question = label(w.querySelector('ca-control-wrapper-label'))
    if (
      !id ||
      !question ||
      /\b(ferpa|signature|sign electronically|i (?:certify|affirm|agree|understand|acknowledge)|waive my right|early decision agreement|authorization to release)\b/i.test(
        question,
      )
    )
      continue
    const base = {
      questionId: Number(id[1]),
      question,
      group: label(w.closest('ca-add-another-sub-group')?.querySelector('h2,h3,h4,legend')),
    }
    const editor = w.querySelector<HTMLElement>('[contenteditable=true].ck-editor__editable')
    const text = w.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      'textarea,input[type=text]:not([role=combobox])',
    )
    const choices = Array.from(
      w.querySelectorAll<HTMLInputElement>('input[type=radio],input[type=checkbox]'),
    )
    const select = w.querySelector<HTMLSelectElement>('select:not([multiple])')
    const dropdown = w.querySelector<HTMLInputElement>(
      'ng-select:not(.ng-select-multiple,.ng-select-disabled) input[role=combobox]',
    )
    if (editor && enabled(editor) && 'ckeditorInstance' in editor) {
      const value = Array.from(editor.children)
        .map((p) => {
          const copy = p.cloneNode(true) as HTMLElement
          for (const br of copy.querySelectorAll('br'))
            br.replaceWith(br.hasAttribute('data-cke-filler') ? '' : '\n')
          return (copy.textContent || '').replace(/\u00a0/g, ' ').trimEnd()
        })
        .join('\n')
      rows.push({ ...base, kind: 'essay', value })
    } else if (choices.length && choices.every((c) => enabled(c) && c.type === choices[0].type)) {
      const options = choices.map(
        (c) => label(c.labels?.[0]) || c.getAttribute('aria-label')?.trim() || '',
      )
      if (options.some((o) => !o) || new Set(options).size !== options.length) continue
      const selected = options.filter((_, i) => choices[i].checked)
      if (choices[0].type === 'radio')
        rows.push({ ...base, kind: 'radio', value: selected[0] ?? '', options })
      else rows.push({ ...base, kind: 'checkbox', value: selected, options })
    } else if (dropdown && enabled(dropdown)) {
      rows.push({
        ...base,
        kind: 'dropdown',
        value:
          label(w.querySelector('.ng-value-label,.ng-value .ng-value-text')) ||
          dropdown.value.trim(),
      })
    } else if (select && enabled(select)) {
      const options = Array.from(select.options)
        .filter((o) => !o.matches(':disabled') && o.value)
        .map((o) => o.label)
      if (options.length && new Set(options).size === options.length)
        rows.push({
          ...base,
          kind: 'select',
          value: select.value ? select.selectedOptions[0].label : '',
          options,
        })
    } else if (
      text &&
      enabled(text) &&
      w.parentElement?.matches('ca-short-answer,ca-long-answer') &&
      !w.querySelector('ng-select')
    ) {
      rows.push({
        ...base,
        kind: 'text',
        value: text.value,
        max_length: text.maxLength < 0 ? undefined : text.maxLength,
      })
    }
  }
  return rows
}

async function fields(p: Page, path: string) {
  if (!isDraftPath(path) || p.url() !== origin + path)
    throw new Issue('Use the current full question page path.')
  const rows = await p.evaluate(inspect)
  return rows
    .filter((f) => rows.filter((x) => x.questionId === f.questionId).length === 1)
    .map((f) => {
      const field_id = createHash('sha256')
        .update(JSON.stringify([path, f.questionId, f.group, f.kind, f.question]))
        .digest('hex')
        .slice(0, 24)
      return { ...f, field_id }
    })
}
async function find(p: Page, path: string, id: string) {
  const field = (await fields(p, path)).find((f) => f.field_id === id)
  if (!field) throw new Issue('Field unavailable or changed. Refresh commonapp_draft_fields.')
  return field
}
function wrapper(p: Page, f: Field) {
  return p
    .locator('main [id="title_ques_' + f.questionId + '"]')
    .locator('xpath=ancestor::ca-control-wrapper[1]')
}
async function dropdownOptions(p: Page, f: Field) {
  const box = wrapper(p, f).locator('ng-select')
  await box.locator('.ng-select-container').click({ timeout: 3000 })
  const items = box.locator('.ng-option:not(.ng-option-disabled)')
  await items.first().waitFor({ timeout: 3000 })
  const options = (await items.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
  if (!options.length || options.includes('') || new Set(options).size !== options.length)
    throw new Issue('Dropdown options are ambiguous.')
  return { items, options }
}
async function openDraft(ctx: BrowserContext, path: string) {
  if (!isDraftPath(path)) throw new Issue('Use a full question page path.')
  const p = await ctx.newPage()
  try {
    await visit(p, path)
    await expand(p, path)
    return p
  } catch (e) {
    await p.close().catch(() => {})
    throw e
  }
}
export async function draftFields(ctx: BrowserContext, path: string, id?: string) {
  const p = await openDraft(ctx, path)
  try {
    const rows = id ? [await find(p, path, id)] : await fields(p, path)
    if (id && rows[0].kind === 'dropdown')
      rows[0].options = (await dropdownOptions(p, rows[0])).options
    return rows.map(({ questionId, ...field }) => field)
  } finally {
    await p.close().catch(() => {})
  }
}

function same(a: Answer, b: Answer) {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && new Set(b).size === b.length && a.every((s) => b.includes(s))
    : a === b
}

async function prepare(p: Page, f: Field, value: Answer) {
  const w = wrapper(p, f)
  if (f.kind === 'checkbox') {
    if (
      !Array.isArray(value) ||
      new Set(value).size !== value.length ||
      value.some((s) => !f.options!.includes(s))
    )
      throw new Issue('Use an array of unique checkbox labels from draft_fields.')
    return async () => {
      for (const [i, s] of f.options!.entries()) {
        const input = w.locator('input[type=checkbox]').nth(i)
        if ((await input.isChecked()) !== value.includes(s))
          await input.evaluate((el) => (el as HTMLInputElement).click())
      }
    }
  }
  if (typeof value !== 'string' || !value.trim()) throw new Issue('Provide a nonempty string.')
  if (f.max_length !== undefined && value.length > f.max_length)
    throw new Issue('Value exceeds the field limit.')
  const dropdown = f.kind === 'dropdown' ? await dropdownOptions(p, f) : undefined
  const options = dropdown?.options ?? f.options
  if (options && !options.includes(value))
    throw new Issue('Choose an exact option label from draft_fields.')
  return async () => {
    if (dropdown) await dropdown.items.nth(dropdown.options.indexOf(value)).click()
    else if (f.kind === 'radio')
      await w
        .locator('input[type=radio]')
        .nth(f.options!.indexOf(value))
        .evaluate((el) => (el as HTMLInputElement).click())
    else if (f.kind === 'select') await w.locator('select').selectOption({ label: value })
    else if (f.kind === 'essay') {
      const editor = w.locator('[contenteditable=true].ck-editor__editable')
      await editor.focus()
      await editor.evaluate((el, text) => {
        const html = text
          .split('\n')
          .map((s) => {
            const block = document.createElement('p')
            block.textContent = s || '\u00a0'
            return block.outerHTML
          })
          .join('')
        const ck = (el as HTMLElement & { ckeditorInstance: { setData: (html: string) => void } })
          .ckeditorInstance
        ck.setData(html)
      }, value)
      await editor.blur()
    } else {
      const input = w.locator('textarea,input[type=text]')
      await input.fill(value)
      await input.blur()
    }
  }
}

const answerUrl = /^https:\/\/api\d{2}\.commonapp\.org\/answer\/v2$/
export function matchesAnswer(url: string, body: unknown, id: number, multi = false) {
  if (!answerUrl.test(url) || !body || typeof body !== 'object' || Object.keys(body).length !== 1)
    return false
  const rows = (body as { Answers?: unknown }).Answers
  if (!Array.isArray(rows) || rows.length !== 1) return false
  const row = rows[0]
  return (
    row?.questionId === id &&
    (multi
      ? Array.isArray(row.response) && row.response.every((v: unknown) => typeof v === 'string')
      : typeof row.response === 'string') &&
    (row.memberQuestionTemplateId === null || Number.isInteger(row.memberQuestionTemplateId)) &&
    Object.keys(row).every((k) =>
      ['questionId', 'response', 'memberQuestionTemplateId'].includes(k),
    )
  )
}

async function forwardAnswer(route: Route) {
  const response = await route.fetch({ maxRedirects: 0, timeout: 12000 })
  try {
    if (!response.ok()) {
      await route.abort()
      return false
    }
    await route.fulfill({ response })
    return true
  } finally {
    await response.dispose()
  }
}

// The read-only context still handles every other request. Forward at most one matching save.
async function save(p: Page, path: string, f: Field, forward: typeof forwardAnswer) {
  let sent = false
  let finish!: (ok: boolean) => void
  const result = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  await p.route(answerUrl, async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.fallback()
    try {
      if (
        sent ||
        req.frame() !== p.mainFrame() ||
        !['fetch', 'xhr'].includes(req.resourceType()) ||
        !matchesAnswer(req.url(), req.postDataJSON(), f.questionId, f.kind === 'checkbox')
      ) {
        if (!sent) {
          sent = true
          finish(false)
        }
        return route.abort()
      }
      sent = true
      finish(await forward(route))
    } catch {
      await route.abort().catch(() => {})
      finish(false)
    }
  })
  const timer = setTimeout(() => finish(false), 18000)
  try {
    const button = p.locator('main button[id="sectionContinue' + path.split('/').at(-1) + '"]')
    if (
      p.url() !== origin + path ||
      !(await button.isVisible()) ||
      !(await button.isEnabled()) ||
      !/^Continue\b/i.test((await button.innerText()).trim())
    )
      return false
    await button.click({ timeout: 4000, noWaitAfter: true })
    return await result
  } finally {
    clearTimeout(timer)
  }
}

export async function writeDraft(
  ctx: BrowserContext,
  args: Edit,
  invalidate: () => void,
  forward = forwardAnswer,
) {
  const { path, field_id, expected, confirm } = args
  const value = typeof args.value === 'string' ? args.value.replace(/\r\n?/g, '\n') : args.value
  const p = await openDraft(ctx, path)
  let attempted = false
  try {
    const f = await find(p, path, field_id)
    const summary = {
      path,
      field_id,
      question: f.question,
      group: f.group,
      previous: f.value,
      value,
    }
    if (!same(f.value, expected))
      throw new Issue('The current answer differs from expected. Refresh commonapp_draft_fields.')
    if (same(f.value, value)) return { ...summary, status: 'unchanged' }
    const apply = await prepare(p, f, value)
    if (!confirm) return { ...summary, status: 'preview' }
    if (f.kind !== 'dropdown' && !same((await find(p, path, field_id)).value, expected))
      throw new Issue('Answer changed during editing. Refresh the field.')
    await apply()
    if (!same((await find(p, path, field_id)).value, value))
      throw new Issue('The editor did not accept this value. No answer was sent.')
    invalidate()
    attempted = true
    if (!(await save(p, path, f, forward))) throw new Issue('Save not acknowledged.')
    await p.close()
    const fresh = (await draftFields(ctx, path)).find((row) => row.field_id === field_id)
    if (!fresh) throw new Issue('Field missing.')
    if (!same(fresh.value, value)) throw new Issue('Saved answer differs.')
    return { ...summary, status: 'verified', value: fresh.value }
  } catch (e) {
    if (attempted)
      throw new Issue('Save unverified. Check commonapp_draft_fields before any further edit.')
    throw e
  } finally {
    await p.close().catch(() => {})
  }
}
