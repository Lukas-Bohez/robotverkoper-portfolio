import { Field, InputType, Int } from '@nestjs/graphql'
import { Transform, Type } from 'class-transformer'
import { ArrayMaxSize, IsBoolean, IsDate, IsEnum, IsInt, IsOptional, Length, Min, ValidateNested } from 'class-validator'
import { GeoPoint } from '../../entities/geopoint.entity.js'
import { DossierItemInput } from '../entities/dossier-parts.js'
import { DossierKind, DossierStatus, MAX_DOSSIER_ITEMS } from '../enums/dossier.enums.js'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

@InputType()
export class CreateDossierInput {
  @Field(() => DossierKind)
  @IsEnum(DossierKind)
  kind: DossierKind

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  locationConfirmed?: boolean

  @Field(() => GeoPoint, { nullable: true })
  @Type(() => GeoPoint)
  @ValidateNested()
  @IsOptional()
  confirmedPoint?: GeoPoint

  @Field(() => Date, { nullable: true, description: 'When it happened. Default: now.' })
  @Type(() => Date)
  @IsDate()
  @IsOptional()
  occurredAt?: Date

  @Field(() => String, { nullable: true, description: 'What happened, in a few sentences' })
  @Transform(trim)
  @IsOptional()
  @Length(0, 2000)
  description?: string

  @Field(() => [DossierItemInput], {
    nullable: true,
    description: 'What was lost. Default: what the platform says was in the robot.',
  })
  @IsOptional()
  @ArrayMaxSize(MAX_DOSSIER_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => DossierItemInput)
  items?: DossierItemInput[]

  @Field(() => String, { nullable: true, description: 'Where it happened, in words (a street, a place)' })
  @Transform(trim)
  @IsOptional()
  @Length(2, 200)
  place?: string

  @Field(() => String, {
    nullable: true,
    description:
      'For a stolen robot that has no open defect yet: the text of the defect that is opened for it, in the language of the person',
  })
  @Transform(trim)
  @IsOptional()
  @Length(3, 200)
  summary?: string

  @Field(() => String, { nullable: true, description: 'The number of the police report, when there is one' })
  @Transform(trim)
  @IsOptional()
  @Length(2, 60)
  policeReference?: string
}

@InputType()
export class UpdateDossierInput {
  @Field(() => Int, { nullable: true, description: 'Version read before editing' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedVersion?: number | null

  @Field(() => Date, { nullable: true })
  @Type(() => Date)
  @IsDate()
  @IsOptional()
  occurredAt?: Date

  @Field(() => String, { nullable: true })
  @Transform(trim)
  @IsOptional()
  @Length(0, 2000)
  description?: string

  @Field(() => [DossierItemInput], { nullable: true })
  @IsOptional()
  @ArrayMaxSize(MAX_DOSSIER_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => DossierItemInput)
  items?: DossierItemInput[]

  @Field(() => String, { nullable: true, description: 'An empty text takes the place away' })
  @Transform(trim)
  @IsOptional()
  @Length(0, 200)
  place?: string

  @Field(() => DossierStatus, { nullable: true })
  @IsEnum(DossierStatus)
  @IsOptional()
  status?: DossierStatus

  @Field(() => String, { nullable: true, description: 'What happened with what was lost' })
  @Transform(trim)
  @IsOptional()
  @Length(0, 1000)
  outcomeNote?: string

  @Field(() => String, { nullable: true, description: 'An empty text takes the number away' })
  @Transform(trim)
  @IsOptional()
  @Length(0, 60)
  policeReference?: string
}
