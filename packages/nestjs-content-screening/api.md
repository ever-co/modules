# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
export interface TextContent {
  readonly kind: 'text';
  readonly text: string;
}
export interface ImageContent {
  readonly kind: 'image';
  readonly bytes: Uint8Array;
  readonly mediaType: ImageMediaType;
}
/** What a user wants to show. */
export type Content = TextContent | ImageContent;
export type ContentKind = Content['kind'];
/**
 * - `timeout`: no answer within the time budget.
 * - `unreachable`: the connection could not be made, or it broke.
 * - `refused`: the answer had another status than 2xx. A redirect counts as one.
 * - `unreadable`: the answer was too long, cut off or of another shape.
 * - `failed`: the checker's own code threw, for example while it read a secret.
 */
export type FailureReason = 'timeout' | 'unreachable' | 'refused' | 'unreadable' | 'failed';
/** Why a checker gave no reading. It carries the category only, never what was sent or answered. */
export declare class CheckFailure extends Error {
  readonly name = "CheckFailure";
  readonly reason: FailureReason;
  constructor(reason: FailureReason);
}
/** Anything that can look at content. `Reading` is whatever the host's decision is made from. */
export interface Checker<Reading> {
  /** Names the checker in failure reports. */
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** Stop working when the signal aborts: nobody waits for the reading any more. */
  check(content: Content, signal: AbortSignal): Promise<Reading>;
}
/** The body to post: a value to send as JSON, or bytes with their own content type. */
export type CheckRequest = {
  readonly json: unknown;
} | {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
};
export interface ChatRequestOptions {
  readonly model: string;
  /** What to judge. It goes into the system message, apart from the content. */
  readonly instructions: string;
  readonly schemaName: string;
  /** The JSON schema the model's answer has to follow. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** More fields for the body, for example provider routing. It cannot replace a field set here. */
  readonly extra?: Readonly<Record<string, unknown>>;
}
/** Ask a moderation endpoint: `{ model, input: [part] }`. */
export declare function moderationRequest(model: string): (content: Content) => CheckRequest;
/** Ask a chat completions endpoint whose model can see. Read its answer with `readChatAnswer`. */
export declare function chatRequest(options: ChatRequestOptions): (content: Content) => CheckRequest;
/** Post the image itself, for a classifier that takes the bytes as its body. */
export declare function rawImageRequest(content: Content): CheckRequest;
/**
 * The JSON object a chat model answered with, out of `choices[0].message.content`.
 *
 * Throws `unreadable` when the model refused, when the answer did not run to its end, or when it
 * holds anything else than one JSON object.
 */
export declare function readChatAnswer(answer: unknown): Record<string, unknown>;
export type CheckerHeaders = Readonly<Record<string, string>>;
export interface HttpCheckerOptions<Reading> {
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** An `https:` address. `http:` is accepted towards a loopback host only. */
  readonly url: string;
  /** Give a function to read a secret at the moment it is needed. It runs for every check. */
  readonly headers?: CheckerHeaders | (() => CheckerHeaders | Promise<CheckerHeaders>);
  readonly request: (content: Content) => CheckRequest;
  /** Turn the parsed answer into a reading. Throw when it cannot be read. */
  readonly read: (answer: unknown, kind: ContentKind) => Reading;
  /**
   * Replaces the platform's `fetch`, for example to route through a proxy. It is called with
   * `redirect: 'manual'` and a signal, and has to honour both.
   */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** The longest answer to read, in bytes. 1 MiB by default. */
  readonly maxBytes?: number;
}
/** Post content to an HTTP endpoint and read its JSON answer. Redirects are not followed. */
export declare function httpChecker<Reading>(options: HttpCheckerOptions<Reading>): Checker<Reading>;
export interface FailureReport {
  /** The name of the checker. */
  readonly checker: string;
  readonly reason: FailureReason;
}
export interface ContentScreenerOptions<Reading, Decision> {
  readonly checkers: readonly Checker<Reading>[];
  /**
   * Decide from the readings that came in, in the order of `checkers`. The list is empty when no
   * checker takes this kind of content or none of them answered: never take that as clean.
   */
  readonly decide: (readings: readonly Reading[]) => Decision;
  /** How long one screening waits for its checkers, in milliseconds. 10 seconds by default. */
  readonly budgetMs?: number;
  /** Log or count a checker that gave no reading. What it throws is ignored. */
  readonly onFailure?: (failure: FailureReport) => void;
}
/** Asks every checker that takes the content, then lets the host decide. */
export declare class ContentScreener<Reading, Decision> {
  #private;
  constructor(options: ContentScreenerOptions<Reading, Decision>);
  /** Rejects only when `decide` throws. A checker that fails is reported and left out. */
  screen(content: Content): Promise<Decision>;
}
export interface AsyncContentScreenerOptions<Reading, Decision> extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<ContentScreenerOptions<Reading, Decision>>, 'useFactory' | 'inject'> {}
export declare const CONTENT_SCREENER: unique symbol;
/** Import it where content is screened. Each registration provides a screener of its own. */
export declare class ContentScreeningModule {
  static forRoot<Reading, Decision>(options: ContentScreenerOptions<Reading, Decision>): DynamicModule;
  static forRootAsync<Reading, Decision>(options: AsyncContentScreenerOptions<Reading, Decision>): DynamicModule;
}
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
export interface TextContent {
  readonly kind: 'text';
  readonly text: string;
}
export interface ImageContent {
  readonly kind: 'image';
  readonly bytes: Uint8Array;
  readonly mediaType: ImageMediaType;
}
/** What a user wants to show. */
export type Content = TextContent | ImageContent;
export type ContentKind = Content['kind'];
/**
 * - `timeout`: no answer within the time budget.
 * - `unreachable`: the connection could not be made, or it broke.
 * - `refused`: the answer had another status than 2xx. A redirect counts as one.
 * - `unreadable`: the answer was too long, cut off or of another shape.
 * - `failed`: the checker's own code threw, for example while it read a secret.
 */
