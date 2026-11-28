import { Inject, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { PubSub } from 'graphql-subscriptions'
import type { MongoRepository } from 'typeorm'
import { AuditService, yearRange } from '../audit/audit.service.js'
import { DomainException } from '../common/domain-exception.js'
import { PUB_SUB } from '../common/realtime/realtime.module.js'
import { anonymousLocation } from '../common/utils/anonymous.js'
import { toObjectId } from '../common/utils/mongo.util.js'
import { CompaniesService } from '../companies/companies.service.js'
import { DefectsService } from '../defects/defects.service.js'
import { Defect } from '../defects/entities/defect.entity.js'
import { DefectSeverity } from '../defects/enums/defect.enums.js'
import { RobotsService } from '../robots/robots.service.js'
import { CreateDossierInput, UpdateDossierInput } from './dto/dossier.inputs.js'
import { Dossier } from './entities/dossier.entity.js'
import { DossierEvent, DossierItem, type DossierItemInput } from './entities/dossier-parts.js'
import { DossierKind, DossierStatus, type DossierEventKind } from './enums/dossier.enums.js'

/** The text of the defect that is opened for a stolen robot, when the person gave none (the website always does) */
const DEFAULT_THEFT_SUMMARY = 'Robot stolen'

export const DOSSIER_CHANGED = 'dossierChanged'

export interface DossierFilter {
  status?: DossierStatus | null
  /** The robot, by its id (ours or the one of the platform) */
  robotId?: string | null
  defectId?: string | null
}

/** The lines as they are stored: a count of at least one, and a value or nothing */
function lines(items: readonly DossierItemInput[]): DossierItem[] {
  return items.map((item) => ({
    description: item.description,
    quantity: item.quantity ?? 1,
    value: item.value ?? null,
  }))
}

/** The name of a status as GraphQL says it (RECOVERED), which is what the website knows it by */
const statusName = (status: DossierStatus): string =>
  Object.entries(DossierStatus).find(([, value]) => value === status)?.[0] ?? status

const happened = (by: string, kind: DossierEventKind, note: string | null = null): DossierEvent => ({
  at: new Date(),
  by,
  kind,
  note,
})

/**
 * The dossier of a theft or a loss (issue #2 of the customer): made in one go from a robot, with what the platform knows
 * already (what was aboard, where the robot was last heard), changed afterwards by the person who handles it. Replacing a
 * stolen robot goes through the defect that belongs to the dossier, so it is the same easy flow as for any other robot.
 */
@Injectable()
export class DossiersService {
  constructor(
    @InjectRepository(Dossier) private readonly repository: MongoRepository<Dossier>,
    @InjectRepository(Defect) private readonly defects: MongoRepository<Defect>,
    private readonly robots: RobotsService,
    private readonly companies: CompaniesService,
    private readonly defectService: DefectsService,
    private readonly audit: AuditService,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
  ) {}

  /** The dossiers, newest first */
  async findAll(filter: DossierFilter = {}): Promise<Dossier[]> {
    const where: Record<string, unknown> = {}
    if (filter.status) where.status = filter.status
    if (filter.defectId) where.defectId = filter.defectId
    if (filter.robotId) {
      const robot = await this.robots.findById(filter.robotId, true)
      where.robotId = robot?.platformId ?? filter.robotId
    }
    return this.repository.find({ where: where as never, order: { createdAt: 'DESC' } })
  }

  async findOne(id: string): Promise<Dossier> {
    const dossier = await this.repository.findOne({ where: { _id: toObjectId(id) } })
    if (!dossier) throw new DomainException(404, 'dossier_not_found', 'This dossier does not exist')
    return dossier
  }

  /** DOS-2026-0007: the number of the dossier in its year (the next free one) */
  private async nextReference(now: Date): Promise<string> {
    const year = now.getUTCFullYear()
    const { from, to } = yearRange(year)
    let count = await this.repository.count({ createdAt: { $gte: from, $lt: to } } as never)
    for (;;) {
      count += 1
      const reference = `DOS-${year}-${String(count).padStart(4, '0')}`
      if (!(await this.repository.findOne({ where: { reference } }))) return reference
    }
  }

  async create(actor: string, robotId: string, input: CreateDossierInput): Promise<Dossier> {
    const robot = await this.robots.findById(robotId, true)
    if (!robot) throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    if (!robot.platformId || !robot.companyId) {
      throw new DomainException(409, 'robot_not_at_company', 'This robot is not at a company')
    }
    const company = await this.companies.findOne(robot.companyId, true).catch(() => null)
    const model = await this.robots.model(robot.modelId)
    // What the platform last heard from the robot: what was aboard, and where it was
    const condition = (await this.robots.conditionsOf([robot])).get(robot.id) ?? null

    // Validate the point shown in the form before opening a theft defect.
    const reportedPoint = condition?.location ?? anonymousLocation(robot.location)
    if (input.locationConfirmed && (
      !input.confirmedPoint ||
      reportedPoint?.geometry.coordinates[0] !== input.confirmedPoint.coordinates[0] ||
      reportedPoint?.geometry.coordinates[1] !== input.confirmedPoint.coordinates[1]
    )) {
      throw new DomainException(409, 'incident_location_changed', 'The robot position changed. Review the latest position before confirming.')
    }

    // Replacing a stolen robot goes through a defect: the one that is open already, or one that is opened now
    let defect = await this.defects.findOne({
      where: { robotId: robot.platformId, resolvedAt: null, replacementRobotId: null },
    })
    if (!defect && input.kind === DossierKind.THEFT) {
      defect = await this.defectService.report(actor, robot.id, {
        summary: input.summary ?? DEFAULT_THEFT_SUMMARY,
        severity: DefectSeverity.HIGH,
      })
    }

    const aboard =
      condition?.hasCargo === true
        ? [{ description: condition.cargoSummary ?? 'Lading aan boord', quantity: 1, value: null }]
        : []
    const now = new Date()
    const reference = await this.nextReference(now)
    const saved = await this.repository.save(
      this.repository.create({
        reference,
        kind: input.kind,
        status: DossierStatus.OPEN,
        robotId: robot.platformId,
        companyId: robot.companyId,
        robotName: robot.name,
        robotSerial: robot.serial,
        modelName: model?.name ?? null,
        companyName: company?.name ?? '',
        lastSeenAt: condition?.lastSeenAt ? new Date(condition.lastSeenAt) : robot.lastSeenAt ?? null,
        defectId: defect?.id ?? null,
        occurredAt: input.occurredAt ?? now,
        place: input.place || null,
        // Every robot has a GPS: where it was when this was reported (what the platform last heard), else the last place it
        // sent, else where it was when its defect was reported
        location: reportedPoint ?? defect?.location ?? null,
        locationConfirmed: input.locationConfirmed ?? null,
        description: input.description ?? '',
        items: input.items ? lines(input.items) : aboard,
        outcomeNote: '',
        policeReference: input.policeReference || null,
        history: [happened(actor, 'created')],
        reportedBy: actor,
      }),
    )
    await this.audit.record(actor, 'dossier.created', robot.platformId, `${reference} (${input.kind})`)
    await this.pubSub.publish(DOSSIER_CHANGED, { [DOSSIER_CHANGED]: saved.id })
    return saved
  }

  async update(actor: string, id: string, input: UpdateDossierInput): Promise<Dossier> {
    const dossier = await this.findOne(id)
    const revision = dossier.version
    const conflict = () => new DomainException(409, 'dossier_changed', 'The dossier was updated since you opened it')
    if (input.expectedVersion != null && input.expectedVersion !== revision) throw conflict()
    let changed = false
    const events: DossierEvent[] = []

    if (input.occurredAt !== undefined && input.occurredAt.getTime() !== dossier.occurredAt.getTime()) {
      dossier.occurredAt = input.occurredAt
      changed = true
    }
    if (input.description !== undefined && input.description !== dossier.description) {
      dossier.description = input.description
      changed = true
    }
    if (input.items !== undefined) {
      const next = lines(input.items)
      if (JSON.stringify(next) !== JSON.stringify(dossier.items)) {
        dossier.items = next
        changed = true
      }
    }
    if (input.place !== undefined && (input.place || null) !== dossier.place) {
      dossier.place = input.place || null
      changed = true
    }
    if (input.outcomeNote !== undefined && input.outcomeNote !== dossier.outcomeNote) {
      dossier.outcomeNote = input.outcomeNote
      changed = true
    }
    if (input.policeReference !== undefined && (input.policeReference || null) !== dossier.policeReference) {
      dossier.policeReference = input.policeReference || null
      changed = true
    }
    if (input.status !== undefined && input.status !== dossier.status) {
      dossier.status = input.status
      events.push(happened(actor, 'status', statusName(input.status)))
      changed = true
    }
    if (!changed) return dossier
    // A change of the status says so in the history; any other change is "updated" (once, not per field)
    if (events.length === 0) events.push(happened(actor, 'updated'))
    dossier.history = [...dossier.history, ...events]
    const updatedAt = new Date()
    const updated = await this.repository.updateOne(
      { _id: toObjectId(id), revision: dossier.revision ?? null },
      {
        $set: {
          occurredAt: dossier.occurredAt,
          description: dossier.description,
          items: dossier.items,
          place: dossier.place,
          outcomeNote: dossier.outcomeNote,
          policeReference: dossier.policeReference,
          status: dossier.status,
          history: dossier.history,
          revision: revision + 1,
          updatedAt,
        },
      },
    )
    if (updated.matchedCount === 0) throw conflict()
    dossier.revision = revision + 1
    dossier.updatedAt = updatedAt
    await this.audit.record(actor, 'dossier.updated', dossier.robotId, dossier.reference)
    await this.pubSub.publish(DOSSIER_CHANGED, { [DOSSIER_CHANGED]: dossier.id })
    return dossier
  }
}
