# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { AccessManifest } from "@ever-co/nestjs-access";
import { MigrationRecord } from "@ever-co/nestjs-migrations";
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
export interface AsyncRegistryOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<RegistryOptions>, 'useFactory' | 'inject'> {}
export declare const MODULE_REGISTRY: unique symbol;
export declare function defineModuleManifest(input: ModuleManifest): ModuleManifest;
/** Resolve registration order once per host. Never load a plugin or execute migration code here. */
export declare function buildModuleRegistry(manifests: readonly ModuleManifest[]): ModuleRegistry;
export declare class ModuleRegistryModule {
  static forRoot(options: RegistryOptions): DynamicModule;
  static forRootAsync(options: AsyncRegistryOptions): DynamicModule;
}
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { AccessManifest } from "@ever-co/nestjs-access";
import { MigrationRecord } from "@ever-co/nestjs-migrations";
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
export interface AsyncRegistryOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<RegistryOptions>, 'useFactory' | 'inject'> {}
export declare const MODULE_REGISTRY: unique symbol;
export declare function defineModuleManifest(input: ModuleManifest): ModuleManifest;
/** Resolve registration order once per host. Never load a plugin or execute migration code here. */
export declare function buildModuleRegistry(manifests: readonly ModuleManifest[]): ModuleRegistry;
export declare class ModuleRegistryModule {
  static forRoot(options: RegistryOptions): DynamicModule;
  static forRootAsync(options: AsyncRegistryOptions): DynamicModule;
}
```