export type FailureReason = 'timeout' | 'unreachable' | 'refused' | 'unreadable' | 'failed';
/** Why a checker gave no reading. It carries the category only, never what was sent or answered. */
export declare class CheckFailure extends Error {
  readonly name = "CheckFailure";
  readonly reason: FailureReason;
  constructor(reason: FailureReason);
}
/** Anything that can look at content. `Reading` is whatever the host's decision is made from. */
export interface Checker<Reading> {
  /** Names the checker in failure reports. */
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** Stop working when the signal aborts: nobody waits for the reading any more. */
  check(content: Content, signal: AbortSignal): Promise<Reading>;
}
/** The body to post: a value to send as JSON, or bytes with their own content type. */
export type CheckRequest = {
  readonly json: unknown;
} | {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
};
export interface ChatRequestOptions {
  readonly model: string;
  /** What to judge. It goes into the system message, apart from the content. */
  readonly instructions: string;
  readonly schemaName: string;
  /** The JSON schema the model's answer has to follow. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** More fields for the body, for example provider routing. It cannot replace a field set here. */
  readonly extra?: Readonly<Record<string, unknown>>;
}
/** Ask a moderation endpoint: `{ model, input: [part] }`. */
export declare function moderationRequest(model: string): (content: Content) => CheckRequest;
/** Ask a chat completions endpoint whose model can see. Read its answer with `readChatAnswer`. */
export declare function chatRequest(options: ChatRequestOptions): (content: Content) => CheckRequest;
/** Post the image itself, for a classifier that takes the bytes as its body. */
export declare function rawImageRequest(content: Content): CheckRequest;
/**
 * The JSON object a chat model answered with, out of `choices[0].message.content`.
 *
 * Throws `unreadable` when the model refused, when the answer did not run to its end, or when it
 * holds anything else than one JSON object.
 */
export declare function readChatAnswer(answer: unknown): Record<string, unknown>;
export type CheckerHeaders = Readonly<Record<string, string>>;
export interface HttpCheckerOptions<Reading> {
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** An `https:` address. `http:` is accepted towards a loopback host only. */
  readonly url: string;
  /** Give a function to read a secret at the moment it is needed. It runs for every check. */
  readonly headers?: CheckerHeaders | (() => CheckerHeaders | Promise<CheckerHeaders>);
  readonly request: (content: Content) => CheckRequest;
  /** Turn the parsed answer into a reading. Throw when it cannot be read. */
  readonly read: (answer: unknown, kind: ContentKind) => Reading;
  /**
   * Replaces the platform's `fetch`, for example to route through a proxy. It is called with
   * `redirect: 'manual'` and a signal, and has to honour both.
   */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** The longest answer to read, in bytes. 1 MiB by default. */
  readonly maxBytes?: number;
}
/** Post content to an HTTP endpoint and read its JSON answer. Redirects are not followed. */
export declare function httpChecker<Reading>(options: HttpCheckerOptions<Reading>): Checker<Reading>;
export interface FailureReport {
  /** The name of the checker. */
  readonly checker: string;
  readonly reason: FailureReason;
}
export interface ContentScreenerOptions<Reading, Decision> {
  readonly checkers: readonly Checker<Reading>[];
  /**
   * Decide from the readings that came in, in the order of `checkers`. The list is empty when no
   * checker takes this kind of content or none of them answered: never take that as clean.
   */
  readonly decide: (readings: readonly Reading[]) => Decision;
  /** How long one screening waits for its checkers, in milliseconds. 10 seconds by default. */
  readonly budgetMs?: number;
  /** Log or count a checker that gave no reading. What it throws is ignored. */
  readonly onFailure?: (failure: FailureReport) => void;
}
/** Asks every checker that takes the content, then lets the host decide. */
export declare class ContentScreener<Reading, Decision> {
  #private;
  constructor(options: ContentScreenerOptions<Reading, Decision>);
  /** Rejects only when `decide` throws. A checker that fails is reported and left out. */
  screen(content: Content): Promise<Decision>;
}
export interface AsyncContentScreenerOptions<Reading, Decision> extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<ContentScreenerOptions<Reading, Decision>>, 'useFactory' | 'inject'> {}
export declare const CONTENT_SCREENER: unique symbol;
/** Import it where content is screened. Each registration provides a screener of its own. */
export declare class ContentScreeningModule {
  static forRoot<Reading, Decision>(options: ContentScreenerOptions<Reading, Decision>): DynamicModule;
  static forRootAsync<Reading, Decision>(options: AsyncContentScreenerOptions<Reading, Decision>): DynamicModule;
}
```
