import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateProfilDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  name?: string;
}
