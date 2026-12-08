import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { assertApiRuntimeCanStart } from './security/api-runtime-gate';

async function bootstrap() {
  assertApiRuntimeCanStart();
  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
