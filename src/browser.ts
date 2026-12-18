import { chromium } from 'playwright-core'
import { join } from 'node:path'
import { homedir } from 'node:os'

export const origin = 'https://apply.commonapp.org'
export const profile = join(process.env.LOCALAPPDATA ?? homedir(), 'CommonAppMCP', 'Chrome')
export async function launch(visible = false) {
  return chromium.launchPersistentContext(profile, {
    channel: process.env.COMMONAPP_BROWSER || 'chrome',
    headless: !visible,
    acceptDownloads: false,
    serviceWorkers: 'block',
    args: ['--disable-session-crashed-bubble', '--disable-save-password-bubble'],
    viewport: { width: 1400, height: 950 },
  })
}
export function isHome(url: string) {
  const u = new URL(url)
  return (
    u.origin === origin &&
    /^\/(dashboard|common|mycolleges|college|my-colleges|home)(\/|$)/i.test(u.pathname)
  )
}
