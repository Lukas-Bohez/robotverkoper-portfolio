/**
 * The page at /demo: the made-up customers and orders of the demo, per company, refreshed every two
 * seconds. Plain HTML so the platform simulator needs no build step.
 */
export const DEMO_PAGE = `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo-bestellingen</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f9; --card: #fff; --text: #1b1f24; --muted: #5b6672; --line: #dfe3e8; --accent: #2563eb; --ok: #15803d; --warn: #b45309; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111418; --card: #1a1f26; --text: #e8ebef; --muted: #98a2ae; --line: #2b323b; --accent: #6ea0ff; --ok: #4ade80; --warn: #fbbf24; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.45 system-ui, sans-serif; background: var(--bg); color: var(--text); }
  main { max-width: 1000px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  p.lead { margin: 0 0 20px; color: var(--muted); }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
  h2 { margin: 0 0 4px; font-size: 18px; }
  .meta { color: var(--muted); font-size: 13px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 6px 8px; border-top: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 500; font-size: 13px; border-top: 0; }
  .tag { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; border: 1px solid var(--line); }
  .DELIVERED { color: var(--ok); } .PLACED { color: var(--muted); } .ASSIGNED, .LOADING, .DELIVERING, .ARRIVED { color: var(--warn); }
  button { font: inherit; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--accent); background: transparent; color: var(--accent); cursor: pointer; }
  button:hover { background: var(--accent); color: var(--bg); }
  .row { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .empty { color: var(--muted); padding: 8px 0; }
  .scroll { overflow-x: auto; overscroll-behavior-inline: contain; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-disabled="true"] { opacity: .65; cursor: wait; }
  #status:not(:empty) { margin: 12px 0; color: var(--warn); }
  @media (max-width: 540px) { th, td { padding-inline: 6px; } .meta { overflow-wrap: anywhere; } }
</style>
</head>
<body>
<main>
  <h1>Demo-bestellingen</h1>
  <p class="lead">Verzonnen klanten en bestellingen, zodat de robots iets te doen hebben. Een robot haalt zijn bestelling op zodra hij online en vrij is.</p>
  <p id="status" role="status"></p>
  <div id="app">Laden…</div>
</main>
<script>
const STATUS = { PLACED: 'Wacht op een robot', ASSIGNED: 'Robot onderweg naar de winkel', LOADING: 'Wordt geladen', DELIVERING: 'Onderweg naar de klant', ARRIVED: 'Bij de klant', DELIVERED: 'Geleverd' }
const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const time = (iso) => new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })

const app = document.getElementById('app')
const status = document.getElementById('status')
const pending = new Set()
let loading = false
let refreshAgain = false
let markup = ''
let loadError = false
let orderError = false

function showStatus() {
  const message = orderError ? 'De bestelling kon niet worden aangemaakt.' : loadError ? 'De platform-simulator antwoordt niet.' : ''
  if (status.textContent !== message) status.textContent = message
}

async function load() {
  if (loading) { refreshAgain = true; return }
  loading = true
  try {
    const response = await fetch('/demo/orders')
    if (!response.ok) throw new Error('Orders unavailable')
    const { companies } = await response.json()
    const nextMarkup = companies.map((c) => {
      const robots = c.robots.map((r) => esc(r.name) + (r.online ? ' (online' + (r.battery == null ? '' : ', ' + r.battery + '%') + ')' : ' (offline)')).join(', ') || 'geen robots'
      const rows = c.orders.map((o) => '<tr><td>#' + o.number + '</td><td>' + esc(o.customer.name) + '</td><td>' + esc(o.items) + '</td><td><span class="tag ' + o.status + '">' + STATUS[o.status] + '</span></td><td>' + esc(o.robotName ?? '—') + '</td><td>' + time(o.placedAt) + '</td></tr>').join('')
      return '<section><div class="row"><div><h2>' + esc(c.name) + '</h2><div class="meta">Robots: ' + robots + '</div></div><button type="button" data-company="' + esc(c.id) + '" aria-disabled="' + pending.has(c.id) + '">Nieuwe bestelling</button></div>' +
        (rows ? '<div class="scroll" role="region" tabindex="0" aria-label="' + esc(c.name) + '" data-orders="' + esc(c.id) + '"><table><thead><tr><th>Nr</th><th>Klant</th><th>Bestelling</th><th>Status</th><th>Robot</th><th>Om</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty">Nog geen bestellingen.</div>') +
        '<div class="meta" style="margin-top:10px">Klanten: ' + c.customers.map((k) => esc(k.name)).join(', ') + '</div></section>'
    }).join('') || '<p class="empty">Nog geen bedrijven.</p>'
    if (markup !== nextMarkup) {
      const focused = document.activeElement
      const scrolls = new Map([...app.querySelectorAll('[data-orders]')].map(list => [list.dataset.orders, list.scrollLeft]))
      app.innerHTML = nextMarkup
      markup = nextMarkup
      for (const element of app.querySelectorAll('[data-orders], [data-company]')) {
        if (element.dataset.orders) element.scrollLeft = scrolls.get(element.dataset.orders) ?? 0
        if ((element.dataset.orders && element.dataset.orders === focused?.dataset?.orders) ||
            (element.dataset.company && element.dataset.company === focused?.dataset?.company)) element.focus({ preventScroll: true })
      }
    }
    loadError = false
  } catch {
    loadError = true
    if (!markup) app.textContent = ''
  } finally {
    showStatus()
    loading = false
    if (refreshAgain) { refreshAgain = false; void load() }
  }
}
document.addEventListener('click', async (event) => {
  const button = event.target instanceof HTMLElement ? event.target.closest('button[data-company]') : null
  const id = button?.dataset.company
  if (!id || pending.has(id)) return
  pending.add(id)
  button.setAttribute('aria-disabled', 'true')
  orderError = false
  showStatus()
  try {
    const response = await fetch('/demo/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId: id }) })
    if (!response.ok) throw new Error('Order creation failed')
  } catch {
    orderError = true
    showStatus()
  } finally {
    pending.delete(id)
    for (const current of app.querySelectorAll('button[data-company]')) {
      if (current.dataset.company === id) current.setAttribute('aria-disabled', 'false')
    }
    void load()
  }
})
void load()
setInterval(() => { if (!loading) void load() }, 2000)
</script>
</body>
</html>
`
