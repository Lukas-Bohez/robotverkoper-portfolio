/**
 * Need to know. The seller and the technician have to know that there is something in a robot and where the robot
 * is, not for whom it is, where that person lives or what was ordered. Whatever a platform sends about a place or a
 * cargo goes through here before it leaves the API (and before it is stored): only these generic words get through.
 */
const ORDER_LABEL = /^Bestelling #\d+ \((eten|pakket)\)$/
const GENERIC_PLACES = new Set(['Bij de winkel', 'Onderweg', 'Bij een klant'])
const NUMBERED_PLACE = /^Locatie [A-Z], [\p{L} ]+$/u

/** What is aboard: the number of the order and the kind of cargo, or just "Lading aan boord". Nothing without cargo. */
export function anonymousCargo(
  summary: string | null | undefined,
  hasCargo: boolean,
): string | null {
  if (!hasCargo) return null
  return summary && ORDER_LABEL.test(summary) ? summary : 'Lading aan boord'
}

/** A place without a street or a name: where the robot is in general words, or "Locatie" */
export function anonymousAddress(address: string | null | undefined): string {
  if (address && (GENERIC_PLACES.has(address) || NUMBERED_PLACE.test(address))) return address
  return 'Locatie'
}

export function anonymousLocation<T extends { address: string }>(
  location: T | null | undefined,
): T | null {
  return location ? { ...location, address: anonymousAddress(location.address) } : null
}

export function anonymousCondition<
  T extends {
    hasCargo: boolean
    cargoSummary: string | null
    location: { address: string } | null
  },
>(condition: T | null | undefined): T | null {
  if (!condition) return null
  return {
    ...condition,
    cargoSummary: anonymousCargo(condition.cargoSummary, condition.hasCargo),
    location: anonymousLocation(condition.location),
  }
}
