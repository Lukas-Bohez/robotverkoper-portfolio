import { Module } from '@nestjs/common'
import { AuditModule } from '../audit/audit.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { RobotsModule } from '../robots/robots.module.js'
import { PairingsResolver } from './pairings.resolver.js'
import { PairingsService } from './pairings.service.js'

@Module({
  imports: [RobotsModule, CompaniesModule, AuditModule],
  providers: [PairingsService, PairingsResolver],
})
export class PairingsModule {}
