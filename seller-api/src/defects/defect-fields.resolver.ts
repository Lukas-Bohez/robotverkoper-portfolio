import { Args, Int, Parent, ResolveField, Resolver } from '@nestjs/graphql'
import { anonymousCondition, anonymousLocation } from '../common/utils/anonymous.js'
import { Company } from '../companies/entities/company.entity.js'
import { Location } from '../entities/location.entity.js'
import { RobotCondition } from '../entities/robot-condition.entity.js'
import { GeoPoint } from '../entities/geopoint.entity.js'
import { Robot } from '../robots/entities/robot.entity.js'
import { RobotConditionsLoader } from '../robots/robots.loaders.js'
import { CompaniesLoader, RobotsLoader } from './defects.loaders.js'
import { DefectsService } from './defects.service.js'
import { Defect } from './entities/defect.entity.js'
import { RobotCheckItem } from './entities/robot-check-item.js'
import { DefectStatusType, OPEN_STATUSES } from './enums/defect.enums.js'

/**
 * The fields of a defect that are not stored on it: its robot and company (DataLoaders, so a list of defects
 * costs two queries for its robots and its companies, not one per defect), its status (worked out) and its distance
 * to a place. Request scoped because the loaders are.
 */
@Resolver(() => Defect)
export class DefectFieldsResolver {
  constructor(
    private readonly defects: DefectsService,
    private readonly robots: RobotsLoader,
    private readonly companies: CompaniesLoader,
    private readonly conditions: RobotConditionsLoader,
  ) {}

  @ResolveField(() => Robot)
  robot(@Parent() defect: Defect): Promise<Robot | null> {
    return this.robots.load(defect.robotId)
  }

  @ResolveField(() => Company)
  company(@Parent() defect: Defect): Promise<Company | null> {
    return this.companies.load(defect.companyId)
  }

  /**
   * What a technician sees of the robot. While the defect is open that is how the robot is NOW (is there still food
   * in it? where is it?), not how it was when the defect was reported: the robot may have delivered since. A closed
   * defect keeps its moment of reporting. Either way it is anonymous (see `anonymousCondition`).
   */
  @ResolveField(() => RobotCondition, { nullable: true })
  async condition(@Parent() defect: Defect): Promise<RobotCondition | null> {
    if (OPEN_STATUSES.includes(this.defects.getStatus(defect))) {
      const robot = await this.robots.load(defect.robotId)
      const live = robot ? await this.conditions.load(robot) : null
      if (live) return live
    }
    return anonymousCondition(defect.condition)
  }

  /** A defect from before the list existed (or one that was not replaced) has an empty list, never null */
  @ResolveField(() => [RobotCheckItem], {
    description: 'What the technician saw to be fine or not fine when the robot was replaced',
  })
  robotCheck(@Parent() defect: Defect): RobotCheckItem[] {
    return defect.robotCheck ?? []
  }

  @ResolveField(() => Location, { nullable: true })
  location(@Parent() defect: Defect): Location | null {
    return anonymousLocation(defect.location)
  }

  /** Not stored: it follows from what happened to the defect (see `defectStatus`) */
  @ResolveField(() => DefectStatusType)
  status(@Parent() defect: Defect): DefectStatusType {
    return this.defects.getStatus(defect)
  }

  @ResolveField(() => Int, {
    nullable: true,
    description: 'The distance in meters from a place (for example the technician) to the robot',
  })
  distanceMeters(
    @Parent() defect: Defect,
    @Args('from', { type: () => GeoPoint }) from: GeoPoint,
  ): number | null {
    return this.defects.distanceFrom(defect, from)
  }
}
