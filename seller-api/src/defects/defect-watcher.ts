import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common'
import { APP_CONFIG, type AppConfig } from '../config/app-config.js'
import { DefectsService } from './defects.service.js'

/** How often the condition of the robots is looked at */
const WATCH_MS = 3_000

/**
 * Looks every few seconds at the condition of the robots, so a robot that tilts, gets stuck or loses its package shows
 * up as a defect on the website without anyone typing it in (the screens refresh by themselves, see `announce`).
 */
@Injectable()
export class DefectWatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DefectWatcher.name)
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly defects: DefectsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.watchRobots) return
    this.timer = setInterval(() => void this.scan(), WATCH_MS)
    this.timer.unref()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** One look at all robots (a look that is still busy is not started twice) */
  async scan(): Promise<number> {
    if (this.running) return 0
    this.running = true
    try {
      return await this.defects.openDefectsForProblems()
    } catch (error) {
      this.logger.warn(
        `Could not look at the robots: ${error instanceof Error ? error.message : String(error)}`,
      )
      return 0
    } finally {
      this.running = false
    }
  }
}
