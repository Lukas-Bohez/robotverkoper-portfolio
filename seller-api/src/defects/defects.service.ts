import { Inject, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { PubSub } from 'graphql-subscriptions'
import type { Point } from 'geojson'
import type { MongoRepository } from 'typeorm'
import { AccountsService } from '../accounts/accounts.service.js'
import { AuditService } from '../audit/audit.service.js'
import { createdBetween } from '../audit/audit.service.js'
import { DomainException } from '../common/domain-exception.js'
import { PUB_SUB } from '../common/realtime/realtime.module.js'
import { anonymousLocation } from '../common/utils/anonymous.js'
import { distanceInMeters } from '../common/utils/geo.util.js'
import { toObjectId } from '../common/utils/mongo.util.js'
import { CompaniesService } from '../companies/companies.service.js'
import { PlatformGateway } from '../platform/platform.gateway.js'
import { CreatedRobot } from '../robots/entities/robot.entity.js'
import { RobotsService } from '../robots/robots.service.js'
import { SellerRolesService } from '../seller-roles/seller-roles.service.js'
import type { CloseDefectInput, ReplaceRobotInput, ReportDefectInput } from './dto/defect.inputs.js'
import { Defect } from './entities/defect.entity.js'
import { problemCodeOf } from './problem-code.js'
import {
  CHECKLIST_ITEMS,
  DefectResolution,
  DefectStatusType,
  DefectSeverity,
  OPEN_STATUSES,
  RobotNextStep,
} from './enums/defect.enums.js'
import { NearbyDefect, Technician, TechnicianCall } from './models/defect.models.js'

const SEVERITY_WEIGHT = {
  [DefectSeverity.HIGH]: 0,
  [DefectSeverity.MEDIUM]: 1,
  [DefectSeverity.LOW]: 2,
}

/**
 * The priority queue of open defects, the first one is the most urgent:
 *  1. a technician was called for it (the one called first has waited longest),
 *  2. a colleague asked for help,
 *  3. food is aboard (it spoils),
 *  4. how bad it is,
 *  5. how long it has been open.
 */
export function byPriority(defects: readonly Defect[]): Defect[] {
  const at = (date: Date | null | undefined) =>
    date ? new Date(date).getTime() : Number.POSITIVE_INFINITY
  return [...defects].sort(
    (a, b) =>
      Number(Boolean(b.callRequestedAt)) - Number(Boolean(a.callRequestedAt)) ||
      at(a.callRequestedAt) - at(b.callRequestedAt) ||
      Number(Boolean(b.helpRequestedAt)) - Number(Boolean(a.helpRequestedAt)) ||
      at(a.helpRequestedAt) - at(b.helpRequestedAt) ||
      Number(b.condition?.hasCargo === true) - Number(a.condition?.hasCargo === true) ||
      SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity] ||
      at(a.createdAt) - at(b.createdAt),
  )
}

/** The channels of the realtime part: lists refresh, the detail of one defect refreshes, technicians are called */
export const DEFECTS_CHANGED = 'defectsChanged'
export const DEFECT_UPDATED = 'defectUpdated'
export const TECHNICIAN_CALLED = 'technicianCalled'

export interface ReplacedRobotResult {
  defect: Defect
  robot: CreatedRobot['robot']
  apiKey: string
}

export interface DefectFilter {
  /** Not resolved yet: open, assigned, en route or on site */
  onlyOpen?: boolean
  statuses?: DefectStatusType[]
  /** Only the defects reported in this calendar year */
  year?: number | null
  /** Only the defects reported before the start of this year (the archive: what no year shows) */
  beforeYear?: number | null
  withDeleted?: boolean
  /** Defects in cold storage are left out unless asked for */
  includeCold?: boolean
  /** Only the defects of this technician */
  assignedTo?: string | null
}

type StatusFields = Pick<
  Defect,
  | 'deletedAt'
  | 'replacementRobotId'
  | 'resolvedAt'
  | 'onSiteAt'
  | 'claimedAt'
  | 'assignedTo'
  | 'createdAt'
>

