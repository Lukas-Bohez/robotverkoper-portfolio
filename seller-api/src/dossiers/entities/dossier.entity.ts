import { Field, ID, Int, ObjectType } from '@nestjs/graphql'
import { Column, CreateDateColumn, Entity, ObjectIdColumn, UpdateDateColumn } from 'typeorm'
import { Location } from '../../entities/location.entity.js'
import { DossierKind, DossierStatus } from '../enums/dossier.enums.js'
import { DossierEvent, DossierItem } from './dossier-parts.js'

/**
 * The dossier of a theft or a loss: what was lost, where, when, and what happened with it. It is made to be used outside
 * the website, for an insurance and for the police (they ask the same things): it is a document of its own that is complete
 * without the rest. The name of the robot, its number and its company are kept in it as they were, also when the robot is
 * replaced or put out of service later.
 *
 * Need to know, like everywhere else: the places and the cargo that the platform tells are generic words ("Onderweg",
 * "Bestelling #12 (eten)"), with the position of the robot. What a person types in is kept as typed: that is their own
 * account of what happened.
 */
@Entity('dossiers')
@ObjectType({ description: 'The dossier of a theft or a loss of goods, for the insurance and the police' })
export class Dossier {
  @ObjectIdColumn() // Database link - TypeORM
  _id: string

  @Field(() => ID) // GraphQL
  get id(): string {
    return String(this._id)
  }

  @Field(() => String, { description: 'The number to quote, for example DOS-2026-0007' })
  @Column()
  reference: string

  @Field(() => DossierKind)
  @Column()
  kind: DossierKind

  @Field(() => DossierStatus)
  @Column()
  status: DossierStatus

  /** The id of the robot at the platform (not exposed: the `robot` field shows the robot) */
  @Column()
  robotId: string

  /** The id of the company at the platform (not exposed: see the `company` field) */
  @Column()
  companyId: string

  @Field(() => String, { description: 'The name of the robot when the dossier was made' })
  @Column()
  robotName: string

  @Field(() => String, { description: 'The number on the QR code of the robot, for example RBT-000212' })
  @Column()
  robotSerial: string

  @Field(() => String, { nullable: true, description: 'The model of the robot' })
  @Column({ nullable: true })
  modelName: string | null

  @Field(() => String, { description: 'The name of the company the robot was at' })
  @Column()
  companyName: string

  @Field(() => Date, { nullable: true, description: 'The last time the platform heard from the robot' })
  @Column({ nullable: true })
  lastSeenAt: Date | null

  /** The defect that was opened for it (or was already open): replacing the robot goes through it */
  @Field(() => ID, { nullable: true })
  @Column({ nullable: true })
  defectId: string | null

  @Field(() => Date, { description: 'When it happened, or when it was found out' })
  @Column()
  occurredAt: Date

  @Field(() => String, { nullable: true, description: 'Where it happened, in the words of whoever made the dossier' })
  @Column({ nullable: true })
  place: string | null

  @Field(() => Location, { nullable: true, description: 'The GPS position of the robot: where it was when this was reported, else the last position it sent (a general place and the coordinates)' })
  @Column({ type: 'simple-json', nullable: true })
  location: Location | null

  @Field(() => Boolean, { nullable: true, description: 'Whether the reporter confirmed that the last known location matches the incident' })
  @Column({ nullable: true })
  locationConfirmed?: boolean | null

  @Field(() => String, { description: 'What happened, in the words of whoever made the dossier' })
  @Column()
  description: string

  @Field(() => [DossierItem], { description: 'What was lost, apart from the robot itself' })
  @Column({ type: 'simple-json' })
  items: DossierItem[]

  @Field(() => String, { description: 'What happened with it afterwards' })
  @Column()
  outcomeNote: string

  @Field(() => String, { nullable: true, description: 'The number of the police report, when it was made (outside the website)' })
  @Column({ nullable: true })
  policeReference: string | null

  @Field(() => [DossierEvent])
  @Column({ type: 'simple-json' })
  history: DossierEvent[]

  @Field(() => String)
  @Column()
  reportedBy: string

  @CreateDateColumn({ type: 'timestamp', nullable: true })
  @Field(() => Date, { nullable: true })
  createdAt?: Date

  @Column({ nullable: true })
  revision?: number

  @Field(() => Int, { description: 'Version to pass when saving an edit' })
  get version(): number {
    return this.revision ?? 0
  }

  @UpdateDateColumn({ type: 'timestamp', nullable: true })
  @Field(() => Date, { nullable: true })
  updatedAt?: Date
}
