// Banknote-style line art. The seal is drawn from a SHA-256 hash, so different files get different seals.
// It is a visual aid only: the app always compares the full hash, never the picture.
const NS = 'http://www.w3.org/2000/svg'
const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e }

export function seal(hash, { label, tone = 'ok' } = {}) {
  const b = hash.match(/../g).map((x) => parseInt(x, 16))
  const svg = el('svg', { viewBox: '-105 -105 210 210', class: `seal ${tone}`, role: 'img' })
  svg.setAttribute('aria-label', label ?? 'Seal drawn from the file fingerprint')
  const ring = (base, depth, petals, phase, twist, copies) => {
    for (let c = 0; c < copies; c++) {
      let d = ''
      const shift = (c / copies) * ((2 * Math.PI) / petals)
      for (let i = 0; i <= 360; i++) {
        const a = (i / 360) * 2 * Math.PI
        const r = base + depth * Math.cos(petals * (a + shift) + phase) * (0.72 + 0.28 * Math.cos(twist * a))
        d += (i ? 'L' : 'M') + (r * Math.cos(a)).toFixed(1) + ' ' + (r * Math.sin(a)).toFixed(1)
      }
      svg.append(el('path', { d: d + 'Z' }))
    }
  }
  ring(80, 7 + (b[0] % 12), 9 + (b[1] % 16), b[2] / 40, 2 + (b[3] % 5), 5)
  ring(50, 8 + (b[4] % 14), 5 + (b[5] % 10), b[6] / 40, 1 + (b[7] % 5), 6)
  ring(22, 5 + (b[8] % 12), 3 + (b[9] % 8), b[10] / 40, 1 + (b[11] % 4), 4)
  svg.append(el('circle', { r: 102, cx: 0, cy: 0 }))
  return svg
}

/** Interlaced waves around the edge of a sheet, redrawn when the sheet changes size. */
export function engraveFrame(sheet) {
  const canvas = document.createElement('canvas')
  canvas.className = 'engraving'
  canvas.setAttribute('aria-hidden', 'true')
  sheet.prepend(canvas)
  const draw = () => {
    const w = sheet.clientWidth, h = sheet.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2)
    if (!w || !h) return
    canvas.width = w * dpr
    canvas.height = h * dpr
    const g = canvas.getContext('2d')
    g.scale(dpr, dpr)
    g.lineWidth = 0.7
    const band = parseFloat(getComputedStyle(sheet).getPropertyValue('--band')) || 30
    const mid = band / 2, amp = band / 2 - 3
    const side = (len, place) => {
      const period = len / Math.max(4, Math.round(len / (band * 1.5)))
      for (let s = 0; s < 10; s++) {
        g.strokeStyle = s % 2 ? '#8d86b8' : '#5f8f78'
        g.beginPath()
        for (let t = 0; t <= len; t += 1.5) {
          const a = (t / period) * 2 * Math.PI, p = (s / 10) * 2 * Math.PI
          const [x, y] = place(t, mid + amp * Math.sin(a + p) * (0.62 + 0.38 * Math.cos(a / 2 + p)))
          t ? g.lineTo(x, y) : g.moveTo(x, y)
        }
        g.stroke()
      }
    }
    const rect = (i) => g.strokeRect(i, i, w - 2 * i, h - 2 * i)
    const iw = w - 2 * band, ih = h - 2 * band
    side(iw, (t, o) => [band + t, o])
    side(iw, (t, o) => [band + t, h - o])
    side(ih, (t, o) => [o, band + t])
    side(ih, (t, o) => [w - o, band + t])
    for (const [cx, cy] of [[mid, mid], [w - mid, mid], [mid, h - mid], [w - mid, h - mid]]) {
      for (let k = 0; k < 8; k++) {
        g.strokeStyle = k % 2 ? '#8d86b8' : '#5f8f78'
        g.beginPath()
        g.ellipse(cx, cy, amp, amp * 0.42, (k / 8) * Math.PI, 0, 2 * Math.PI)
        g.stroke()
      }
    }
    g.strokeStyle = '#5f8f78'
    g.lineWidth = 1
    rect(0.5)
    rect(band + 0.5)
  }
  new ResizeObserver(draw).observe(sheet)
}
