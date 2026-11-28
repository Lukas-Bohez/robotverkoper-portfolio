import { ID, Parent, ResolveField, Resolver } from '@nestjs/graphql'
import { RobotCondition } from '../entities/robot-condition.entity.js'
import { RobotModel } from './entities/robot-model.entity.js'
import { Robot } from './entities/robot.entity.js'
import { RobotStatus } from './enums/robot-status.enum.js'
import { qrPayload } from './robot-serial.js'
import { RobotConditionsLoader, RobotModelsLoader, RobotOpenDefectsLoader } from './robots.loaders.js'

/**
 * The fields of a robot that are worked out when asked. A robot that the robot list built already carries them;
 * a robot that comes from elsewhere (the robot of a defect) gets them here, with DataLoaders.
 */
@Resolver(() => Robot)
export class RobotFieldsResolver {
  constructor(
    private readonly models: RobotModelsLoader,
    private readonly conditions: RobotConditionsLoader,
    private readonly openDefects: RobotOpenDefectsLoader,
  ) {}

  @ResolveField(() => RobotModel, { nullable: true })
  model(@Parent() robot: Robot): Promise<RobotModel | null> | RobotModel | null {
    return robot.model !== undefined ? robot.model : this.models.load(robot.modelId)
  }

  @ResolveField(() => RobotStatus)
  status(@Parent() robot: Robot): RobotStatus {
    if (robot.status) return robot.status
    if (robot.deletedAt) return RobotStatus.OUT_OF_SERVICE
    if (robot.companyId === null) return RobotStatus.STOCK
    if (robot.online === null || robot.online === undefined) return RobotStatus.UNKNOWN
    return robot.online ? RobotStatus.ONLINE : RobotStatus.OFFLINE
  }

  @ResolveField(() => ID, {
    nullable: true,
    description: 'The oldest open defect of the robot (see openDefectIds for all of them)',
  })
  async openDefectId(@Parent() robot: Robot): Promise<string | null> {
    if (robot.openDefectId !== undefined) return robot.openDefectId
    return (await this.openDefects.load(robot))[0] ?? null
  }

  @ResolveField(() => [ID], {
    description:
      'Every defect of the robot that is not solved yet, the oldest first. The robot is defective as long as there is one: each defect is closed on its own.',
  })
  openDefectIds(@Parent() robot: Robot): Promise<string[]> | string[] {
    return robot.openDefectIds !== undefined ? robot.openDefectIds : this.openDefects.load(robot)
  }

  @ResolveField(() => RobotCondition, {
    nullable: true,
    description:
      'What the platform last heard: tilt, cargo, lid, temperature, location. Null when it does not know.',
  })
  condition(@Parent() robot: Robot): Promise<RobotCondition | null> {
    return this.conditions.load(robot)
  }

  @ResolveField(() => String, { description: 'What the QR code on the robot says' })
  qrCode(@Parent() robot: Robot): string {
    return qrPayload(robot.serial)
  }

  @ResolveField(() => Boolean, {
    description: 'The robot is in the warehouse: a technician can put it at a company',
  })
  inStock(@Parent() robot: Robot): boolean {
    return robot.companyId === null && robot.platformId === null && !robot.retiredAt && !robot.deletedAt
  }
}
