// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { Module, type DynamicModule, type FactoryProvider, type ModuleMetadata } from '@nestjs/common';
import { defineAccessManifest, type AccessManifest } from '@ever-co/nestjs-access';
import { planMigrations, type MigrationRecord } from '@ever-co/nestjs-migrations';

export interface ModuleManifest extends AccessManifest {
  /** Namespaces required at runtime, independent of migration timestamps. */
  readonly requires: readonly string[];
  /** Unqualified physical table names with a single owner per database. */
  readonly entities: readonly string[];
  readonly migrations: readonly MigrationRecord[];
  /** Schema text for an optional transport. The host validates the assembled schema. */
  readonly schema: string;
}

export interface ModuleRegistry {
  readonly modules: readonly ModuleManifest[];
  readonly migrations: readonly MigrationRecord[];
}

export interface RegistryOptions {
  readonly manifests: readonly ModuleManifest[];
}

export interface AsyncRegistryOptions extends Pick<ModuleMetadata, 'imports'>,
  Pick<FactoryProvider<RegistryOptions>, 'useFactory' | 'inject'> {}

export const MODULE_REGISTRY = Symbol.for('@ever-co/nestjs-module/registry');

function names(values: readonly string[], pattern: RegExp): readonly string[] {
  if (!Array.isArray(values)) throw new TypeError('Expected a list of names');
  const copy = [...values];
  if (copy.some(s => typeof s !== 'string' || !pattern.test(s))) throw new TypeError('Invalid registration name');
  if (new Set(copy).size !== copy.length) throw new Error('Duplicate registration name');
  return Object.freeze(copy);
}

export function defineModuleManifest(input: ModuleManifest): ModuleManifest {
  const access = defineAccessManifest(input);
  const requires = names(input.requires, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
  const entities = names(input.entities, /^[A-Za-z_][A-Za-z0-9_]*$/);
  const migrations = planMigrations(input.migrations, []);
  const { schema } = input;
  if (typeof schema !== 'string') throw new TypeError('Expected schema text');
  if (requires.includes(access.namespace)) throw new Error('A module cannot require itself');
  if (migrations.some(m => m.owner !== access.namespace)) throw new Error('Migration owner mismatch');
  return Object.freeze({ ...access, requires, entities, migrations, schema });
}

/** Resolve registration order once per host. Never load a plugin or execute migration code here. */
export function buildModuleRegistry(manifests: readonly ModuleManifest[]): ModuleRegistry {
  if (!Array.isArray(manifests)) throw new TypeError('Expected module manifests');
  const byName = new Map<string, ModuleManifest>();
  const tables = new Set<string>();
  const dependants = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  for (const input of manifests) {
    const mod = defineModuleManifest(input);
    if (byName.has(mod.namespace)) throw new Error('Duplicate module ' + mod.namespace);
    byName.set(mod.namespace, mod);
    for (const entity of mod.entities) {
      const key = entity.toLowerCase();
      if (tables.has(key)) throw new Error('Duplicate entity ' + entity);
      tables.add(key);
    }
    remaining.set(mod.namespace, mod.requires.length);
    for (const dependency of mod.requires) {
      const list = dependants.get(dependency) ?? [];
      list.push(mod.namespace);
      dependants.set(dependency, list);
    }
  }
  for (const dependency of dependants.keys()) {
    if (!byName.has(dependency)) throw new Error('Missing required module ' + dependency);
  }
  const modules: ModuleManifest[] = [];
  const ready = [...byName.keys()].filter(name => remaining.get(name) === 0);
  while (ready.length) {
    ready.sort();
    const name = ready.shift()!;
    modules.push(byName.get(name)!);
    for (const next of dependants.get(name) ?? []) {
      const count = remaining.get(next)! - 1;
      remaining.set(next, count);
      if (count === 0) ready.push(next);
    }
  }
  if (modules.length !== byName.size) throw new Error('Module dependency cycle');
  const migrations = planMigrations(modules.flatMap(mod => mod.migrations), []);
  return Object.freeze({ modules: Object.freeze(modules), migrations });
}

export class ModuleRegistryModule {
  static forRoot(options: RegistryOptions): DynamicModule {
    const useValue = buildModuleRegistry(options.manifests);
    return {
      module: ModuleRegistryModule,
      providers: [{ provide: MODULE_REGISTRY, useValue }],
      exports: [MODULE_REGISTRY],
    };
  }

  static forRootAsync(options: AsyncRegistryOptions): DynamicModule {
    const { imports = [], inject = [], useFactory } = options;
    const provider: FactoryProvider<ModuleRegistry> = {
      provide: MODULE_REGISTRY,
      inject: [...inject],
      useFactory: async (...args: unknown[]) => buildModuleRegistry((await useFactory(...args)).manifests),
    };
    return {
      module: ModuleRegistryModule,
      imports: [...imports],
      providers: [provider],
      exports: [MODULE_REGISTRY],
    };
  }
}

Module({})(ModuleRegistryModule);
