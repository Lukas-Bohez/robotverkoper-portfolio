import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { MongoRepository } from 'typeorm'
import { AuditEntry } from './entities/audit-entry.entity.js'

export const MAX_AUDIT_ENTRIES = 200

/** The first and the last moment of a calendar year (UTC), for the filter per year */
export function yearRange(year: number): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(year, 0, 1)),
    to: new Date(Date.UTC(year + 1, 0, 1)),
  }
}

/**
 * The moments a list is limited to: one calendar year (`year`), and/or everything before the start of a year
 * (`beforeYear`). The archive chip uses the last one: it only holds what no year chip shows.
 */
export function createdBetween(year?: number | null, beforeYear?: number | null): { $gte?: Date; $lt?: Date } | null {
  const range: { $gte?: Date; $lt?: Date } = {}
  if (year) {
    const { from, to } = yearRange(year)
    range.$gte = from
    range.$lt = to
  }
  if (beforeYear) {
    const before = yearRange(beforeYear).from
    range.$lt = range.$lt && range.$lt < before ? range.$lt : before
  }
  return range.$gte || range.$lt ? range : null
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name)

  constructor(
    @InjectRepository(AuditEntry)
    private readonly repository: MongoRepository<AuditEntry>,
  ) {}

  /**
   * Writes one entry. A failing log must not undo the change that was just made, so a failure is logged
   * instead of thrown.
   */
  async record(
    actor: string,
    action: string,
    target: string | null = null,
    detail: string | null = null,
  ): Promise<void> {
    try {
      await this.repository.save(
        this.repository.create({ actor, action, target, detail, coldAt: null }),
      )
    } catch (error) {
      this.logger.error(
        `Could not write the audit entry ${action}`,
        error instanceof Error ? error.stack : undefined,
      )
    }
  }

  /**
   * The newest entries first. Entries in cold storage (older than a year) are only returned when asked for
   * (`includeCold`), `year` limits the list to one calendar year and `beforeYear` to what is older than that year.
   */
  async latest(limit = 50, year?: number | null, includeCold = false, beforeYear?: number | null): Promise<AuditEntry[]> {
    const take = Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_AUDIT_ENTRIES)
    const where: Record<string, unknown> = {}
    if (!includeCold) where.coldAt = null
    const created = createdBetween(year, beforeYear)
    if (created) where.createdAt = created
    return this.repository.find({ where: where as never, order: { createdAt: 'DESC' }, take })
  }
}
