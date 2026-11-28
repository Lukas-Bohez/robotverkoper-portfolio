import { Field, ObjectType, registerEnumType } from '@nestjs/graphql'
import { Column, Entity, ObjectIdColumn, UpdateDateColumn } from 'typeorm'

/** The way the screens look: like the computer, or always light or always dark */
export enum ColorMode {
  SYSTEM = 'system',
  LIGHT = 'light',
  DARK = 'dark',
}

registerEnumType(ColorMode, {
  name: 'ColorMode',
  description: 'system follows the device, light and dark force it',
})

/**
 * The look of the app for one person: the colour of the panel and light or dark screens. It belongs to the login (the
 * e-mail address), not to a device, so a seller finds the same look on a computer and on a phone.
 */
@Entity('preferences')
@ObjectType({ description: 'The look of the app for one person: their brand colour and light or dark screens' })
export class Preference {
  @ObjectIdColumn() // Database link - TypeORM
  _id: string

  /** The e-mail address of the person: one preference per login */
  @Column()
  email: string

  @Field(() => String, {
    nullable: true,
    description: 'The colour of the panel (#rrggbb); null means the colours of the design',
  })
  @Column({ nullable: true })
  brandColor: string | null

  @Field(() => ColorMode, { description: 'system, light or dark' })
  @Column()
  colorMode: ColorMode

  @UpdateDateColumn({ type: 'timestamp', nullable: true })
  updatedAt?: Date
}