/**
 * The status follows from what happened to the defect; it is not stored. The first row that matches wins:
 *
 * | # | Status     | Condition                                                                       |
 * | - | ---------- | ------------------------------------------------------------------------------- |
 * | 1 | ARCHIVED   | `deletedAt` is set (soft delete)                                                |
 * | 2 | UNKNOWN    | the data does not add up (resolved before it was reported, arrival without a   |
 * |   |            | technician, a replacement that is not resolved)                                 |
 * | 3 | REPLACED   | a replacement robot is set                                                      |
 * | 4 | CLOSED     | `resolvedAt` is set                                                             |
 * | 5 | ON_SITE    | `onSiteAt` is set                                                               |
 * | 6 | EN_ROUTE   | `claimedAt` is set (the assigned technician left: "ik ga erheen")               |
 * | 7 | ASSIGNED   | `assignedTo` is set, but the technician has not left yet                        |
 * | 8 | OPEN       | none of the above: nobody is assigned                                           |
 */
export function defectStatus(defect: StatusFields): DefectStatusType {
  if (defect.deletedAt) return DefectStatusType.ARCHIVED
  const resolvedBeforeReported =
    defect.resolvedAt && defect.createdAt && defect.resolvedAt < defect.createdAt
  const arrivedWithoutTechnician = defect.onSiteAt && !defect.claimedAt
  const replacedButNotResolved = defect.replacementRobotId && !defect.resolvedAt
  if (resolvedBeforeReported || arrivedWithoutTechnician || replacedButNotResolved) {
    return DefectStatusType.UNKNOWN
  }
  if (defect.replacementRobotId) return DefectStatusType.REPLACED
  if (defect.resolvedAt) return DefectStatusType.CLOSED
  if (defect.onSiteAt) return DefectStatusType.ON_SITE
  if (defect.claimedAt) return DefectStatusType.EN_ROUTE
  if (defect.assignedTo) return DefectStatusType.ASSIGNED
  return DefectStatusType.OPEN
}

@Injectable()
export class DefectsService {
  constructor(
    @InjectRepository(Defect) private readonly repository: MongoRepository<Defect>,
    private readonly robots: RobotsService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
    private readonly platform: PlatformGateway,
    private readonly accounts: AccountsService,
    private readonly roles: SellerRolesService,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
  ) {}

  /** Robots for which a problem was already turned into a defect, with the problem it was for */
  private readonly seenProblems = new Map<string, string>()

  /** The business logic of the status lives here, so the resolver, the filters and the tests all use one rule */
  getStatus(defect: StatusFields): DefectStatusType {
    return defectStatus(defect)
  }

  /** Tells the open screens that the defects changed (realtime) */
  private async announce(defect: Defect): Promise<void> {
    const openDefects = await this.repository.count({
      resolvedAt: null,
      replacementRobotId: null,
      deletedAt: null,
    })
    await this.pubSub.publish(DEFECTS_CHANGED, { [DEFECTS_CHANGED]: { openDefects } })
    await this.pubSub.publish(DEFECT_UPDATED, { [DEFECT_UPDATED]: defect })
  }

  // ---- reading ----

  async findAll(filter: DefectFilter = {}): Promise<Defect[]> {
    const statuses = filter.onlyOpen ? [...OPEN_STATUSES] : filter.statuses
    const where: Record<string, unknown> = {}
    if (!filter.includeCold) where.coldAt = null
    if (filter.assignedTo) where.assignedTo = filter.assignedTo
    const created = createdBetween(filter.year, filter.beforeYear)
    if (created) where.createdAt = created
    // An archived defect is only loaded when it is asked for (or its status is)
    const withDeleted =
      filter.withDeleted === true || statuses?.includes(DefectStatusType.ARCHIVED) === true
    const found = await this.repository.find({
      where: where as never,
      withDeleted,
      order: { createdAt: 'DESC' },
    })
    const wanted = statuses
      ? found.filter((defect) => statuses.includes(this.getStatus(defect)))
      : found
    // The queue of the technicians: what needs to be done first comes first
    return filter.onlyOpen ? byPriority(wanted) : wanted
  }

