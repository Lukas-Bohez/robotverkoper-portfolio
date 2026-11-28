import { Field, Float, InputType, Int, ObjectType } from '@nestjs/graphql'
import { Transform } from 'class-transformer'
import { IsInt, IsNumber, IsOptional, Length, Max, Min } from 'class-validator'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

/** One line of what was lost: "2 pizza's", "1 pakket met een telefoon". It stays with the dossier. */
@ObjectType({ description: 'One line of what was lost: what it was, how many, and what it was worth' })
export class DossierItem {
  @Field(() => String)
  description: string

  @Field(() => Int)
  quantity: number

  @Field(() => Float, { nullable: true, description: 'What it was worth, in euro, for all of them together' })
  value: number | null
}

@InputType()
export class DossierItemInput {
  @Field(() => String)
  @Transform(trim)
  @Length(2, 200)
  description: string

  @Field(() => Int, { defaultValue: 1 })
  @IsInt()
  @Min(1)
  @Max(9999)
  @IsOptional()
  quantity: number = 1

  @Field(() => Float, { nullable: true })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000_000)
  @IsOptional()
  value?: number | null
}

/** One thing that happened to the dossier: made, changed, or its outcome was filled in */
@ObjectType({ description: 'One thing that happened to a dossier: who, when, and what' })
export class DossierEvent {
  @Field(() => Date)
  at: Date

  @Field(() => String, { description: 'The e-mail address of who did it' })
  by: string

  @Field(() => String, { description: 'created, updated or status' })
  kind: string

  @Field(() => String, { nullable: true, description: 'For a status: the new status. Else nothing.' })
  note: string | null
}
