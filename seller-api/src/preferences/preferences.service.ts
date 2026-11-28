import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { MongoRepository } from 'typeorm'
import type { SavePreferencesInput } from './dto/save-preferences.input.js'
import { ColorMode, Preference } from './entities/preference.entity.js'

/** What someone sees when they never chose anything: the colours of the design, and the mode of the device */
function defaults(email: string): Preference {
  return {
    _id: '',
    email: email.toLowerCase(),
    brandColor: null,
    colorMode: ColorMode.SYSTEM,
  }
}

/** The look of the app per person, kept with the login so it is the same on every device */
@Injectable()
export class PreferencesService {
  constructor(
    @InjectRepository(Preference)
    private readonly repository: MongoRepository<Preference>,
  ) {}

  /** What this person chose, or the defaults when they never saved anything */
  async findFor(email: string): Promise<Preference> {
    const saved = await this.repository.findOne({ where: { email: email.toLowerCase() } })
    return saved ?? defaults(email)
  }

  /**
   * Saves what is sent and keeps what is not: a colour that is left out stays as it was, and `null` gives the colours of
   * the design back. One row per e-mail address, so the phone and the computer read the same thing.
   */
  async save(email: string, input: SavePreferencesInput): Promise<Preference> {
    const current = await this.findFor(email)
    const brandColor =
      input.brandColor === undefined
        ? current.brandColor
        : (input.brandColor?.toLowerCase() ?? null)
    const colorMode = input.colorMode ?? current.colorMode
    await this.repository.updateOne(
      { email: email.toLowerCase() },
      { $set: { email: email.toLowerCase(), brandColor, colorMode } },
      { upsert: true },
    )
    return {
      _id: current._id,
      email: current.email,
      brandColor,
      colorMode,
      updatedAt: current.updatedAt,
    }
  }
}
