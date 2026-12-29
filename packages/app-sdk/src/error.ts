// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const errors = {
  sign_in_required: [401, 'A verified app identity is required.', 'Reopen this app from the gateway.'],
  no_access: [403, 'The required role is missing.', 'Ask the app owner for access.'],
  app_not_ready: [503, 'The app settings are incomplete or invalid.', 'Check the worker bindings.'],
  gateway_unavailable: [503, 'The gateway is unavailable.', 'Try again shortly.'],
  invalid_request: [400, 'The model request is invalid.', 'Check the messages and request size.'],
  not_granted: [
    403,
    'The model class is unavailable to this app.',
    'Check the declared classes and grants.',
  ],
  approval_needed: [403, 'This call needs approval.', 'Request approval from the workspace owner.'],
  limit_reached: [402, 'A spending limit was reached.', 'Check the remaining allowance and reset time.'],
  rate_limited: [429, 'Too many calls.', 'Try again after the rate limit resets.'],
  provider_error: [502, 'The model returned an unusable answer.', 'Check model availability.'],
  not_configured: [
    503,
    'The model service is unavailable.',
    'Check the model settings for this deployment.',
  ],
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

  constructor(code: AppErrorCode, request?: Request | Response, gatewayUrl?: string) {
    const [status, message, help] = errors[code];
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.help = help;
    const id = request?.headers.get('X-Ever-Request-Id');
    this.requestId = id && /^[\w.-]{1,128}$/.test(id) ? id : null;
    this.fixUrl = gatewayUrl ?? null;
    this.retryable =
      code === 'gateway_unavailable' || code === 'rate_limited' || code === 'provider_error';
  }

  toResponse(): Response {
    const { code, message, requestId, help, status } = this;
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    if (this.retryable) headers.set('Retry-After', '5');
    if (requestId) headers.set('X-Ever-Request-Id', requestId);
    return Response.json({ error: { code, message, requestId, help } }, { status, headers });
  }
}
