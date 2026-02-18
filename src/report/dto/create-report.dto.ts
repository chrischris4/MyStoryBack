import { IsInt, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export enum ReportReason {
  INAPPROPRIATE = 'INAPPROPRIATE',
  OFFENSIVE = 'OFFENSIVE',
  SPAM = 'SPAM',
  COPYRIGHT = 'COPYRIGHT',
  OTHER = 'OTHER',
}

export class CreateReportDto {
  @IsInt()
  storyId: number;

  @IsEnum(ReportReason)
  reason: ReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}
