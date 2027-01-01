// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

require('reflect-metadata');
const { Inject, Injectable, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { CONTENT_SCREENER, ContentScreener, ContentScreeningModule } = require('../dist/index.cjs');

const text = { kind: 'text', text: 'hello' };
const contexts = [];

function options(name) {
  return {
    checkers: [{ name, kinds: ['text'], check: async () => name }],
    decide: (readings) => ({ seenBy: readings }),
  };
}

/** A host module whose own service asks for the screener. */
function hostWith(registration) {
  class Gallery {
    constructor(screener) {
      this.screener = screener;
    }
  }
  Injectable()(Gallery);
  Inject(CONTENT_SCREENER)(Gallery, undefined, 0);
  class Host {}
  Module({ imports: [registration], providers: [Gallery], exports: [Gallery] })(Host);
  return { Host, Gallery };
}

async function boot(root) {
  const context = await NestFactory.createApplicationContext(root, { logger: false, abortOnError: false });
  contexts.push(context);
  return context;
}

afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()));
});

test('provides the screener to the module that imports it', async () => {
  const { Host, Gallery } = hostWith(ContentScreeningModule.forRoot(options('fixed')));
  const { screener } = (await boot(Host)).get(Gallery);
  expect(screener).toBeInstanceOf(ContentScreener);
  expect(await screener.screen(text)).toEqual({ seenBy: ['fixed'] });
});

test('builds the screener from what the host injects', async () => {
  const NAME = Symbol('name');
  class Settings {}
  Module({ providers: [{ provide: NAME, useValue: 'injected' }], exports: [NAME] })(Settings);
  const registration = ContentScreeningModule.forRootAsync({
    imports: [Settings], inject: [NAME], useFactory: async (name) => options(name),
  });
  const { Host, Gallery } = hostWith(registration);
  const { screener } = (await boot(Host)).get(Gallery);
  expect(await screener.screen(text)).toEqual({ seenBy: ['injected'] });
});

test('gives each importing module the screener it registered', async () => {
  const first = hostWith(ContentScreeningModule.forRoot(options('first')));
  const second = hostWith(ContentScreeningModule.forRoot(options('second')));
  class Root {}
  Module({ imports: [first.Host, second.Host] })(Root);
  const context = await boot(Root);
  const screen = (gallery) => context.get(gallery, { strict: false }).screener.screen(text);
  expect(await screen(first.Gallery)).toEqual({ seenBy: ['first'] });
  expect(await screen(second.Gallery)).toEqual({ seenBy: ['second'] });
});
