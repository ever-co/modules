// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { Content, ContentKind } from './content.js';

/**
 * - `timeout`: no answer within the time budget.
 * - `unreachable`: the connection could not be made, or it broke.
 * - `refused`: the answer had another status than 2xx. A redirect counts as one.
 * - `unreadable`: the answer was too long, cut off or of another shape.
 * - `failed`: the checker's own code threw, for example while it read a secret.
 */
export type FailureReason = 'timeout' | 'unreachable' | 'refused' | 'unreadable' | 'failed';

/** Why a checker gave no reading. It carries the category only, never what was sent or answered. */
export class CheckFailure extends Error {
  override readonly name = 'CheckFailure';
  readonly reason: FailureReason;

  constructor(reason: FailureReason) {
    super('Content check failed: ' + reason);
    this.reason = reason;
  }
}

/** Anything that can look at content. `Reading` is whatever the host's decision is made from. */
export interface Checker<Reading> {
  /** Names the checker in failure reports. */
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** Stop working when the signal aborts: nobody waits for the reading any more. */
  check(content: Content, signal: AbortSignal): Promise<Reading>;
}
