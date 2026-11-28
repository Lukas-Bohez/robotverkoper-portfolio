import { Field, InputType, ObjectType } from '@nestjs/graphql'
import { Transform } from 'class-transformer'
import { IsBoolean, Length } from 'class-validator'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

/**
 * One line of what the technician saw when the robot was replaced: "ijs gesmolten" (not fine), "3 van de 4 pakketjes
 * onbeschadigd" (fine). It stays with the defect, so a colleague can read it afterwards.
 */
@ObjectType({ description: 'What was still fine (or not) in a replaced robot, in the words of the technician' })
export class RobotCheckItem {
  @Field(() => String)
  text: string

  @Field(() => Boolean, { description: 'True: this was still fine. False: this was not.' })
  ok: boolean
}

@InputType()
export class RobotCheckItemInput {
  @Field(() => String)
  @Transform(trim)
  @Length(2, 120)
  text: string

  @Field(() => Boolean)
  @IsBoolean()
  ok: boolean
}

/** Most lines a technician can add: a list, not an essay */
export const MAX_CHECK_ITEMS = 12
