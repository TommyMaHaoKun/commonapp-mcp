import type { BrowserContext, Page } from 'playwright-core'
import { launch, origin } from './browser.js'
import { extract, validPath, type Snapshot } from './extract.js'
import { setTimeout as pause } from 'node:timers/promises'

export class Issue extends Error {}
export const message = (e: unknown) =>
  e instanceof Issue ? e.message : 'Page unavailable or slow. Retry, then check Common App login.'
export const loginRequired = 'Sign in again using commonapp_login and wait for the window to close.'
const staticAssets = new Map<string, Buffer>()
export async function reader() {
  const ctx = await launch().catch(() => {
    throw new Issue(
      'Chrome profile busy or unavailable. Close the login window or wait for the active scan.',
    )
  })
  const assets = staticAssets
  const staticCode = /^https:\/\/apply\.commonapp\.org\/[\w.-]+\.[a-f0-9]{12,}\.(js|css)$/
  ctx.on('response', async (r) => {
    if (r.ok() && staticCode.test(r.url()) && !assets.has(r.url())) {
      const data = await r.body().catch(() => null)
      if (data) assets.set(r.url(), data)
    }
  })
  await ctx.route('**/*', (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ||
      (req.isNavigationRequest() && u.origin !== origin) ||
      /\/(signout|logout|delete|remove)(\/|$)/i.test(u.pathname)
    )
      return route.abort()
    if (
      !u.hostname.endsWith('.commonapp.org') &&
      u.hostname !== 'commonapp.org' &&
      ['script', 'fetch', 'xhr', 'image', 'media'].includes(req.resourceType())
    )
      return route.abort()
    const code = assets.get(req.url())
    if (code)
      return route.fulfill({
        body: code,
        contentType: u.pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
      })
    return route.continue()
  })
  return ctx
}
export async function visit(p: Page, path: string) {
  if (!validPath(path))
    throw new Issue('Use a Common App page path from the dashboard or section index.')
  p.setDefaultTimeout(15000)
  await p.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 25000 })
  const ready = await p
    .waitForFunction(
      (path) => {
        if (
          /^\/(login|signin)/i.test(location.pathname) ||
          document.querySelector('input[type=password]')
        )
          return 'login'
        const m = document.querySelector('main')
        if (!m || m.innerText.trim().length < 12 || !document.querySelector('nav')) return false
        if (path === '/dashboard') return !!m.querySelector('a[href^="/common/"]')
        if (path.startsWith('/common/'))
          return (
            !!m.querySelector('ca-section,ca-questions,ca-app-courses-grades') &&
            !!document.querySelector('a[href^="/common/"]')
          )
        if (path.endsWith('/about'))
          return (
            !!document.querySelector('nav a[href$="/recassign"]') &&
            !!m.querySelector('ca-app-college-info')
          )
        if (/^\/mycolleges\/\d+\/\d+/.test(path))
          return !!m.querySelector('ca-section,ca-questions') || /Review Responses/i.test(m.innerText)
        return m.innerText.length > 65
      },
      path,
      { timeout: 12000 },
    )
    .then((h) => h.jsonValue())
    .catch(() => false)
  if (ready === 'login') throw new Issue(loginRequired)
  if (new URL(p.url()).origin !== origin) throw new Issue(loginRequired)
  const actual = new URL(p.url()).pathname
  if (actual !== path && !(actual.startsWith(path + '/') && validPath(actual)))
    throw new Issue('Page redirected. Refresh the dashboard or check your login.')
  if (
    !ready &&
    !(
      await p
        .locator('main')
        .innerText({ timeout: 1200 })
        .catch(() => '')
    ).trim()
  )
    throw new Issue('Page did not load. Retry this path.')
  await p.waitForLoadState('networkidle', { timeout: 2300 }).catch(() => {})
  await pause(420)
}
export async function expand(p: Page, path: string) {
  const extra: { path: string; title: string }[] = []
  if (path === '/dashboard') {
    for (const label of ['Direct admissions', 'Financial aid']) {
      const b = p.locator('nav button[aria-expanded=false]').filter({ hasText: label }).first()
      if (await b.count()) await b.evaluate((el) => (el as HTMLElement).click())
      await pause(150)
      extra.push(
        ...(await p
          .locator('nav a[href]')
          .evaluateAll((els) =>
            els.map((el) => ({
              path: (el as HTMLAnchorElement).pathname,
              title: (el as HTMLElement).innerText,
            })),
          )),
      )
    }
  }
  await p
    .locator(
      'main forge-accordion button[aria-expanded=false], main ca-collapsible-widget button[aria-expanded=false], main ca-app-college-accordion-item button[aria-expanded=false]',
    )
    .evaluateAll((btns) => {
      for (const b of btns) (b as HTMLElement).click()
    })
  await pause(310)
  return extra
}
export async function read(ctx: BrowserContext, path: string, includePdf = false): Promise<Snapshot> {
  const p = await ctx.newPage()
  try {
    await visit(p, path)
    const extra = await expand(p, path)
    const data = await p.evaluate(extract)
    if (!data.text || /^(?:Please wait|Loading|Something went wrong)/i.test(data.text))
      throw new Issue('Incomplete page. Retry this path.')
    if (path.endsWith('/about') && !data.links.some((l) => l.path.endsWith('/recassign')))
      throw new Issue('College navigation did not load. Retry this college.')
    const document =
      includePdf && /\/submit(app|ws)$/.test(path) && data.submitted ? await download(ctx, p) : undefined
    return {
      ...data,
      document,
      links: [...data.links, ...extra].filter(
        (l, i, arr) => validPath(l.path) && arr.findIndex((o) => o.path === l.path) === i,
      ),
      fetchedAt: new Date().toISOString(),
    }
  } finally {
    await p.close().catch(() => {})
  }
}
async function download(ctx: BrowserContext, p: Page) {
  const btn = p
    .locator('main')
    .getByText(/^Download PDF$/i)
    .first()
  if (!(await btn.isVisible())) throw new Issue('No submitted PDF available on this page.')
  const storage = 'https://s3.us-west-2.amazonaws.com/**'
  const previous = new Set(ctx.pages())
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Issue('PDF not received. Retry the document.')), 25000)
    const fail = () => reject(new Issue('The submitted PDF could not be read.'))
    ctx
      .route(
        storage,
        async (route) => {
          const req = route.request()
          if (!req.isNavigationRequest() || req.method() !== 'GET') return route.fallback()
          try {
            const res = await route.fetch({ maxRedirects: 0, timeout: 20000 })
            if (!res.ok() || !res.headers()['content-type']?.includes('application/pdf')) return fail()
            resolve(await res.body())
            await res.dispose()
          } catch {
            fail()
          } finally {
            clearTimeout(timer)
            await route.abort().catch(() => {})
          }
        },
        { times: 1 },
      )
      .then(() => btn.evaluate((el) => (el as HTMLElement).click()))
      .catch(() => {
        clearTimeout(timer)
        fail()
      })
  })
  for (const popup of ctx.pages()) {
    if (!previous.has(popup) && (await popup.opener().catch(() => null)) === p)
      await popup.close().catch(() => {})
  }
  if (bytes.length > 40_000_000 || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
    throw new Issue('Unexpected PDF response.')
  return await pdfText(bytes)
}
export async function pdfText(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: true })
  try {
    const doc = await task.promise
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i)
      const content = await pg.getTextContent()
      pages.push(content.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : '') : '')).join(''))
      pg.cleanup()
    }
    return pages
  } finally {
    await task.destroy()
  }
}
