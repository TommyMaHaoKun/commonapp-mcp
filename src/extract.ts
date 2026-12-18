// Runs in the page. Read visible question controls and the surrounding text separately.
export function extract() {
  const root = document.querySelector<HTMLElement>('main')!
  const clean = (s?: string | null) =>
    (s ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .trim()
  const text = (el?: Element | null) => clean((el as HTMLElement)?.innerText ?? el?.textContent)
  const all = (el: Element, sel: string) => Array.from(el.querySelectorAll<HTMLElement>(sel))
  const visible = (el: HTMLElement) =>
    !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const links = Array.from(document.links)
    .filter((x) => x.origin === location.origin && x.pathname !== '/')
    .map((x) => ({ path: x.pathname, title: text(x) }))
  const groups = all(root, 'ca-add-another-sub-group')
  const fields: {
    group?: string
    question: string
    answer: string[]
    options?: string[]
    kind: string
    required: boolean
  }[] = []
  const controls =
    'input:not([type=hidden],[type=password],[type=file],[type=submit],[type=button],[type=search]),textarea,select,[contenteditable=true],.ql-editor,iframe'
  const wrappers = all(root, 'ca-control-wrapper').filter(
    (el) => !el.querySelector('ca-control-wrapper'),
  )
  const loose = all(root, controls).filter((el) => !el.closest('ca-control-wrapper'))
  for (const el of [...wrappers, ...loose]) {
    const list = el.matches(controls) ? [el] : all(el, controls)
    if (!visible(el) && !list.some(visible) && !all(el, 'ca-control-wrapper-label').some(visible))
      continue
    const group = el.closest('ca-add-another-sub-group') as HTMLElement | null
    const label =
      text(el.querySelector('ca-control-wrapper-label,legend')) ||
      text((list[0] as HTMLInputElement)?.labels?.[0]) ||
      list[0]?.getAttribute('aria-label') ||
      ''
    const answer: string[] = [],
      options: string[] = []
    const selected = all(
      el,
      '.ng-value-label,.ng-value .ng-value-text,mat-select .mat-mdc-select-value-text',
    )
      .map(text)
      .filter(Boolean)
    answer.push(...selected)
    for (const c of list) {
      if (c instanceof HTMLInputElement && ['radio', 'checkbox'].includes(c.type)) {
        const option = text(c.labels?.[0]) || c.getAttribute('aria-label') || c.value
        options.push(option)
        if (c.checked) answer.push(option)
      } else if (c instanceof HTMLSelectElement) {
        options.push(...Array.from(c.options, text))
        answer.push(...Array.from(c.selectedOptions, text))
      } else if (c instanceof HTMLInputElement || c instanceof HTMLTextAreaElement) {
        if (c.value && !(selected.length && c.closest('ng-select'))) answer.push(c.value)
      } else if (c instanceof HTMLIFrameElement) {
        const body = c.contentDocument?.body
        if (body?.isContentEditable) answer.push(body.innerText)
      } else if (c.innerText.trim()) answer.push(c.innerText)
    }
    if (!list.length && !answer.length) continue
    fields.push({
      group: group
        ? text(group.querySelector('h2,h3,h4,legend'))
            .split('\n')
            .filter((s) => s !== 'done' && !s.startsWith(','))[0] ||
          'Entry ' + (groups.indexOf(group) + 1)
        : undefined,
      question: label,
      answer: [...new Set(answer.filter((s) => s.trim()))],
      options: options.length ? options : undefined,
      kind: el.matches(controls) ? el.localName : el.parentElement!.localName,
      required: !!el.querySelector('[required],[aria-required=true]') || label.endsWith('*'),
    })
  }
  return {
    path: location.pathname,
    title: text(root.querySelector('h1')) || document.title,
    headings: all(root, 'h2,h3').filter(visible).map(text),
    text: clean(root.innerText),
    navigation: text(document.querySelector('nav')),
    links,
    fields,
    resources: all(root, 'a[href]')
      .map((a) => a as HTMLAnchorElement)
      .filter((a) => a.protocol === 'https:' && a.origin !== location.origin && !a.search && !a.hash)
      .map((a) => ({ title: text(a), url: a.href })),
    submitted: all(root, 'button,forge-button').some((b) =>
      /^Review Responses$|^Download PDF$/i.test(text(b)),
    ),
  }
}
export type Snapshot = ReturnType<typeof extract> & { fetchedAt: string; document?: string[] }
export const validPath = (path: string) =>
  /^\/(?:dashboard|mycolleges(?:\/\d{1,9}\/(?:about|recassign|submitapp|submitws|\d{1,9}(?:\/\d{1,9})?))?|common\/\d{1,9}(?:\/\d{1,9})?|direct-admissions\/[a-z0-9-]+|finaid\/[a-z0-9-]+|search)$/.test(
    path,
  )
