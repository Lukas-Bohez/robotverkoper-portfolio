import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { ObjectId } from 'mongodb'
import type { MongoRepository } from 'typeorm'
import { AuditService } from '../audit/audit.service.js'
import { CompaniesService } from '../companies/companies.service.js'
import { DomainException, isPlatformUnavailable } from '../common/domain-exception.js'
import { PlatformSource } from '../common/graphql/platform-source.js'
import { anonymousAddress, anonymousCargo, anonymousLocation } from '../common/utils/anonymous.js'
import { Defect } from '../defects/entities/defect.entity.js'
import { RobotCondition } from '../entities/robot-condition.entity.js'
import { LidState } from '../enums/lid-state.enum.js'
import {
  PlatformGateway,
  type PlatformCondition,
  type RegisteredRobot,
  type RobotLive,
} from '../platform/platform.gateway.js'
import type { CreateRobotInput } from './dto/create-robot.input.js'
import { RobotModel } from './entities/robot-model.entity.js'
import { CreatedRobot, Robot, RobotList } from './entities/robot.entity.js'
import { RobotStatus } from './enums/robot-status.enum.js'
import { nextSerial, parseRobotCode } from './robot-serial.js'

@Injectable()
export class RobotsService {
  private readonly replacing = new Set<string>()

  constructor(
    @InjectRepository(Robot) private readonly repository: MongoRepository<Robot>,
    @InjectRepository(RobotModel)
    private readonly models: MongoRepository<RobotModel>,
    @InjectRepository(Defect) private readonly defects: MongoRepository<Defect>,
    private readonly companies: CompaniesService,
    private readonly platform: PlatformGateway,
    private readonly audit: AuditService,
  ) {}

  // ---- the catalogue of what we build ----

