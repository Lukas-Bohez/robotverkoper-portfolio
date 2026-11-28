import { Field, InputType } from '@nestjs/graphql'
import { Transform, Type } from 'class-transformer'
import { ArrayMaxSize, IsBoolean, IsEnum, IsIn, IsOptional, Length, ValidateNested } from 'class-validator'
import { MAX_CHECK_ITEMS, RobotCheckItemInput } from '../entities/robot-check-item.js'
import { DefectResolution, DefectSeverity, RobotNextStep } from '../enums/defect.enums.js'

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)

@InputType()
export class ReportDefectInput {
  @Field(() => String, { description: 'What is wrong with the robot' })
  @Transform(trim)
  @Length(3, 200)
  summary: string

  @Field(() => DefectSeverity, { defaultValue: DefectSeverity.MEDIUM })
  @IsEnum(DefectSeverity)
  @IsOptional()
  severity: DefectSeverity = DefectSeverity.MEDIUM
}

@InputType()
export class ReplaceRobotInput {
  @Field(() => String, {
    nullable: true,
    description:
      'The QR code of an available stock robot (rbt:RBT-000417 or the number).',
  })
  @Transform(trim)
  @IsOptional()
  @Length(3, 40)
  code?: string

  @Field(() => String, {
    nullable: true,
    description:
      'Default: the name of the old robot',
  })
  @Transform(trim)
  @IsOptional()
  @Length(2, 120)
  name?: string

  @Field(() => String, {
    nullable: true,
    description: 'What the technician saw or did, for later (kept with the defect)',
  })
  @Transform(trim)
  @IsOptional()
  @Length(0, 300)
  note?: string

  @Field(() => [RobotCheckItemInput], {
    nullable: true,
    description:
      'What was still fine and what was not in the old robot ("ijs gesmolten", "3 van de 4 pakketjes onbeschadigd"). Kept with the defect.',
  })
  @IsOptional()
  @ArrayMaxSize(MAX_CHECK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => RobotCheckItemInput)
  items?: RobotCheckItemInput[]

  @Field(() => Boolean, {
    nullable: true,
    description:
      'The technician took the food out of the old robot (the same as ticking it off in the check).',
  })
  @IsOptional()
  @IsBoolean()
  cargoRemoved?: boolean

  @Field(() => RobotNextStep, {
    nullable: true,
    description:
      'Needed when there is still food aboard the old robot: it goes back to the shop or on to the customer.',
  })
  @IsOptional()
  @IsEnum(RobotNextStep)
  next?: RobotNextStep
}

@InputType()
export class CloseDefectInput {
  @Field(() => DefectResolution, {
    description: 'REPAIRED or FALSE_ALARM (replacing a robot has its own mutation)',
  })
  @IsIn([DefectResolution.REPAIRED, DefectResolution.FALSE_ALARM])
  resolution: DefectResolution

  @Field(() => String, { nullable: true, description: 'What was done, in a few words' })
  @Transform(trim)
  @IsOptional()
  @Length(0, 300)
  note?: string

  @Field(() => Boolean, {
    nullable: true,
    description:
      'The technician took the food out of the robot (the same as ticking it off in the check). The robot then goes back to the shop empty.',
  })
  @IsOptional()
  @IsBoolean()
  cargoRemoved?: boolean

  @Field(() => RobotNextStep, {
    nullable: true,
    description:
      'What the robot does after the repair when the food stays in it: back to the shop (default) or on to the customer. Needed when there is still food aboard.',
  })
  @IsOptional()
  @IsEnum(RobotNextStep)
  next?: RobotNextStep
}
