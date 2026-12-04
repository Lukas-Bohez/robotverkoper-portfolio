// Asks the Docker stack of the project whether it works: the platform simulator and the seller API answer their health check,
// the API answers a GraphQL query with the demo login, and the website answers. This is what lukas.yml used to do in
// GitHub Actions; now `npm run check -- --only=docker-up` starts the stack and runs this.
const pwa = 'http://localhost:5174'
const ASK = [
  ['platform-simulator', 'http://localhost:4100/health'],
  ['seller-api', 'http://localhost:4200/health'],
  ['seller-pwa', `${pwa}/`],
]

let failed = false
for (const [name, url] of ASK) {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    console.log(`${answer.ok ? '✔' : '✘'} ${name} ${url} → ${answer.status}`)
    if (!answer.ok) failed = true
    await answer.body?.cancel()
  } catch (error) {
    console.log(`✘ ${name} ${url} → ${error instanceof Error ? error.message : error}`)
    failed = true
  }
}

try {
  const get = (path) => fetch(`${pwa}${path}`, { signal: AbortSignal.timeout(10_000) })
  const [manifestResponse, worker, deepLink, missing] = await Promise.all([
    get('/manifest.webmanifest'), get('/sw.js'), get('/dossiers'), get('/release-missing-chunk.js'),
  ])
  await worker.body?.cancel()
  await missing.body?.cancel()
  const manifest = await manifestResponse.json()
  const shell = await deepLink.text()
  const entry = shell.match(/<script\b[^>]*\bsrc="(\/assets\/[^" ]+\.js)"/)?.[1]
  const asset = entry ? await get(entry) : undefined
  await asset?.body?.cancel()
  const sizes = new Set((manifest.icons ?? []).map((icon) => icon.sizes))
  const revalidated = [manifestResponse, worker, deepLink].every((response) => response.ok
    && response.headers.get('cache-control') === 'no-cache'
    && response.headers.get('x-content-type-options') === 'nosniff')
  const ready = revalidated
    && /javascript/.test(worker.headers.get('content-type') ?? '')
    && /text\/html/.test(deepLink.headers.get('content-type') ?? '')
    && sizes.has('192x192') && sizes.has('512x512')
    && asset?.ok && /javascript/.test(asset.headers.get('content-type') ?? '')
    && asset.headers.get('cache-control')?.includes('immutable') && missing.status === 404
  console.log(`${ready ? '✔' : '✘'} PWA: manifest, service worker, dossierlink en caching van versiegebonden bestanden`)
  if (!ready) failed = true
} catch (error) {
  console.log(`✘ PWA → ${error instanceof Error ? error.message : error}`)
  failed = true
}

try {
  const answer = await fetch('http://localhost:4200/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer dev:docent@howest.be' },
    body: JSON.stringify({ query: '{ companies { source items { name } } }' }),
    signal: AbortSignal.timeout(10_000),
  })
  const body = await answer.json()
  const companies = body?.data?.companies?.items ?? []
  console.log(`${companies.length ? '✔' : '✘'} GraphQL: ${companies.length} bedrijven`)
  if (!companies.length) failed = true
} catch (error) {
  console.log(`✘ GraphQL → ${error instanceof Error ? error.message : error}`)
  failed = true
}

process.exitCode = failed ? 1 : 0
