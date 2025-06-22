import { Test, TestingModule } from '@nestjs/testing';
import { FavoriteStoryController } from './favorite-story.controller';
import { FavoriteStoryService } from './favorite-story.service';

describe('FavoriteStoryController', () => {
  let controller: FavoriteStoryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FavoriteStoryController],
      providers: [FavoriteStoryService],
    }).compile();

    controller = module.get<FavoriteStoryController>(FavoriteStoryController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
