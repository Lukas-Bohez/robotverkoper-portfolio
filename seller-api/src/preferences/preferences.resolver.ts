import { Args, Mutation, Query, Resolver } from '@nestjs/graphql'
import { AnyLogin, CurrentCaller } from '../authentication/decorators.js'
import type { Caller } from '../authentication/request.js'
import { SavePreferencesInput } from './dto/save-preferences.input.js'
import { Preference } from './entities/preference.entity.js'
import { PreferencesService } from './preferences.service.js'

@Resolver(() => Preference)
export class PreferencesResolver {
  constructor(private readonly preferences: PreferencesService) {}

  /** Any login may ask: the look of the app is personal, not a permission */
  @AnyLogin()
  @Query(() => Preference, {
    name: 'myPreferences',
    description: 'The colour and the light or dark mode of the person who asks, on every device',
  })
  mine(@CurrentCaller() caller: Caller): Promise<Preference> {
    return this.preferences.findFor(caller.email)
  }

  @AnyLogin()
  @Mutation(() => Preference, {
    name: 'saveMyPreferences',
    description: 'Saves the look of the app for the person who asks; what is left out stays as it was',
  })
  save(
    @CurrentCaller() caller: Caller,
    @Args('input') input: SavePreferencesInput,
  ): Promise<Preference> {
    return this.preferences.save(caller.email, input)
  }
}
