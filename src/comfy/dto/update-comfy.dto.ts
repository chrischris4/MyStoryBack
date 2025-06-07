import { PartialType } from '@nestjs/mapped-types';
import { CreateComfyDto } from './create-comfy.dto';

export class UpdateComfyDto extends PartialType(CreateComfyDto) {}
