import { NestFactory, Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';

import { join } from 'path';
import * as express from 'express';
import * as bodyParser from 'body-parser';
import * as dotenv from 'dotenv';


async function bootstrap() {
  
  dotenv.config(); 
    console.log('🔑 GEMINI_API_KEY:', process.env.GEMINI_API_KEY ? '✅ Présente' : '❌ Manquante');

  const app = await NestFactory.create(AppModule);
  const reflector = app.get(Reflector);

  app.use(bodyParser.json({ limit: '5mb' }));
  app.use(bodyParser.urlencoded({ extended: true, limit: '5mb' }));

  app.useGlobalGuards(new JwtAuthGuard(reflector));
  app.enableCors();
  app.use('/images', express.static(join(__dirname, '..', 'images')));

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
bootstrap();
