# API report

## dist/index.d.cts

```ts
export type ActorKind = 'user' | 'service' | 'system';
export interface Actor {
  readonly id: string;
  readonly kind: ActorKind;
}
export interface ExecutionContext {
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly actor: Actor;
  readonly permissions: readonly string[];
  readonly locale: string;
  readonly correlationId: string;
}
export interface ContextProvider {
  current(): ExecutionContext;
}
/** A host binds this token to a request-scoped ContextProvider. */
export declare const EXECUTION_CONTEXT: unique symbol;
/** Copy one authenticated request or job. Never retain ambient state or add a permission. */
export declare function createExecutionContext(input: ExecutionContext): ExecutionContext;
```

## dist/index.d.ts

```ts
export type ActorKind = 'user' | 'service' | 'system';
export interface Actor {
  readonly id: string;
  readonly kind: ActorKind;
}
export interface ExecutionContext {
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly actor: Actor;
  readonly permissions: readonly string[];
  readonly locale: string;
  readonly correlationId: string;
}
export interface ContextProvider {
  current(): ExecutionContext;
}
/** A host binds this token to a request-scoped ContextProvider. */
export declare const EXECUTION_CONTEXT: unique symbol;
/** Copy one authenticated request or job. Never retain ambient state or add a permission. */
export declare function createExecutionContext(input: ExecutionContext): ExecutionContext;
```
