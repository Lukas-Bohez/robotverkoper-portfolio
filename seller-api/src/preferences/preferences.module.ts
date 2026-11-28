import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Preference } from './entities/preference.entity.js'
import { PreferencesResolver } from './preferences.resolver.js'
import { PreferencesService } from './preferences.service.js'

@Module({
  imports: [TypeOrmModule.forFeature([Preference])],
  providers: [PreferencesService, PreferencesResolver],
  exports: [PreferencesService],
})
export class PreferencesModule {}
