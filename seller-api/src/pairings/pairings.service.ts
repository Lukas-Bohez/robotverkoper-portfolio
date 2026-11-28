import { Inject, Injectable } from '@nestjs/common'
import type { PubSub } from 'graphql-subscriptions'
import { AuditService } from '../audit/audit.service.js'
import { DomainException } from '../common/domain-exception.js'
import { PUB_SUB } from '../common/realtime/realtime.module.js'
import { APP_CONFIG, type AppConfig } from '../config/app-config.js'
import { CompaniesService } from '../companies/companies.service.js'
import type { Defect } from '../defects/entities/defect.entity.js'
import { problemCodeOf } from '../defects/problem-code.js'
import { RobotStatus } from '../robots/enums/robot-status.enum.js'
import { RobotsService } from '../robots/robots.service.js'
import { PairingBook, type WaitingPairing } from './pairing-book.js'
import {
  PairingStatus,
  type PairingCollection,
  type PairingTicket,
  type SimulatorCompany,
  type SimulatorConnection,
} from './pairing.models.js'

export const WAITING_PAIRINGS_CHANGED = 'waitingPairingsChanged'

@Injectable()
export class PairingsService {
  private readonly book = new PairingBook()

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly robots: RobotsService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
  ) {}

  /** Realtime: the seller's screen sees a simulator appear or disappear without asking */
  private async announce(): Promise<void> {
    await this.pubSub.publish(WAITING_PAIRINGS_CHANGED, {
      [WAITING_PAIRINGS_CHANGED]: this.book.waiting(),
    })
  }

  waiting(): WaitingPairing[] {
    return this.book.waiting()
  }

  private requireThisComputer(fromThisComputer: boolean): void {
    if (!fromThisComputer) {
      throw new DomainException(
        403,
        'forbidden',
        'Only a simulator on the computer of this API can pick a robot by itself',
      )
    }
  }

  /**
   * Every company with its robots, for the simulator on this computer to choose from. The robots of a
   * company are the ones that exist at the platform (not the warehouse ones, which have no key at all).
   */
  async fleetForSimulator(fromThisComputer: boolean): Promise<SimulatorCompany[]> {
    this.requireThisComputer(fromThisComputer)
    const { items } = await this.companies.findAll()
    const result: SimulatorCompany[] = []
    for (const company of items) {
      const { items: robots } = await this.robots.robotsOfCompany(company.id)
      // The simulator shows the robot exactly as the app shows it: a robot with an open defect is defective
      const defects = await this.robots.openDefectsOf(company.id)
      // ... and at the place the app shows: what the platform last heard, else where we last saw it
      const conditions = await this.robots.conditionsOf(robots)
      result.push({
        id: company.id,
        name: company.name,
        subdomain: company.subdomain,
        robots: robots
          .filter((robot) => robot.platformId)
          .map((robot) => {
            const place = conditions.get(robot.id)?.location ?? robot.location
            return {
              id: robot.id,
              name: robot.name,
              serial: robot.serial,
              kind: robot.model?.kind ?? 'FOOD',
              online: robot.online,
              battery: robot.battery,
              status: robot.status,
              openDefectId: robot.openDefectId,
              defect: defects.get(robot.platformId ?? '')?.summary ?? null,
              defectCode: problemCodeOf(defects.get(robot.platformId ?? '')),
              address: place?.address ?? null,
              lat: place?.geometry?.coordinates?.[1] ?? null,
              lng: place?.geometry?.coordinates?.[0] ?? null,
            }
          }),
      })
    }
    return result
  }

  /** The simulator on this computer becomes this robot: it gets a new key (the old one stops working) */
  async connectSimulator(fromThisComputer: boolean, robotId: string): Promise<SimulatorConnection> {
    this.requireThisComputer(fromThisComputer)
    const { robot, apiKey } = await this.robots.reissueKey(robotId)
    await this.audit.record(
      'simulator',
      'robot.key-reissued',
      robot.id,
      `${robot.name}, key ${robot.apiKeyPrefix}…`,
    )
    return { apiKey, robotName: robot.name, platformUrl: this.config.robotApiUrl }
  }

  /**
   * The simulator holds the key of a robot. When that robot was replaced, it gets the key of the replacement (a new
   * key, as with `connectSimulator`), so it carries on as the new robot. Null while nothing replaced its robot.
   */
  async replacementFor(
    fromThisComputer: boolean,
    keyPrefix: string,
  ): Promise<SimulatorConnection | null> {
    this.requireThisComputer(fromThisComputer)
    const next = await this.robots.successorOfKey(keyPrefix)
    return next ? this.connectSimulator(fromThisComputer, next.id) : null
  }

  /** A simulator announces itself and waits for the key of a robot */
  async create(device: string, loopback: boolean): Promise<PairingTicket> {
    const ticket = this.book.create(device, loopback)
    await this.announce()
    return ticket
  }

  collect(id: string, secret: string): PairingCollection {
    const result = this.book.collect(id, secret)
    if (result.status === 'waiting') return { status: PairingStatus.WAITING }
    return {
      status: PairingStatus.DELIVERED,
      apiKey: result.apiKey,
      robotName: result.robotName,
      platformUrl: result.platformUrl,
      // So the simulator starts exactly as the app shows this robot
      robotStatus: (result.robotStatus as RobotStatus | null) ?? null,
      defect: result.defect ?? null,
      lat: result.lat ?? null,
      lng: result.lng ?? null,
    }
  }

  async cancel(id: string, secret: string): Promise<void> {
    this.book.cancel(id, secret)
    await this.announce()
  }

  /**
   * Gives the key of a robot to a waiting simulator. Only the key of a robot we know is accepted (its first
   * characters must match what we stored), and nothing of it is written down here.
   */
  async deliver(actor: string, pairingId: string, robotId: string, apiKey: string): Promise<void> {
    const robot = await this.robots.findById(robotId)
    if (!robot?.apiKeyPrefix) {
      throw new DomainException(404, 'robot_not_found', 'This robot does not exist')
    }
    if (apiKey.slice(0, robot.apiKeyPrefix.length) !== robot.apiKeyPrefix) {
      throw new DomainException(400, 'key_mismatch', 'This key does not belong to this robot')
    }
    // The simulator starts exactly like the app: a robot with an open defect starts defective, where it
    // stands, so a demonstration does not show a healthy robot that the app calls broken.
    const view = await this.robots.viewOf(robot)
    const defects = robot.companyId
      ? await this.robots.openDefectsOf(robot.companyId)
      : new Map<string, Defect>()
    const place =
      (await this.robots.conditionsOf([robot])).get(robot.id)?.location ?? robot.location
    const pairing = this.book.deliver(pairingId, {
      apiKey,
      robotName: robot.name,
      platformUrl: this.config.robotApiUrl,
      robotStatus: view.status,
      defect: defects.get(robot.platformId ?? '')?.summary ?? null,
      defectCode: problemCodeOf(defects.get(robot.platformId ?? '')),
      lat: place?.geometry?.coordinates?.[1] ?? null,
      lng: place?.geometry?.coordinates?.[0] ?? null,
    })
    await this.audit.record(
      actor,
      'robot.key-sent',
      robot.id,
      `${robot.name} → ${pairing.device} (${pairing.code}), key ${robot.apiKeyPrefix}…`,
    )
    await this.announce()
  }
}
