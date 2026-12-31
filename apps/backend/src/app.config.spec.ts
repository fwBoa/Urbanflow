import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { applyAppConfig } from './app.config';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('applyAppConfig', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('applies global cookie parser, validation pipe, exception filter and /api prefix', () => {
    const useSpy = jest.spyOn(app, 'use');
    const useGlobalPipesSpy = jest.spyOn(app, 'useGlobalPipes');
    const useGlobalFiltersSpy = jest.spyOn(app, 'useGlobalFilters');
    const setGlobalPrefixSpy = jest.spyOn(app, 'setGlobalPrefix');

    applyAppConfig(app);

    expect(useSpy).toHaveBeenCalled();
    expect(useGlobalPipesSpy).toHaveBeenCalled();
    expect(useGlobalFiltersSpy).toHaveBeenCalled();
    expect(setGlobalPrefixSpy).toHaveBeenCalledWith('api');

    // Derrière nginx, chacun garde sa propre limite de requêtes.
    const isTrusted = (
      app.getHttpAdapter().getInstance() as {
        get(name: string): (address: string) => boolean;
      }
    ).get('trust proxy fn');
    expect(isTrusted('172.18.0.5')).toBe(true);
    expect(isTrusted('93.184.216.34')).toBe(false);

    const pipe = useGlobalPipesSpy.mock.calls[0][0];
    expect(pipe).toBeInstanceOf(ValidationPipe);
  });
});
