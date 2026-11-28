import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuditModule } from '../audit/audit.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { Company } from '../companies/entities/company.entity.js'
import { CompaniesLoader, RobotsLoader } from '../defects/defects.loaders.js'
import { DefectsModule } from '../defects/defects.module.js'
import { Defect } from '../defects/entities/defect.entity.js'
import { Robot } from '../robots/entities/robot.entity.js'
import { RobotsModule } from '../robots/robots.module.js'
import { DossierFieldsResolver } from './dossier-fields.resolver.js'
import { DossiersResolver } from './dossiers.resolver.js'
import { DossiersService } from './dossiers.service.js'
import { Dossier } from './entities/dossier.entity.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([Dossier, Defect, Robot, Company]),
    DefectsModule,
    RobotsModule,
    CompaniesModule,
    AuditModule,
  ],
  providers: [DossiersService, DossiersResolver, DossierFieldsResolver, RobotsLoader, CompaniesLoader],
  exports: [DossiersService],
})
export class DossiersModule {}
