import { Parent, ResolveField, Resolver } from '@nestjs/graphql'
import { Company } from '../companies/entities/company.entity.js'
import { CompaniesLoader, RobotsLoader } from '../defects/defects.loaders.js'
import { DefectsService } from '../defects/defects.service.js'
import { Defect } from '../defects/entities/defect.entity.js'
import { Robot } from '../robots/entities/robot.entity.js'
import { Dossier } from './entities/dossier.entity.js'

/** Relation fields use request-scoped loaders; the subscription resolver is a singleton. */
@Resolver(() => Dossier)
export class DossierFieldsResolver {
  constructor(
    private readonly robots: RobotsLoader,
    private readonly companies: CompaniesLoader,
    private readonly defects: DefectsService,
  ) {}

  @ResolveField(() => Robot, { nullable: true, description: 'The robot (also when it was replaced or put out of service)' })
  robot(@Parent() dossier: Dossier): Promise<Robot | null> {
    return this.robots.load(dossier.robotId)
  }

  @ResolveField(() => Company, { nullable: true })
  company(@Parent() dossier: Dossier): Promise<Company | null> {
    return this.companies.load(dossier.companyId)
  }

  @ResolveField(() => Defect, { nullable: true, description: 'The defect that was opened for the dossier' })
  defect(@Parent() dossier: Dossier): Promise<Defect | null> {
    return dossier.defectId ? this.defects.findOne(dossier.defectId, true).catch(() => null) : Promise.resolve(null)
  }

  @ResolveField(() => Robot, {
    nullable: true,
    description: 'The robot that took its place, once the defect of the dossier was solved by replacing the robot',
  })
  async replacement(@Parent() dossier: Dossier): Promise<Robot | null> {
    if (!dossier.defectId) return null
    const defect = await this.defects.findOne(dossier.defectId, true).catch(() => null)
    return defect?.replacementRobotId ? this.robots.load(defect.replacementRobotId) : null
  }
}
