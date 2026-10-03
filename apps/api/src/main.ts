import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { APP_CONFIG, type AppConfig } from './config/config.js';

const app = await NestFactory.create(AppModule);
configureApp(app);
await app.listen(app.get<AppConfig>(APP_CONFIG).PORT);
