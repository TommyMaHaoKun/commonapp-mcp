import { launch, origin, isHome } from './browser.js'
import { setTimeout as delay } from 'node:timers/promises'

const ctx = await launch(true)
try {
  const page = ctx.pages()[0] ?? (await ctx.newPage())
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('Sign in to Common App. This window will close after the dashboard loads.')
  while (ctx.pages().length) {
    const current = ctx.pages().find((p) => isHome(p.url()))
    if (
      current &&
      (await current
        .getByText(/My Colleges|My Common Application|College Search/i)
        .first()
        .isVisible()
        .catch(() => false))
    ) {
      await delay(3500)
      if (isHome(current.url())) {
        console.log('Dashboard detected.')
        break
      }
    }
    await delay(1000)
  }
} finally {
  await ctx.close()
}
