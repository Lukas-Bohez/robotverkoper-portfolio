import { Inject } from '@nestjs/common'
import { Args, ID, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql'
import type { PubSub } from 'graphql-subscriptions'
import { CurrentCaller, RequirePermissions } from '../authentication/decorators.js'
import type { Caller } from '../authentication/request.js'
import { PUB_SUB } from '../common/realtime/realtime.module.js'
import { CreateDossierInput, UpdateDossierInput } from './dto/dossier.inputs.js'
import { DOSSIER_CHANGED, DossiersService } from './dossiers.service.js'
import { Dossier } from './entities/dossier.entity.js'
import { DossierStatus } from './enums/dossier.enums.js'

/**
 * The dossiers of thefts and losses. Who may read and write them is the same as for the defects they belong to: a
 * dossier is part of handling a defect (`defects:read` to see, `defects:report` to make and change one).
 */
@Resolver(() => Dossier)
export class DossiersResolver {
  constructor(
    private readonly dossiers: DossiersService,
    @Inject(PUB_SUB) private readonly pubSub: PubSub,
  ) {}

  @RequirePermissions('defects:read')
  @Query(() => [Dossier], {
    name: 'dossiers',
    description: 'The dossiers of thefts and losses, newest first. Filter on what happened with them, a robot or a defect.',
  })
  findAll(
    @Args('status', { type: () => DossierStatus, nullable: true }) status?: DossierStatus,
    @Args('robotId', { type: () => ID, nullable: true }) robotId?: string,
    @Args('defectId', { type: () => ID, nullable: true }) defectId?: string,
  ): Promise<Dossier[]> {
    return this.dossiers.findAll({ status, robotId, defectId })
  }

  @RequirePermissions('defects:read')
  @Query(() => Dossier, { name: 'dossier' })
  findOne(@Args('id', { type: () => ID }) id: string): Promise<Dossier> {
    return this.dossiers.findOne(id)
  }

  @RequirePermissions('defects:report')
  @Mutation(() => Dossier, {
    description:
      'Makes the dossier of a theft or a loss of a robot. For a stolen robot a defect is opened (or the open one is used), so that the robot can be replaced.',
  })
  createDossier(
    @CurrentCaller() caller: Caller,
    @Args('robotId', { type: () => ID }) robotId: string,
    @Args('input') input: CreateDossierInput,
  ): Promise<Dossier> {
    return this.dossiers.create(caller.email, robotId, input)
  }

  @RequirePermissions('defects:report')
  @Mutation(() => Dossier, {
    description: 'Changes a dossier: what was lost, where, what happened with it, the number of the police report',
  })
  updateDossier(
    @CurrentCaller() caller: Caller,
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateDossierInput,
  ): Promise<Dossier> {
    return this.dossiers.update(caller.email, id, input)
  }

  @RequirePermissions('defects:read')
  @Subscription(() => ID, {
    name: DOSSIER_CHANGED,
    description: 'The id of a dossier that was created or changed',
    filter: (payload: { [DOSSIER_CHANGED]: string }, variables: { dossierId?: string }) =>
      !variables.dossierId || payload[DOSSIER_CHANGED] === variables.dossierId,
  })
  dossierChanged(@Args('dossierId', { type: () => ID, nullable: true }) _dossierId?: string) {
    return this.pubSub.asyncIterableIterator(DOSSIER_CHANGED)
  }
}
