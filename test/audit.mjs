import { Scan, describe } from '../dist/scan.js'
const scan = new Scan('all')
let n = 0
function report() {
  for (const p of [...scan.pages.values()].slice(n)) {
    let d = describe(p)
    console.log(d.path, d.fields, d.answered, d.pdfPages, d.characters, d.hasReview, p.links.length)
  }
  n = scan.pages.size
}
const tick = setInterval(report, 4000)
await scan.run()
clearInterval(tick)
report()
console.log(scan.status())
