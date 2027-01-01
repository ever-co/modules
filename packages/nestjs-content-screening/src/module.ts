// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { Module, type DynamicModule, type FactoryProvider, type ModuleMetadata } from '@nestjs/common';
import { ContentScreener, type ContentScreenerOptions } from './screener.js';

export interface AsyncContentScreenerOptions<Reading, Decision> extends Pick<ModuleMetadata, 'imports'>,
  Pick<FactoryProvider<ContentScreenerOptions<Reading, Decision>>, 'useFactory' | 'inject'> {}

export const CONTENT_SCREENER = Symbol.for('@ever-co/nestjs-content-screening/screener');

/** Import it where content is screened. Each registration provides a screener of its own. */
export class ContentScreeningModule {
  static forRoot<Reading, Decision>(options: ContentScreenerOptions<Reading, Decision>): DynamicModule {
    return {
      module: ContentScreeningModule,
      providers: [{ provide: CONTENT_SCREENER, useValue: new ContentScreener(options) }],
      exports: [CONTENT_SCREENER],
    };
  }

  static forRootAsync<Reading, Decision>(options: AsyncContentScreenerOptions<Reading, Decision>): DynamicModule {
    const { imports = [], inject = [], useFactory } = options;
    return {
      module: ContentScreeningModule,
      imports: [...imports],
      providers: [{
        provide: CONTENT_SCREENER,
        inject: [...inject],
        useFactory: async (...args: unknown[]) => new ContentScreener(await useFactory(...args)),
      }],
      exports: [CONTENT_SCREENER],
    };
  }
}

Module({})(ContentScreeningModule);
