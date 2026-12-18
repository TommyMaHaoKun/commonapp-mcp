import { type Snapshot } from './extract.js'
import { Issue, loginRequired, message, read, reader } from './read.js'
import type { BrowserContext } from 'playwright-core'

export type Scope = 'all' | 'common' | 'colleges' | 'index' | 'documents'
export function describe(d: Snapshot) {
  return {
    path: d.path,
    title: d.title,
    fields: d.fields.length,
    answered: d.fields.filter((f) => f.answer.length > 0).length,
    pdfPages: d.document?.length ?? 0,
    hasReview: d.submitted,
    characters: d.text.length,
    fetchedAt: d.fetchedAt,
  }
}
export class Scan {
  state: 'running' | 'done' | 'partial' | 'failed' | 'cancelled' = 'running'
  aliases = new Map<string, string>()
  pages = new Map<string, Snapshot>()
  errors: { path: string; error: string }[] = []
  pending = new Set<string>()
  seen = new Set<string>()
  active = new Set<string>()
  stop = false
  constructor(
    public scope: Scope,
    public college?: number,
    public includePdf = true,
  ) {}
  status() {
    return {
      state: this.state,
      scope: this.scope,
      college: this.college,
      includePdf: this.includePdf,
      fetched: this.pages.size,
      active: [...this.active],
      queued: this.pending.size,
      pdfs: [...this.pages.values()].filter((p) => p.document).length,
      failed: this.errors.length,
      errors: this.errors.slice(0, 15),
    }
  }
  enqueue(path: string) {
    if (!this.seen.has(path) && !this.pages.has(path)) this.pending.add(path)
  }
  discover(d: Snapshot) {
    for (const { path } of d.links) {
      if (path === '/dashboard') continue
      const college = path.match(/^\/mycolleges\/(\d+)\/(.+)$/)
      if (college) {
        if (this.scope === 'common' || (this.college && +college[1] !== this.college)) continue
        if (college[2] === 'about') this.enqueue(path)
        else if (
          d.path === '/mycolleges/' + college[1] + '/about' &&
          this.scope !== 'index' &&
          (this.scope !== 'documents' || /^submit(app|ws)$/.test(college[2]))
        )
          this.enqueue(path)
      } else if (path.startsWith('/common/')) {
        if (this.college || this.scope === 'colleges' || this.scope === 'documents') continue
        if (d.path === '/dashboard' || (d.path.startsWith('/common/') && this.scope !== 'index'))
          this.enqueue(path)
      } else if (!this.college && this.scope === 'all') this.enqueue(path)
    }
  }
  async one(ctx: BrowserContext, path: string) {
    this.active.add(path)
    this.seen.add(path)
    try {
      const d = await read(ctx, path, this.includePdf)
      this.aliases.set(path, d.path)
      this.pages.set(d.path, d)
      this.discover(d)
    } catch (e) {
      const error = message(e)
      this.errors.push({ path, error })
      if (error === loginRequired) this.stop = true
    } finally {
      this.active.delete(path)
    }
  }
  async run() {
    let ctx: BrowserContext | undefined
    try {
      ctx = await reader()
      await this.one(ctx, '/dashboard')
      if (this.college && !this.pending.size && !this.errors.length)
        throw new Issue('College not on the dashboard. Check its ID.')
      while (this.pending.size && !this.stop) {
        // Only one submitted document may open a popup at any time.
        const batch: string[] = []
        for (const path of this.pending) {
          if (/\/submit(app|ws)$/.test(path) && batch.some((x) => /\/submit(app|ws)$/.test(x))) continue
          this.pending.delete(path)
          if (!this.pages.has(path)) batch.push(path)
          if (batch.length === 3) break
        }
        await Promise.all(batch.map((path) => this.one(ctx!, path)))
      }
    } catch (e) {
      this.errors.push({ path: '/dashboard', error: message(e) })
    } finally {
      await ctx?.close().catch(() => {})
      this.state = this.errors.length
        ? this.pages.size
          ? 'partial'
          : 'failed'
        : this.stop
          ? 'cancelled'
          : 'done'
    }
  }
}
