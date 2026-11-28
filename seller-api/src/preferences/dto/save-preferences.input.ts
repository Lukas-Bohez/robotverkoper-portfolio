import { Field, InputType } from '@nestjs/graphql'
import { IsEnum, IsOptional, Matches } from 'class-validator'
import { ColorMode } from '../entities/preference.entity.js'

@InputType()
export class SavePreferencesInput {
  @Field(() => String, {
    nullable: true,
    description: 'The colour of the panel (#rrggbb); null gives the colours of the design back',
  })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'invalid_colour' })
  brandColor?: string | null

  @Field(() => ColorMode, { nullable: true, description: 'Leave it out to keep the mode you have' })
  @IsOptional()
  @IsEnum(ColorMode)
  colorMode?: ColorMode
}
