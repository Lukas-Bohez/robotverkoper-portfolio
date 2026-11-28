import type { Migration } from '../migration.interface.js'
import { anonymousCondition, anonymousLocation } from '../../common/utils/anonymous.js'

/**
 * Defects and robots kept what the platform once sent: the address of a customer, a street, the dishes and the name
 * of the person an order was for. Need to know: a technician has to know that there is food and where the robot is,
 * not whose it is. This migration scrubs what is stored; the API scrubs everything new on its way in and out.
 * The documents keep these as JSON text (`simple-json`), so they are read, cleaned and written back as text.
 */
const migration: Migration = {
  id: 5,
  description:
    'Anonymous places and cargo: no customer names, streets or dishes in defects and robots',
  async up(db) {
    const read = (value: unknown): Record<string, unknown> | null => {
      if (typeof value === 'string') {
        try {
          return JSON.parse(value) as Record<string, unknown>
        } catch {
          return null
        }
      }
      return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
    }
    const write = (original: unknown, value: unknown): unknown =>
      typeof original === 'string' ? JSON.stringify(value) : value

    for (const document of await db.collection('defects').find({}).toArray()) {
      const set: Record<string, unknown> = {}
      const condition = read(document.condition)
      if (condition)
        set.condition = write(document.condition, anonymousCondition(condition as never))
      const location = read(document.location)
      if (location) set.location = write(document.location, anonymousLocation(location as never))
      if (Object.keys(set).length > 0)
        await db.collection('defects').updateOne({ _id: document._id }, { $set: set })
    }
    for (const document of await db
      .collection('robots')
      .find({ location: { $ne: null } })
      .toArray()) {
      const location = read(document.location)
      if (location) {
        await db
          .collection('robots')
          .updateOne(
            { _id: document._id },
            { $set: { location: write(document.location, anonymousLocation(location as never)) } },
          )
      }
    }
  },
}

export default migration
