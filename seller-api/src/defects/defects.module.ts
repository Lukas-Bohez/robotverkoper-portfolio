import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AccountsModule } from '../accounts/accounts.module.js'
import { AuditModule } from '../audit/audit.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { Company } from '../companies/entities/company.entity.js'
import { Robot } from '../robots/entities/robot.entity.js'
import { RobotsModule } from '../robots/robots.module.js'
import { SellerRolesModule } from '../seller-roles/seller-roles.module.js'
import { DefectFieldsResolver } from './defect-fields.resolver.js'
import { DefectWatcher } from './defect-watcher.js'
import { CompaniesLoader, RobotsLoader } from './defects.loaders.js'
import { DefectsResolver } from './defects.resolver.js'
import { DefectsService } from './defects.service.js'
import { Defect } from './entities/defect.entity.js'

@Module({
  imports: [
    TypeOrmModule.forFeature([Defect, Robot, Company]),
    RobotsModule,
    CompaniesModule,
    AuditModule,
    AccountsModule,
    SellerRolesModule,
  ],
  providers: [
    DefectsService,
    DefectWatcher,
    DefectsResolver,
    DefectFieldsResolver,
    RobotsLoader,
    CompaniesLoader,
  ],
  exports: [DefectsService],
})
export class DefectsModule {}
