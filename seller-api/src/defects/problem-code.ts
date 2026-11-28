/** The code of a tilt, for a platform that only says "tilted" */
export const TILT_CODE = 'E-TILT'

/** What the code of a problem is worked out from: a defect with the condition of the robot when it was reported */
export interface ProblemSource {
  reportedBy: string
  condition?: { errorCode?: string | null; tilted?: boolean } | null
}

/**
 * The problem behind a defect that the robot reported itself (`E-TILT`, `E-STUCK`, `E-SHAKE`, `E-THEFT`...): a code does
 * not depend on a language, so an app can say it in its own. Null for a defect that a person wrote: those words stay as
 * they were written.
 */
export function problemCodeOf(defect?: ProblemSource | null): string | null {
  if (defect?.reportedBy !== 'robot') return null
  const condition = defect.condition
  return condition?.errorCode ?? (condition?.tilted ? TILT_CODE : null)
}