  /** The defects with one of these statuses (the status is worked out, so this filters after loading) */
  findByStatus(statuses: DefectStatusType[], filter: DefectFilter = {}): Promise<Defect[]> {
    return statuses.length === 0
      ? Promise.resolve([])
      : this.findAll({ ...filter, statuses, onlyOpen: false })
  }

  async findOne(id: string, withDeleted = false): Promise<Defect> {
    const defect = await this.repository.findOne({
      where: { _id: toObjectId(id) },
      withDeleted,
    })
    if (!defect) throw new DomainException(404, 'defect_not_found', 'This defect does not exist')
    return defect
  }

  /** The distance in meters from a place to the robot of a defect, or null when the robot has no place */
  distanceFrom(defect: Defect, point: Point): number | null {
    const place = defect.location?.geometry
    return place ? distanceInMeters(point, place) : null
  }

  /** Other defects that are not resolved, close to this one: the technician is there anyway */
  async nearby(id: string, radiusMeters: number): Promise<NearbyDefect[]> {
    const defect = await this.findOne(id)
    const origin = defect.location?.geometry
    if (!origin) return []
    const others = await this.findAll({ onlyOpen: true })
    return others
      .filter((other) => other.id !== defect.id)
      .flatMap((other) => {
        const distanceMeters = this.distanceFrom(other, origin)
        return distanceMeters !== null && distanceMeters <= radiusMeters
          ? [{ defect: other, distanceMeters }]
          : []
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
  }

  // ---- writing ----

  async report(actor: string, robotId: string, input: ReportDefectInput): Promise<Defect> {
    const robot = await this.robots.findById(robotId)
    if (!robot) throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    if (!robot.platformId || !robot.companyId) {
      throw new DomainException(409, 'robot_not_at_company', 'This robot is not at a company')
    }
    const existing = await this.repository.findOne({
      where: { robotId: robot.platformId, resolvedAt: null, replacementRobotId: null },
    })
    if (existing) {
      throw new DomainException(409, 'defect_exists', 'This robot already has an open defect')
    }
    // Everything a technician wants to know, as the platform last heard it, kept with the defect
    const condition = (await this.robots.conditionsOf([robot])).get(robot.id) ?? null
    const saved = await this.repository.save(
      this.repository.create({
        robotId: robot.platformId,
        companyId: robot.companyId,
        summary: input.summary,
        severity: input.severity,
        reportedBy: actor,
        assignedTo: null,
        assignedBy: null,
        assignedAt: null,
        claimedAt: null,
        onSiteAt: null,
        checklistDone: [],
        robotCheck: [],
        resolution: null,
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
        replacementRobotId: null,
        condition,
        location: condition?.location ?? anonymousLocation(robot.location),
        callRequestedAt: null,
        calledBy: null,
        helpRequestedAt: null,
        coldAt: null,
      }),
    )
    await this.audit.record(
      actor,
      'defect.reported',
      robot.platformId,
      `${robot.name}: ${input.summary}`,
    )
    await this.announce(saved)
    return saved
  }

  /**
   * The robots tell the platform when they tilt, get stuck, are shaken or lose their package. Nobody has to notice that
   * and type it in: a robot at a company with a problem and no open defect gets a defect of its own. The same problem
   * is reported once; it is reported again when the robot was fine in between or has another problem. Returns how many
   * defects were opened.
   */
  async openDefectsForProblems(): Promise<number> {
    const robots = await this.robots.atCompanies()
    const conditions = await this.robots.conditionsOf(robots)
    let opened = 0
    for (const robot of robots) {
      const condition = conditions.get(robot.id)
      const problem = condition && (condition.tilted || condition.errorCode)
      if (!condition || !problem) {
        const hadProblem = this.seenProblems.delete(robot.id)
        // The platform answered and says the robot is fine: the problem is over. A robot that does not answer says nothing.
        if (condition) await this.closeDefectsOfRepairedRobot(robot.platformId!, hadProblem)
        continue
      }
      const signature = `${condition.tilted ? 'tilted' : ''}|${condition.errorCode ?? ''}`
      if (this.seenProblems.get(robot.id) === signature) continue
      const open = await this.repository.findOne({
        where: { robotId: robot.platformId!, resolvedAt: null, replacementRobotId: null },
      })
      this.seenProblems.set(robot.id, signature)
      if (open) continue
      const summary =
        condition.errorText ??
        (condition.tilted ? 'De robot is gekanteld' : `Fout ${condition.errorCode}`)
      const serious = condition.tilted || condition.errorCode === 'E-THEFT'
      await this.report('robot', robot.id, {
        summary,
        severity: serious ? DefectSeverity.HIGH : DefectSeverity.MEDIUM,
      })
      opened++
    }
    return opened
  }

  /**
   * The robot says that it is fine again (the technician pressed Recovered in the robot app, or the button of the ESP32
   * node): all the open defects of this robot are closed, whoever opened them. The website shows it by itself (see
   * `announce`). A defect that somebody typed in for a robot that never had a problem stays open: the robot saying
   * "I am fine" is nothing new then. The platform is not told anything: it knows, the robot said it.
   */
  private async closeDefectsOfRepairedRobot(robotId: string, hadProblem: boolean): Promise<void> {
    const open = await this.repository.find({
      where: { robotId, resolvedAt: null, replacementRobotId: null },
    })
    for (const defect of open) {
      if (!hadProblem && defect.reportedBy !== 'robot') continue
      const closed = await this.resolve(
        'robot',
        defect,
        DefectResolution.REPAIRED,
        'Opgelost op de robot zelf (knop op de robot of "Hersteld" in de app)',
        null,
      )
      await this.audit.record(
        'robot',
        'defect.closed',
        defect.robotId,
        `${DefectResolution.REPAIRED} (the robot reported itself repaired)`,
      )
      await this.announce(closed)
    }
  }

  /** The problem is solved: a simulated platform cleans the condition and sends the robot home (a real one does it its own way) */
  private async recovered(robotId: string, next: RobotNextStep): Promise<void> {
    const step = next === RobotNextStep.CONTINUE_DELIVERY ? 'CONTINUE' : 'RETURN'
    await this.platform.recoverRobot?.(robotId, step).catch(() => undefined)
  }

  /** A defect that still needs work */
  private async openOne(id: string): Promise<Defect> {
    const defect = await this.findOne(id)
    if (!OPEN_STATUSES.includes(this.getStatus(defect))) {
      throw new DomainException(409, 'defect_not_open', 'This defect is already resolved')
    }
    return defect
  }

  /**
   * Gives the defect to a technician: the dispatcher says who works on which defect ("Bob doet defect #12"), or a
   * technician gives it to himself. Only then can the technician leave ("ik ga erheen", `claim`). A technician can have
   * more than one. Only a dispatcher (`mayAssignOthers`: the right to call technicians) can give a defect to someone
   * else, or take it from someone who has not arrived yet. The technician has to be someone who may work on defects.
   */
  async assign(
    actor: string,
    id: string,
    technician: string,
    mayAssignOthers: boolean,
    expectedAssignedTo?: string | null,
  ): Promise<Defect> {
    const defect = await this.openOne(id)
    const assignee = technician.trim().toLowerCase()
    if (assignee !== actor && !mayAssignOthers) {
      throw new DomainException(
        403,
        'cannot_assign_others',
        'Only the dispatcher can give a defect to someone else',
      )
    }
    if (defect.assignedTo === assignee) return defect
    if (expectedAssignedTo !== undefined && (defect.assignedTo ?? null) !== expectedAssignedTo) {
      throw new DomainException(409, 'assignment_changed', 'The assignment changed. Reload the defect and try again.')
    }
    if (defect.assignedTo && !mayAssignOthers) {
      throw new DomainException(
        409,
        'defect_claimed',
        'Another technician already took this defect',
      )
    }
    // Giving it to yourself needs no check: you passed the right to take defects to get here
    if (assignee !== actor && !(await this.mayWorkOnDefects(assignee))) {
      throw new DomainException(
        409,
        'not_a_technician',
        'This person cannot work on defects: give the defect to a technician',
      )
    }
    const before = defect.assignedTo
    // Someone else gets it: whatever the first technician did (left, arrived, ticked off the check) does not count
    const changes = {
      assignedTo: assignee,
      assignedBy: actor,
      assignedAt: new Date(),
      claimedAt: null,
      onSiteAt: null,
      checklistDone: [],
    }
    const updated = await this.repository.updateOne(
      {
        _id: defect._id as never,
        assignedTo: before ?? null,
        assignedAt: defect.assignedAt ?? null,
        claimedAt: defect.claimedAt ?? null,
        onSiteAt: defect.onSiteAt ?? null,
        resolvedAt: null,
        replacementRobotId: null,
        deletedAt: null,
      },
      { $set: changes, $currentDate: { updatedAt: true } },
    )
    if (updated.matchedCount === 0) {
      throw new DomainException(409, 'assignment_changed', 'The assignment changed. Reload the defect and try again.')
    }
    Object.assign(defect, changes)
    await this.audit.record(
      actor,
      'defect.assigned',
      defect.robotId,
      before ? `${before} → ${assignee}` : assignee,
    )
    await this.announce(defect)
    return defect
  }

  /** Whether this address belongs to someone who may take defects (the technician role, or an administrator) */
  private async mayWorkOnDefects(email: string): Promise<boolean> {
    const roleKey = await this.accounts.roleKeyOf(email)
    if (!roleKey) return false
    return (await this.roles.permissionsOf(roleKey)).includes('defects:claim')
  }

  /** The people a dispatcher can give a defect to, with how many open defects each already has */
  async technicians(): Promise<Technician[]> {
    const open = await this.findAll({ onlyOpen: true })
    const workload = new Map<string, number>()
    for (const defect of open) {
      if (defect.assignedTo) workload.set(defect.assignedTo, (workload.get(defect.assignedTo) ?? 0) + 1)
    }
    const result: Technician[] = []
    for (const account of await this.accounts.findAll()) {
      if (account.deletedAt) continue
      const permissions = await this.roles.permissionsOf(account.roleKey)
      if (!permissions.includes('defects:claim')) continue
      const capabilities = ['defects:close', 'robots:replace'].filter(permission => permissions.includes(permission))
      result.push({ email: account.email, openDefects: workload.get(account.email) ?? 0, capabilities })
    }
    return result.sort((a, b) => a.openDefects - b.openDefects || a.email.localeCompare(b.email))
  }

  /** "Ik ga erheen": the assigned technician leaves. Without an assignment the defect stays open. */
  async claim(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    if (!defect.assignedTo) {
      throw new DomainException(
        409,
        'defect_not_assigned',
        'Nobody is assigned to this defect yet: assign it to yourself or ask the dispatcher',
      )
    }
    if (defect.assignedTo !== actor) {
      throw new DomainException(
        409,
        'defect_claimed',
        'Another technician already took this defect',
      )
    }
    if (!defect.claimedAt) {
      defect.claimedAt = new Date()
      await this.repository.save(defect)
      await this.audit.record(actor, 'defect.claimed', defect.robotId)
      await this.announce(defect)
    }
    return defect
  }

  private requireOwner(defect: Defect, actor: string): void {
    if (defect.assignedTo !== actor) {
      throw new DomainException(409, 'not_your_defect', 'This defect is not assigned to you')
    }
  }

  /** The technician gives the defect back: someone else can take it */
  async release(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    this.requireOwner(defect, actor)
    Object.assign(defect, {
      assignedTo: null,
      assignedBy: null,
      assignedAt: null,
      claimedAt: null,
      onSiteAt: null,
      checklistDone: [],
    })
    await this.repository.save(defect)
    await this.audit.record(actor, 'defect.released', defect.robotId)
    await this.announce(defect)
    return defect
  }

  async markOnSite(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    this.requireOwner(defect, actor)
    if (!defect.claimedAt) {
      throw new DomainException(409, 'not_left', 'Say that you are on your way first ("Ik ga erheen")')
    }
    if (!defect.onSiteAt) {
      defect.onSiteAt = new Date()
      await this.repository.save(defect)
      await this.audit.record(actor, 'defect.on-site', defect.robotId)
      await this.announce(defect)
    }
    return defect
  }

  /** The safety check on site: which items are done (see CHECKLIST_ITEMS) */
  async updateChecklist(actor: string, id: string, done: string[]): Promise<Defect> {
    const defect = await this.openOne(id)
    this.requireOwner(defect, actor)
    if (!defect.onSiteAt) {
      throw new DomainException(409, 'not_on_site', 'Say that you arrived first')
    }
    const unknown = done.filter((item) => !(CHECKLIST_ITEMS as readonly string[]).includes(item))
    if (unknown.length > 0) {
      throw new DomainException(
        400,
        'invalid_checklist',
        `Not an item of the check: ${unknown.join(', ')}`,
      )
    }
    defect.checklistDone = [...new Set(done)]
    await this.repository.save(defect)
    await this.announce(defect)
    return defect
  }

  /**
   * The food was taken out of the robot (a quick action: no need to be on site first, or to close the defect). It is
   * the same as ticking `cargo_removed` in the check, so closing or replacing no longer asks what happens with the food.
   */
  async cargoTakenOut(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    if (!defect.checklistDone.includes('cargo_removed')) {
      await this.cargoLeftRobot(defect, await this.otherOpenDefectsOf(defect))
      await this.repository.save(defect)
      await this.audit.record(actor, 'defect.cargo-removed', defect.robotId)
      await this.announce(defect)
    }
    return defect
  }

  /** Whether there is food in the robot right now (what the robot says; else what was known when the defect was reported) */
  private async cargoAboard(defect: Defect): Promise<boolean> {
    const robot = await this.robots.findById(defect.robotId)
    if (robot) {
      const current = (await this.robots.conditionsOf([robot])).get(robot.id)
      if (current) return current.hasCargo
    }
    return defect.condition?.hasCargo === true
  }

  /**
   * Food that is still in the robot needs an answer before the robot is replaced, the same one as when closing a defect:
   * the technician took it out (`cargoRemoved`), or says where the robot goes with it (`next`). Returns that choice when
   * the food stays aboard, else null.
   */
  private async settleCargo(
    defect: Defect,
    input: { cargoRemoved?: boolean; next?: RobotNextStep },
  ): Promise<RobotNextStep | null> {
    if (input.cargoRemoved && !defect.checklistDone.includes('cargo_removed')) {
      defect.checklistDone = [...defect.checklistDone, 'cargo_removed']
    }
    if (defect.checklistDone.includes('cargo_removed') || !(await this.cargoAboard(defect))) {
      return null
    }
    if (!input.next) {
      throw new DomainException(
        409,
        'cargo_still_aboard',
        'There is still food in the robot: take it out, or choose whether the robot goes back to the shop or on to the customer',
      )
    }
    return input.next
  }

  private async resolve(
    actor: string,
    defect: Defect,
    resolution: DefectResolution,
    note: string | null,
    replacementRobotId: string | null,
  ): Promise<Defect> {
    defect.resolution = resolution
    defect.resolvedAt = new Date()
    defect.resolvedBy = actor
    defect.resolutionNote = note
    defect.replacementRobotId = replacementRobotId
    return this.repository.save(defect)
  }

  /**
   * The other defects of the same robot that are still open. A robot can have more than one (a repair was reopened
   * because the robot failed again in between). Every defect is closed on its own, one by one: the robot is defective
   * as long as one of them is open, and only the last one sends it back to work.
   */
  private async otherOpenDefectsOf(defect: Defect): Promise<Defect[]> {
    const open = await this.repository.find({
      where: { robotId: defect.robotId, resolvedAt: null, replacementRobotId: null },
    })
    return open.filter((other) => other.id !== defect.id)
  }

  /**
   * The food left the robot once: no defect of this robot says that it is still inside. The others are saved here;
   * the defect itself is saved by whoever calls this.
   */
  private async cargoLeftRobot(defect: Defect, others: Defect[]): Promise<void> {
    for (const target of [defect, ...others]) {
      if (target.checklistDone.includes('cargo_removed')) continue
      target.checklistDone = [...target.checklistDone, 'cargo_removed']
      if (target !== defect) await this.repository.save(target)
    }
  }

  /**
   * Closes a defect. When the robot still has food in it, the technician has to say what happens with it: the food is
   * taken out (the robot goes back empty), or it stays aboard and the robot goes back to the shop (not fit to eat any
   * more) or on to the customer. A false alarm needs no choice: the robot was fine and goes on.
   *
   * Only this defect is closed. A robot with two open defects stays defective when one is closed: the robot goes back
   * to work with the last one, and only then the platform hears about it and the food has to be settled.
   */
  async close(actor: string, id: string, input: CloseDefectInput): Promise<Defect> {
    const defect = await this.openOne(id)
    const others = await this.otherOpenDefectsOf(defect)
    if (input.cargoRemoved) await this.cargoLeftRobot(defect, others)
    const removed = defect.checklistDone.includes('cargo_removed')
    const falseAlarm = input.resolution === DefectResolution.FALSE_ALARM
    const last = others.length === 0
    if (last && !falseAlarm && !removed && !input.next && (await this.cargoAboard(defect))) {
      throw new DomainException(
        409,
        'cargo_still_aboard',
        'There is still food in the robot: take it out, or choose whether the robot goes back to the shop or on to the customer',
      )
    }
    const next = removed
      ? RobotNextStep.RETURN_TO_SHOP
      : (input.next ??
        (falseAlarm ? RobotNextStep.CONTINUE_DELIVERY : RobotNextStep.RETURN_TO_SHOP))
    const closed = await this.resolve(actor, defect, input.resolution, input.note ?? null, null)
    await this.audit.record(
      actor,
      'defect.closed',
      defect.robotId,
      `${input.resolution}${input.note ? `: ${input.note}` : ''} (${
        last ? next : `the robot stays defective: ${others.length} more open`
      })`,
    )
    if (last) await this.recovered(defect.robotId, next)
    await this.announce(closed)
    return closed
  }

  /**
   * Reopens a repair that did not hold: the same robot fails again, or the technician sees afterwards that the repair
   * was not the right one. The defect goes back to OPEN (any technician can take it) and the robot shows as defective
   * again everywhere. What was filled in at closing stays in the log; the reason for reopening goes in the note.
   * A defect whose robot was replaced cannot come back: that robot is out of service.
   */
  async reopen(actor: string, id: string, note?: string): Promise<Defect> {
    const defect = await this.findOne(id)
    if (OPEN_STATUSES.includes(this.getStatus(defect))) {
      throw new DomainException(409, 'defect_already_open', 'This defect is still open')
    }
    if (defect.replacementRobotId) {
      throw new DomainException(
        409,
        'defect_replaced',
        'This robot was replaced: there is nothing to reopen (report a defect on the new robot instead)',
      )
    }
    defect.reopenedAt = new Date()
    defect.reopenedBy = actor
    defect.previousResolvedAt = defect.resolvedAt
    defect.previousResolution = defect.resolution
    const was = `${defect.resolution ?? 'closed'}${defect.resolutionNote ? `: ${defect.resolutionNote}` : ''}`
    const reason = note?.trim() || null
    defect.resolution = null
    defect.resolutionNote = reason
    defect.resolvedAt = null
    defect.resolvedBy = null
    defect.replacementRobotId = null
    defect.assignedTo = null
    defect.assignedBy = null
    defect.assignedAt = null
    defect.claimedAt = null
    defect.onSiteAt = null
    defect.checklistDone = []
    await this.repository.save(defect)
    await this.audit.record(
      actor,
      'defect.reopened',
      defect.robotId,
      reason ? `${was} → ${reason}` : was,
    )
    await this.announce(defect)
    return defect
  }

  /** Replaces a defective robot: its key stops working, an available stock robot takes its place */
  async replace(actor: string, id: string, input: ReplaceRobotInput): Promise<ReplacedRobotResult> {
    const defect = await this.openOne(id)
    const cargoNext = await this.settleCargo(defect, input)
    const old = await this.robots.findById(defect.robotId)
    if (!old) throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    if (!input.code) {
      throw new DomainException(400, 'stock_robot_required', 'Select or scan an available stock robot')
    }
    const created = await this.robots.replaceWithStock(actor, old, input.code, input.name)
    // What the technician saw to be fine or not: it stays with the defect, for a colleague who reads it later
    defect.robotCheck = (input.items ?? []).map((item) => ({ text: item.text.trim(), ok: item.ok }))
    const replaced = await this.resolve(
      actor,
      defect,
      DefectResolution.REPLACED,
      input.note?.trim() ? input.note.trim() : null,
      created.robot.id,
    )
    await this.audit.record(
      actor,
      'defect.replaced',
      replaced.robotId,
      `${old.name} → ${created.robot.name} (${created.robot.serial})${input.note ? `: ${input.note}` : ''}${
        input.items?.length
          ? ` [${input.items.map((item) => `${item.ok ? '✔' : '✘'} ${item.text}`).join(', ')}]`
          : ''
      }`,
    )
    // The old robot is out of service: its other open defects have nothing left to be solved on
    for (const other of await this.otherOpenDefectsOf(defect)) {
      const done = await this.resolve(
        actor,
        other,
        DefectResolution.REPLACED,
        null,
        created.robot.id,
      )
      await this.audit.record(
        actor,
        'defect.replaced',
        other.robotId,
        `${old.name} → ${created.robot.name} (the same robot: replaced with defect ${defect.id})`,
      )
      await this.announce(done)
    }
    if (cargoNext) await this.recovered(defect.robotId, cargoNext)
    await this.announce(replaced)
    return { defect: replaced, robot: created.robot, apiKey: created.apiKey }
  }

  /** An administrator calls for a technician: all technicians that watch their dashboard hear it */
  async callTechnician(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    defect.callRequestedAt = new Date()
    defect.calledBy = actor
    await this.repository.save(defect)
    await this.audit.record(actor, 'defect.called', defect.robotId)
    await this.broadcast('CALL', defect, actor)
    await this.announce(defect)
    return defect
  }

  /** A technician asks a colleague or the administrator for help */
  async requestHelp(actor: string, id: string): Promise<Defect> {
    const defect = await this.openOne(id)
    defect.helpRequestedAt = new Date()
    await this.repository.save(defect)
    await this.audit.record(actor, 'defect.help', defect.robotId)
    await this.broadcast('HELP', defect, actor)
    await this.announce(defect)
    return defect
  }

  private async broadcast(kind: 'CALL' | 'HELP', defect: Defect, actor: string): Promise<void> {
    const robot = await this.robots.findById(defect.robotId, true)
    const company = await this.companies.findOne(defect.companyId, true).catch(() => null)
    const call: TechnicianCall = {
      kind,
      defectId: defect.id,
      robotName: robot?.name ?? defect.robotId,
      companyName: company?.name ?? '',
      summary: defect.summary,
      problemCode: problemCodeOf(defect),
      hasCargo: defect.condition?.hasCargo ?? false,
      requestedBy: actor,
      at: new Date(),
    }
    await this.pubSub.publish(TECHNICIAN_CALLED, { [TECHNICIAN_CALLED]: call })
  }

  /** Soft delete: only a resolved defect can go to the archive. It is kept and can be restored. */
  async remove(actor: string, id: string): Promise<Defect> {
    const defect = await this.findOne(id)
    const status = this.getStatus(defect)
    if (status !== DefectStatusType.CLOSED && status !== DefectStatusType.REPLACED) {
      throw new DomainException(
        409,
        'defect_not_resolved',
        'Only a resolved defect can be archived',
      )
    }
    defect.deletedBy = actor
    await this.repository.save(defect)
    await this.repository.softRemove(defect)
    await this.audit.record(actor, 'defect.archived', defect.robotId)
    return this.findOne(id, true)
  }

  async restore(actor: string, id: string): Promise<Defect> {
    const defect = await this.findOne(id, true)
    if (!defect.deletedAt) {
      throw new DomainException(409, 'not_archived', 'This defect is not archived')
    }
    defect.deletedBy = null
    await this.repository.save(defect)
    await this.repository.recover(defect)
    await this.audit.record(actor, 'defect.restored', defect.robotId)
    return this.findOne(id)
  }

  /** The archived defects (for the archive screen) */
  async archived(): Promise<Defect[]> {
    return this.repository.find({
      where: { deletedAt: { $ne: null } } as never,
      withDeleted: true,
    })
  }
}
