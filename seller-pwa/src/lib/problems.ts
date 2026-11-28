/**
 * A defect that a robot reported itself comes with the code of its problem (the summary is the words of the platform, in
 * one language). The words for a code are ours, so they follow the language of the person. A defect that a person wrote
 * has no code and keeps its words.
 */
const PROBLEM_TEXTS: Record<string, string> = {
  'E-TILT': 'problems.tilted',
  'E-SHAKE': 'problems.shaken',
  'E-STUCK': 'problems.stuck',
  'E-THEFT': 'problems.taken',
}

/** The key of the text for a problem code (null: no code, or one that we have no words for) */
export function problemTextKey(code: string | null | undefined): string | null {
  return (code && PROBLEM_TEXTS[code]) || null
}

/** Every key that a code can lead to (for the check that all four languages have them) */
export const PROBLEM_TEXT_KEYS: readonly string[] = Object.values(PROBLEM_TEXTS)
