import { ConfigModule, ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import appConfig from './app.config';
import authConfig from './auth.config';
import databaseConfig from './database.config';
import { envValidationSchema } from './env.validation';
import mailConfig from './mail.config';
import queueConfig from './queue.config';
import storageConfig from './storage.config';
import swaggerConfig from './swagger.config';
import videoConfig from './video.config';

// Shared by the API and the worker, so both read the same environment
export const rootConfigModule = () =>
  ConfigModule.forRoot({
    isGlobal: true,
    load: [
      appConfig,
      authConfig,
      databaseConfig,
      mailConfig,
      queueConfig,
      storageConfig,
      swaggerConfig,
      videoConfig,
    ],
    validationSchema: envValidationSchema,
    validationOptions: { allowUnknown: true, abortEarly: false },
  });

export const rootDatabaseModule = () =>
  TypeOrmModule.forRootAsync({
    imports: [ConfigModule],
    inject: [databaseConfig.KEY],
    useFactory: (dbConfig: ConfigType<typeof databaseConfig>) => ({
      type: 'postgres',
      host: dbConfig.host,
      port: dbConfig.port,
      username: dbConfig.username,
      password: dbConfig.password,
      database: dbConfig.name,
      autoLoadEntities: true,
      synchronize: false,
    }),
  });
