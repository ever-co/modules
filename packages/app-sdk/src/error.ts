// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const errors = {
  sign_in_required: [401, 'A verified app identity is required.', 'Reopen this app from the gateway.'],
  no_access: [403, 'The required role is missing.', 'Ask the app owner for access.'],
  app_not_ready: [503, 'The app settings are incomplete or invalid.', 'Check the worker bindings.'],
  gateway_unavailable: [503, 'Gateway keys are unavailable.', 'Try again shortly.'],
} as const;

export type AppErrorCode = keyof typeof errors;

/** Safe to report to the caller. Never includes request, token or upstream response contents. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly help: string;
  readonly requestId: string | null;
  readonly fixUrl: string | null;
  readonly retryable: boolean;

  constructor(code: AppErrorCode, request?: Request, gatewayUrl?: string) {
    const [status, message, help] = errors[code];
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.help = help;
    const id = request?.headers.get('X-Ever-Request-Id');
    this.requestId = id && /^[\w.-]{1,128}$/.test(id) ? id : null;
    this.fixUrl = gatewayUrl ?? null;
    this.retryable = code === 'gateway_unavailable';
  }

  toResponse(): Response {
    const { code, message, requestId, help, status } = this;
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    if (this.retryable) headers.set('Retry-After', '5');
    if (requestId) headers.set('X-Ever-Request-Id', requestId);
    return Response.json({ error: { code, message, requestId, help } }, { status, headers });
  }
}
