import { Test, TestingModule } from '@nestjs/testing';
import { FavoriteStoryService } from './favorite-story.service';

describe('FavoriteStoryService', () => {
  let service: FavoriteStoryService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FavoriteStoryService],
    }).compile();

    service = module.get<FavoriteStoryService>(FavoriteStoryService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
