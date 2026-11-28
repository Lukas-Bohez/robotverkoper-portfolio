import { describe, expect, it } from 'vitest'
import { problemCodeOf } from './problem-code.js'

const condition = (errorCode: string | null, tilted = false) =>
  ({ errorCode, tilted }) as NonNullable<Parameters<typeof problemCodeOf>[0]>['condition']

describe('problemCodeOf', () => {
  it('is the error code of a defect that the robot reported itself', () => {
    expect(problemCodeOf({ reportedBy: 'robot', condition: condition('E-STUCK') })).toBe('E-STUCK')
    expect(problemCodeOf({ reportedBy: 'robot', condition: condition('E-THEFT') })).toBe('E-THEFT')
  })

  it('is a tilt for a platform that only says the robot is tilted', () => {
    expect(problemCodeOf({ reportedBy: 'robot', condition: condition(null, true) })).toBe('E-TILT')
  })

  it('is nothing for a defect that a person wrote: those words stay as they are', () => {
    expect(
      problemCodeOf({ reportedBy: 'bob@robotics.test', condition: condition('E-STUCK') }),
    ).toBeNull()
  })

  it('is nothing when the robot had no problem or there is no defect', () => {
    expect(problemCodeOf({ reportedBy: 'robot', condition: condition(null) })).toBeNull()
    expect(problemCodeOf({ reportedBy: 'robot', condition: null })).toBeNull()
    expect(problemCodeOf(undefined)).toBeNull()
  })
})
