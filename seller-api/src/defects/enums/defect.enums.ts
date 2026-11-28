import { registerEnumType } from '@nestjs/graphql'

export enum DefectSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
}
registerEnumType(DefectSeverity, { name: 'DefectSeverity' })

/**
 * Where a defect is in its life. It is not stored: it follows from what happened to the defect (who took it,
 * whether the technician arrived, whether it was resolved or archived). See `DefectsService.getStatus`.
 */
export enum DefectStatusType {
  /** Nobody is assigned to it yet */
  OPEN = 'open',
  /** Someone is assigned to it (the dispatcher chose, or the technician took it) but has not left yet */
  ASSIGNED = 'assigned',
  /** The assigned technician left ("ik ga erheen") and is on the way */
  EN_ROUTE = 'en_route',
  /** The technician is at the robot */
  ON_SITE = 'on_site',
  /** Resolved: repaired, or a false alarm */
  CLOSED = 'closed',
  /** Resolved by putting another robot in its place */
  REPLACED = 'replaced',
  /** Archived (soft delete) */
  ARCHIVED = 'archived',
  /** The data does not add up (for example an arrival without a technician) */
  UNKNOWN = 'unknown',
}
registerEnumType(DefectStatusType, {
  name: 'DefectStatusType',
  description:
    'OPEN, ASSIGNED, EN_ROUTE and ON_SITE are not resolved yet; CLOSED, REPLACED and ARCHIVED are',
})

/** How a defect was resolved */
export enum DefectResolution {
  REPAIRED = 'repaired',
  FALSE_ALARM = 'false_alarm',
  REPLACED = 'replaced',
}
registerEnumType(DefectResolution, { name: 'DefectResolution' })

/** What the robot does once the technician has repaired it */
export enum RobotNextStep {
  /** Back to the shop (for example because the food is no longer fit to eat) */
  RETURN_TO_SHOP = 'return_to_shop',
  /** Go on with the delivery to the customer */
  CONTINUE_DELIVERY = 'continue_delivery',
}
registerEnumType(RobotNextStep, { name: 'RobotNextStep' })

/** The statuses in which a defect still needs work */
export const OPEN_STATUSES: readonly DefectStatusType[] = [
  DefectStatusType.OPEN,
  DefectStatusType.ASSIGNED,
  DefectStatusType.EN_ROUTE,
  DefectStatusType.ON_SITE,
]

/** The safety check of a technician who arrives at a robot (the keys of the checklist) */
export const CHECKLIST_ITEMS = [
  'cargo_removed',
  'robot_stable',
  'lid_checked',
  'battery_measured',
] as const
export type ChecklistItem = (typeof CHECKLIST_ITEMS)[number]
