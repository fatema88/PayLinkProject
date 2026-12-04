import { INestApplication } from '@nestjs/common';

export function setupSwagger(app: INestApplication): void {
  let swagger: any;
  try {
    swagger = eval('require')('@nestjs/swagger');
  } catch {
    return;
  }

  const { DocumentBuilder, SwaggerModule } = swagger;
  const config = new DocumentBuilder()
    .setTitle('PayLink API')
    .setDescription('PayLink Backend API Documentation')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'JWT-auth',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  // Keep the UI available without publishing endpoint documentation.
  document.paths = {};
  SwaggerModule.setup('api/docs', app, document);
}