// Asks the Docker stack of the project whether it works: the platform simulator and the seller API answer their health check,
// the API answers a GraphQL query with the demo login, and the website answers. This is what lukas.yml used to do in
// GitHub Actions; now `npm run check -- --only=docker-up` starts the stack and runs this.
const ASK = [
  ['platform-simulator', 'http://localhost:4100/health'],
  ['seller-api', 'http://localhost:4200/health'],
  ['seller-pwa', 'http://localhost:5174/'],
]

let failed = false
for (const [name, url] of ASK) {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    console.log(`${answer.ok ? '✔' : '✘'} ${name} ${url} → ${answer.status}`)
    if (!answer.ok) failed = true
  } catch (error) {
    console.log(`✘ ${name} ${url} → ${error instanceof Error ? error.message : error}`)
    failed = true
  }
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

process.exit(failed ? 1 : 0)
