import { NestFactory } from '@nestjs/core';
import { ProductionApiModule } from './production-api.module';
import { assertApiRuntimeCanStart } from './security/api-runtime-gate';

async function bootstrapProduction() {
  process.env.NODE_ENV = 'production';
  assertApiRuntimeCanStart();
  const app = await NestFactory.create(ProductionApiModule);
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrapProduction();
