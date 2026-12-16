# API report

## dist/index.d.cts

```ts
import { ArgumentsHost, ExceptionFilter, HttpException, HttpServer, PipeTransform } from "@nestjs/common";
export interface PageOptions {
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
  readonly maxPage?: number;
  readonly maxCursorLength?: number;
}
export type PageRequest = {
  readonly number: number;
  readonly limit: number;
  readonly after?: never;
  readonly before?: never;
} | {
  readonly after: string;
  readonly limit: number;
  readonly number?: never;
  readonly before?: never;
} | {
  readonly before: string;
  readonly limit: number;
  readonly number?: never;
  readonly after?: never;
};
/** Parse just the page part of a request. Cursors stay opaque until the resource verifies them. */
export declare class PageQueryPipe implements PipeTransform<unknown, PageRequest> {
  #private;
  constructor(options?: PageOptions);
  transform(input: unknown): PageRequest;
}
export interface PublicErrorRule {
  readonly code: string;
  readonly status: number;
  /** Static text reviewed for public display. */
  readonly message: string;
}
export interface HttpErrorOptions {
  readonly adapter: Pick<HttpServer, 'reply' | 'isHeadersSent' | 'end'>;
  readonly isDomainError: (input: unknown) => input is Error & {
    readonly code: string;
  };
  readonly rules: readonly PublicErrorRule[];
  /** Supply only server-issued IDs and static route templates. */
  readonly context?: (host: ArgumentsHost) => {
    readonly traceId?: string;
    readonly path?: string;
  };
}
export interface ApiErrorBody {
  readonly statusCode: number;
  readonly error: string;
  readonly message: string;
  readonly code: string;
  readonly timestamp: string;
  readonly path: string;
  readonly traceId: string;
}
/** Name an error without carrying any request data or user-provided text. */
export declare class ApiException extends HttpException {
  readonly code: string;
  constructor(statusCode: number, code: string);
}
/** Install only on HTTP routes. No global registration or implicit request lookup. */
export declare class HttpErrorFilter implements ExceptionFilter<unknown> {
  #private;
  constructor(options: HttpErrorOptions);
  catch(error: unknown, host: ArgumentsHost): unknown;
}
export type DecodeResult<T> = {
  readonly ok: true;
  readonly value: T;
} | {
  readonly ok: false;
};
export type Decode<T> = (input: unknown) => DecodeResult<T> | Promise<DecodeResult<T>>;
/** Use a reviewed host decoder. A failed validation carries no request values into the response. */
export declare class DtoPipe<T> implements PipeTransform<unknown, Promise<T>> {
  #private;
  constructor(decode: Decode<T>);
  transform(input: unknown): Promise<T>;
}
```

## dist/index.d.ts

```ts
import { ArgumentsHost, ExceptionFilter, HttpException, HttpServer, PipeTransform } from "@nestjs/common";
export interface PageOptions {
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
  readonly maxPage?: number;
  readonly maxCursorLength?: number;
}
export type PageRequest = {
  readonly number: number;
  readonly limit: number;
  readonly after?: never;
  readonly before?: never;
} | {
  readonly after: string;
  readonly limit: number;
  readonly number?: never;
  readonly before?: never;
} | {
  readonly before: string;
  readonly limit: number;
  readonly number?: never;
  readonly after?: never;
};
/** Parse just the page part of a request. Cursors stay opaque until the resource verifies them. */
export declare class PageQueryPipe implements PipeTransform<unknown, PageRequest> {
  #private;
  constructor(options?: PageOptions);
  transform(input: unknown): PageRequest;
}
export interface PublicErrorRule {
  readonly code: string;
  readonly status: number;
  /** Static text reviewed for public display. */
  readonly message: string;
}
export interface HttpErrorOptions {
  readonly adapter: Pick<HttpServer, 'reply' | 'isHeadersSent' | 'end'>;
  readonly isDomainError: (input: unknown) => input is Error & {
    readonly code: string;
  };
  readonly rules: readonly PublicErrorRule[];
  /** Supply only server-issued IDs and static route templates. */
  readonly context?: (host: ArgumentsHost) => {
    readonly traceId?: string;
    readonly path?: string;
  };
}
export interface ApiErrorBody {
  readonly statusCode: number;
  readonly error: string;
  readonly message: string;
  readonly code: string;
  readonly timestamp: string;
  readonly path: string;
  readonly traceId: string;
}
/** Name an error without carrying any request data or user-provided text. */
export declare class ApiException extends HttpException {
  readonly code: string;
  constructor(statusCode: number, code: string);
}
/** Install only on HTTP routes. No global registration or implicit request lookup. */
export declare class HttpErrorFilter implements ExceptionFilter<unknown> {
  #private;
  constructor(options: HttpErrorOptions);
  catch(error: unknown, host: ArgumentsHost): unknown;
}
export type DecodeResult<T> = {
  readonly ok: true;
  readonly value: T;
} | {
  readonly ok: false;
};
export type Decode<T> = (input: unknown) => DecodeResult<T> | Promise<DecodeResult<T>>;
/** Use a reviewed host decoder. A failed validation carries no request values into the response. */
export declare class DtoPipe<T> implements PipeTransform<unknown, Promise<T>> {
  #private;
  constructor(decode: Decode<T>);
  transform(input: unknown): Promise<T>;
}
```