  async listModels(): Promise<RobotModel[]> {
    return (await this.models.find()).sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    )
  }

  async model(key: string): Promise<RobotModel | null> {
    return this.models.findOneBy({ key })
  }

  /** Puts the models of the catalogue in the database (and keeps them up to date) */
  async upsertModels(
    models: Pick<RobotModel, 'key' | 'name' | 'kind' | 'description'>[],
  ): Promise<void> {
    for (const model of models) {
      await this.models.updateOne({ key: model.key }, { $set: { ...model } }, { upsert: true })
    }
  }

  // ---- robots ----

  async countAll(): Promise<number> {
    return this.repository.count({ deletedAt: null })
  }

  /** A robot that is not replaced, by the id of the platform or by our own id (a robot in the warehouse) */
  async findById(id: string, withDeleted = false): Promise<Robot | null> {
    let robot = await this.repository.findOne({
      where: { platformId: id },
      withDeleted,
    })
    if (!robot && ObjectId.isValid(id)) {
      robot = await this.repository.findOne({
        where: { _id: new ObjectId(id) },
        withDeleted,
      })
    }
    return robot && !robot.retiredAt ? robot : null
  }

  /** A robot by the number on its QR code (see robot-serial.ts) */
  async findBySerial(serial: string, withDeleted = false): Promise<Robot | null> {
    return this.repository.findOne({ where: { serial }, withDeleted })
  }

  /** What a scanner reads: the robot behind a QR code, or null when we do not know that number */
  async findByCode(code: string): Promise<Robot | null> {
    return this.findBySerial(parseRobotCode(code))
  }

  /** The robots in the warehouse: built, but not at a company yet */
  async stock(): Promise<Robot[]> {
    return this.repository.find({ where: { companyId: null, platformId: null, retiredAt: null } })
  }

  async robotsOfCompany(companyId: string, withDeleted = false): Promise<RobotList> {
    await this.companies.findOne(companyId, true)
    const rows = (
      await this.repository.find({ where: { companyId, retiredAt: null }, withDeleted })
    ).sort(
      (a, b) =>
        (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
        a.name.localeCompare(b.name),
    )
    const { live, source } = await this.liveState(rows)
    const openDefects = await this.openDefectsByRobot(companyId)
    const models = new Map((await this.models.find()).map((model) => [model.key, model]))
    return {
      items: rows.map((row) =>
        this.view(
          row,
          live.get(row.platformId ?? '') ?? null,
          models.get(row.modelId) ?? null,
          (openDefects.get(row.platformId ?? '') ?? []).map((defect) => String(defect._id)),
        ),
      ),
      source,
    }
  }

  /**
   * The robot that took the place of the robot with this key prefix, also after several replacements in a row. Null
   * while that robot is still in service, or when it left service in another way than being replaced.
   */
  async successorOfKey(keyPrefix: string): Promise<Robot | null> {
    let current = await this.repository.findOne({ where: { apiKeyPrefix: keyPrefix } })
    for (let hops = 0; current?.retiredAt && hops < 10; hops++) {
      const defect = await this.defects.findOne({
        where: { robotId: current.id, replacementRobotId: { $ne: null } } as never,
      })
      if (!defect?.replacementRobotId) return null
      current = await this.repository.findOne({ where: { platformId: defect.replacementRobotId } })
    }
    return current && !current.retiredAt && current.apiKeyPrefix !== keyPrefix ? current : null
  }

  /** The open defects of a company per robot (the platform id of the robot), the oldest first */
  async openDefectsByRobot(companyId: string): Promise<Map<string, Defect[]>> {
    const open = await this.defects.find({
      where: { companyId, resolvedAt: null, replacementRobotId: null },
    })
    open.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
    const byRobot = new Map<string, Defect[]>()
    for (const defect of open) byRobot.set(defect.robotId, [...(byRobot.get(defect.robotId) ?? []), defect])
    return byRobot
  }

  /** The oldest open defect of each robot of a company, keyed by the platform id of the robot */
  async openDefectsOf(companyId: string): Promise<Map<string, Defect>> {
    const byRobot = await this.openDefectsByRobot(companyId)
    return new Map([...byRobot].map(([robotId, list]) => [robotId, list[0]!]))
  }

  /** The ids of the open defects of these robots (platform ids), the oldest first: one question for a whole list */
  async openDefectIdsOf(platformIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>()
    if (platformIds.length === 0) return result
    const open = await this.defects.find({
      where: { robotId: { $in: platformIds }, resolvedAt: null, replacementRobotId: null } as never,
    })
    open.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
    for (const defect of open) {
      result.set(defect.robotId, [...(result.get(defect.robotId) ?? []), String(defect._id)])
    }
    return result
  }

  /** What the platform says right now; when it does not answer, what we knew last */
  private async liveState(
    rows: Robot[],
  ): Promise<{ live: Map<string, RobotLive>; source: PlatformSource }> {
    const live = new Map<string, RobotLive>()
    const ids = rows.flatMap((row) => (row.platformId ? [row.platformId] : []))
    if (ids.length === 0) return { live, source: PlatformSource.PLATFORM }
    try {
      for (const item of await this.platform.robotsLive(ids)) {
        live.set(item.id, item)
        const lastSeenAt = item.lastSeenAt === undefined
          ? {}
          : { lastSeenAt: item.lastSeenAt ? new Date(item.lastSeenAt) : null }
        await this.repository.updateOne(
          { platformId: item.id },
          { $set: { online: item.online, battery: item.battery, ...lastSeenAt } },
        )
      }
      return { live, source: PlatformSource.PLATFORM }
    } catch (error) {
      if (!isPlatformUnavailable(error)) throw error
      return { live, source: PlatformSource.CACHE }
    }
  }

  view(
    row: Robot,
    live: RobotLive | null,
    model: RobotModel | null,
    openDefectIds: string[],
  ): Robot {
    const online = live ? live.online : row.online
    const battery = live ? live.battery : row.battery
    let status: RobotStatus
    if (row.deletedAt) status = RobotStatus.OUT_OF_SERVICE
    else if (row.companyId === null) status = RobotStatus.STOCK
    else if (openDefectIds.length > 0) status = RobotStatus.DEFECT
    else if (online === null || online === undefined) status = RobotStatus.UNKNOWN
    else status = online ? RobotStatus.ONLINE : RobotStatus.OFFLINE
    return Object.assign(row, {
      location: anonymousLocation(row.location),
      online: online ?? null,
      battery: battery ?? null,
      lastSeenAt: live?.lastSeenAt === undefined
        ? row.lastSeenAt ?? null
        : live.lastSeenAt ? new Date(live.lastSeenAt) : null,
      model,
      status,
      openDefectId: openDefectIds[0] ?? null,
      openDefectIds,
    })
  }

  /**
   * The condition of robots (tilt, cargo, lid, temperature, location), keyed by the robot id. It is what the
   * platform last heard from the robot; a platform that does not know it, or does not answer, gives an empty map.
   */
  async conditionsOf(robots: Robot[]): Promise<Map<string, RobotCondition>> {
    const result = new Map<string, RobotCondition>()
    const ids = robots.flatMap((robot) => (robot.platformId ? [robot.platformId] : []))
    if (ids.length === 0 || !this.platform.robotConditions) return result
    let found: PlatformCondition[]
    try {
      found = await this.platform.robotConditions(ids)
    } catch (error) {
      if (!isPlatformUnavailable(error)) throw error
      return result
    }
    const byId = new Map(found.map((item) => [item.id, item]))
    for (const robot of robots) {
      const condition = robot.platformId ? byId.get(robot.platformId) : undefined
      if (condition) result.set(robot.id, this.condition(robot, condition))
    }
    return result
  }

  private condition(robot: Robot, platform: PlatformCondition): RobotCondition {
    return {
      tilted: platform.tilted,
      tiltDegrees: platform.tiltDegrees,
      hasCargo: platform.hasCargo,
      // Need to know: that there is cargo and which order, not what or for whom
      cargoSummary: anonymousCargo(platform.cargoSummary, platform.hasCargo),
      cargoSince: platform.cargoSince,
      compartmentTemp: platform.compartmentTemp,
      lid: (platform.lid as LidState) ?? LidState.LOCKED,
      battery: platform.battery === undefined ? robot.battery ?? null : platform.battery,
      online: platform.online ?? robot.online ?? null,
      lastSeenAt: platform.lastSeenAt === undefined ? robot.lastSeenAt?.toISOString() ?? null : platform.lastSeenAt,
      errorCode: platform.errorCode,
      errorText: platform.errorText,
      location: platform.location
        ? {
            country: platform.location.country,
            address: anonymousAddress(platform.location.address),
            geometry: {
              type: 'Point',
              coordinates: [platform.location.longitude, platform.location.latitude],
            },
          }
        : anonymousLocation(robot.location),
      capturedAt: new Date().toISOString(),
    }
  }

  /** Makes a robot and hands out its key. The key is shown once: only its first characters are kept. */
  async create(
    actor: string,
    companyId: string,
    input: CreateRobotInput,
    options: { serial?: string } = {},
  ): Promise<CreatedRobot> {
    await this.companies.findOne(companyId)
    const model = await this.model(input.modelId)
    if (!model) {
      throw new DomainException(404, 'model_not_found', 'This robot model does not exist')
    }
    // The client wants one kind of food robot: insulated, so no warm, cold or neutral to choose from
    const registered = await this.platform.registerRobot({
      companyId,
      modelKind: model.kind,
      name: input.name,
    })
    let saved: Robot
    try {
      saved = await this.repository.save(
        this.repository.create({
          platformId: registered.id,
          companyId,
          modelId: model.key,
          name: input.name,
          serial: options.serial ?? (await this.newSerial()),
          apiKeyPrefix: registered.apiKeyPrefix,
          createdBy: actor,
          retiredAt: null,
          online: null,
          battery: null,
          lastSeenAt: null,
          location: null,
        }),
      )
    } catch (error) {
      // No record here: the key must not stay valid for a robot nobody knows
      await this.platform.retireRobot(registered.id).catch(() => undefined)
      throw error
    }
    await this.audit.record(
      actor,
      'robot.created',
      registered.id,
      `${input.name}, ${model.name}, key ${registered.apiKeyPrefix}…`,
    )
    return { robot: this.view(saved, null, model, []), apiKey: registered.apiKey }
  }

  /**
   * A new key for a robot of a company, for the simulator on this computer: the old key stops working. A robot
   * that the platform does not know (the platform lost its state, or was never told) is made there again first,
   * so that it can work: it gets a new platform id, and its defects follow it.
   */
  async reissueKey(robotId: string): Promise<{ robot: Robot; apiKey: string }> {
    const robot = await this.findById(robotId)
    if (!robot?.platformId || !robot.companyId) {
      throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    }
    let issued: RegisteredRobot
    try {
      issued = await this.platform.reissueRobotKey(robot.platformId)
    } catch (error) {
      if (!(error instanceof DomainException && error.code === 'robot_not_found')) throw error
      const model = await this.requireModel(robot.modelId)
      issued = await this.platform.registerRobot({
        companyId: robot.companyId,
        modelKind: model.kind,
        name: robot.name,
      })
      await this.defects.updateMany({ robotId: robot.platformId }, { $set: { robotId: issued.id } })
      await this.audit.record(
        'simulator',
        'robot.recreated-at-platform',
        issued.id,
        `${robot.name}: the platform did not know ${robot.platformId}`,
      )
      robot.platformId = issued.id
    }
    robot.apiKeyPrefix = issued.apiKeyPrefix
    await this.repository.save(robot)
    return { robot, apiKey: issued.apiKey }
  }

  /** The next serial number (one more than the highest in use, also by archived robots) */
  /** Every robot that works at a company (not the warehouse, not retired) */
  async atCompanies(): Promise<Robot[]> {
    const rows = await this.repository.find({ where: { retiredAt: null } })
    return rows.filter((robot) => robot.platformId && robot.companyId)
  }

  async newSerial(): Promise<string> {
    const all = await this.repository.find({ withDeleted: true })
    return nextSerial(all.map((robot) => robot.serial))
  }

  /** Puts a robot in the warehouse: built and labelled, waiting to be scanned by a technician (seed and tests) */
  async addToStock(
    actor: string,
    input: { name: string; modelId: string; serial?: string },
  ): Promise<Robot> {
    const model = await this.model(input.modelId)
    if (!model) {
      throw new DomainException(404, 'model_not_found', 'This robot model does not exist')
    }
    const serial = input.serial ?? (await this.newSerial())
    if (await this.findBySerial(serial, true)) {
      throw new DomainException(409, 'serial_taken', `The number ${serial} is in use`)
    }
    const saved = await this.repository.save(
      this.repository.create({
        platformId: null,
        companyId: null,
        modelId: model.key,
        name: input.name,
        serial,
        apiKeyPrefix: null,
        createdBy: actor,
        retiredAt: null,
        online: null,
        battery: 100,
        lastSeenAt: null,
        location: null,
      }),
    )
    await this.audit.record(actor, 'robot.stocked', serial, `${input.name}, ${model.name}`)
    return saved
  }

  /**
   * The replacement with the QR codes: the technician scanned a robot of the warehouse (`serial`). That robot
   * takes the place of the defective one: same company, same name, a new key. It must be in the warehouse and
   * of the same kind (a food robot is not replaced by a parcel robot).
   */
  async replaceWithStock(
    actor: string,
    old: Robot,
    code: string,
    name?: string,
  ): Promise<CreatedRobot> {
    const serial = parseRobotCode(code)
    if (this.replacing.has(serial) || this.replacing.has(old.serial)) {
      throw new DomainException(409, 'robot_not_in_stock', 'A replacement is already in progress for this robot')
    }
    this.replacing.add(serial)
    this.replacing.add(old.serial)
    try {
      return await this.swapStockRobot(actor, old, serial, name ?? old.name)
    } finally {
      this.replacing.delete(serial)
      this.replacing.delete(old.serial)
    }
  }

  private async swapStockRobot(
    actor: string,
    old: Robot,
    serial: string,
    newName: string,
  ): Promise<CreatedRobot> {
    const current = await this.findById(old.id)
    if (!current) {
      throw new DomainException(404, 'robot_not_found', 'The old robot has already been replaced')
    }
    const stock = await this.findBySerial(serial)
    if (!stock) {
      throw new DomainException(404, 'robot_not_found', 'We do not know this robot')
    }
    if (stock.companyId !== null || stock.platformId !== null || stock.retiredAt) {
      // Say what is the matter: a robot you just made for a company is not in the warehouse, it is already a company's
      throw new DomainException(
        409,
        'robot_not_in_stock',
        stock.companyId !== null
          ? 'This robot already belongs to a company, so it is not in the warehouse. Select another robot from stock.'
          : 'This robot is already registered at the platform, so it is not in the warehouse. Select another robot from stock.',
      )
    }
    const model = await this.requireModel(stock.modelId)
    const oldModel = await this.requireModel(old.modelId)
    if (model.kind !== oldModel.kind) {
      throw new DomainException(
        409,
        'model_mismatch',
        `The new robot is a ${model.kind} robot and the old one is a ${oldModel.kind} robot: a replacement has to be the same kind`,
      )
    }
    await this.platform.retireRobot(old.platformId!)
    const registered = await this.platform.registerRobot({
      companyId: old.companyId!,
      modelKind: model.kind,
      name: newName,
    })
    stock.platformId = registered.id
    stock.companyId = old.companyId
    stock.name = newName
    stock.apiKeyPrefix = registered.apiKeyPrefix
    stock.location = old.location
    const saved = await this.repository.save(stock)
    await this.retire(old)
    await this.audit.record(
      actor,
      'robot.replaced',
      old.platformId,
      `${old.name} → ${stock.serial}, key ${registered.apiKeyPrefix}…`,
    )
    return { robot: this.view(saved, null, model, []), apiKey: registered.apiKey }
  }

  private async requireModel(key: string): Promise<RobotModel> {
    const model = await this.model(key)
    if (!model) {
      throw new DomainException(404, 'model_not_found', 'This robot model does not exist')
    }
    return model
  }

  /** The replaced robot is gone from the lists (it is kept for history) */
  private async retire(old: Robot): Promise<void> {
    await this.repository.updateOne(
      { _id: old._id as never, retiredAt: null },
      { $set: { retiredAt: new Date() } },
    )
  }

  /** Puts a robot out of service (soft delete): its key stops working. A robot with an open defect cannot. */
  async remove(actor: string, id: string): Promise<Robot> {
    const robot = await this.findById(id)
    if (!robot) {
      throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    }
    if (robot.platformId) {
      const open = await this.defects.count({
        robotId: robot.platformId,
        resolvedAt: null,
        replacementRobotId: null,
        deletedAt: null,
      })
      if (open > 0) {
        throw new DomainException(
          409,
          'robot_has_defect',
          'Close or replace the open defect of this robot first',
        )
      }
      await this.platform.retireRobot(robot.platformId)
    }
    robot.deletedBy = actor
    await this.repository.save(robot)
    await this.repository.softRemove(robot)
    await this.audit.record(actor, 'robot.archived', robot.platformId ?? robot.serial, robot.name)
    return this.viewOf((await this.findById(id, true))!)
  }

  async restore(actor: string, id: string): Promise<Robot> {
    const robot = await this.findById(id, true)
    if (!robot) {
      throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    }
    if (!robot.deletedAt) {
      throw new DomainException(409, 'not_archived', 'This robot is not out of service')
    }
    if (robot.platformId) await this.platform.reinstateRobot(robot.platformId)
    robot.deletedBy = null
    await this.repository.save(robot)
    await this.repository.recover(robot)
    await this.audit.record(actor, 'robot.restored', robot.platformId ?? robot.serial, robot.name)
    return this.viewOf((await this.findById(id))!)
  }

  /** The robots that are out of service (for the archive screen) */
  async archived(): Promise<Robot[]> {
    return this.repository.find({
      where: { deletedAt: { $ne: null } } as never,
      withDeleted: true,
    })
  }

  /** A robot with its model and status filled in (for an answer that is not a list) */
  async viewOf(robot: Robot): Promise<Robot> {
    const model = await this.model(robot.modelId)
    const open = robot.platformId
      ? ((await this.openDefectIdsOf([robot.platformId])).get(robot.platformId) ?? [])
      : []
    // Ask the platform for this robot too: without it the page of one robot kept showing the online state that
    // was stored the last time a list of robots was loaded, so a robot that came back online stayed offline
    const { live } = await this.liveState([robot])
    return this.view(robot, live.get(robot.platformId ?? '') ?? null, model, open)
  }
}
