import { PartialType } from '@nestjs/mapped-types';
import { CreateReplicateDto } from './create-replicate.dto';

export class UpdateReplicateDto extends PartialType(CreateReplicateDto) {}
