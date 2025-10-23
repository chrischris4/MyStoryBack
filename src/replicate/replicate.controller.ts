import { Controller, Get, Post, Body, Patch, Param, Delete } from '@nestjs/common';
import { ReplicateService } from './replicate.service';
import { CreateReplicateDto } from './dto/create-replicate.dto';
import { UpdateReplicateDto } from './dto/update-replicate.dto';

@Controller('replicate')
export class ReplicateController {
  constructor(private readonly replicateService: ReplicateService) {}

  // @Post()
  // create(@Body() createReplicateDto: CreateReplicateDto) {
  //   return this.replicateService.create(createReplicateDto);
  // }

  // @Get()
  // findAll() {
  //   return this.replicateService.findAll();
  // }

  // @Get(':id')
  // findOne(@Param('id') id: string) {
  //   return this.replicateService.findOne(+id);
  // }

  // @Patch(':id')
  // update(@Param('id') id: string, @Body() updateReplicateDto: UpdateReplicateDto) {
  //   return this.replicateService.update(+id, updateReplicateDto);
  // }

  // @Delete(':id')
  // remove(@Param('id') id: string) {
  //   return this.replicateService.remove(+id);
  }
