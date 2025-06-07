import { PartialType } from '@nestjs/mapped-types';
import { CreateStabilityDto } from './create-stability.dto';

export class UpdateStabilityDto extends PartialType(CreateStabilityDto) {}
