import { Module } from '@nestjs/common';
import { ComfyService } from './comfy.service';
import { ComfyController } from './comfy.controller';

@Module({
  controllers: [ComfyController],
  providers: [ComfyService],
})
export class ComfyModule {}
