// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { CheckFailure } from './checker.js';
import type { Checker, FailureReason } from './checker.js';
import type { Content } from './content.js';

const DEFAULT_BUDGET_MS = 10_000;
/** A timer with a longer delay fires at once. */
const MAX_BUDGET_MS = 2_147_483_647;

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

interface Deadline {
  readonly signal: AbortSignal;
  readonly expired: Promise<never>;
  readonly clear: () => void;
}

function startDeadline(budgetMs: number): Deadline {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      // Reject first, so that a checker which gives up on the signal still counts as a timeout.
      reject(new CheckFailure('timeout'));
      controller.abort();
    }, budgetMs);
  });
  return { signal: controller.signal, expired, clear: () => clearTimeout(timer) };
}

function reasonOf(error: unknown): FailureReason {
  if (error instanceof CheckFailure) return error.reason;
  return 'failed';
}

/** Asks every checker that takes the content, then lets the host decide. */
export class ContentScreener<Reading, Decision> {
  readonly #checkers: readonly Checker<Reading>[];
  readonly #decide: ContentScreenerOptions<Reading, Decision>['decide'];
  readonly #budgetMs: number;
  readonly #onFailure: ContentScreenerOptions<Reading, Decision>['onFailure'];

  constructor(options: ContentScreenerOptions<Reading, Decision>) {
    const { checkers, decide, budgetMs = DEFAULT_BUDGET_MS, onFailure } = options;
    const inRange = budgetMs >= 1 && budgetMs <= MAX_BUDGET_MS;
    if (!Number.isInteger(budgetMs) || !inRange) throw new RangeError('Invalid time budget');
    if (typeof decide !== 'function') throw new TypeError('Expected a decision function');
    this.#checkers = [...checkers];
    this.#decide = decide;
    this.#budgetMs = budgetMs;
    this.#onFailure = onFailure;
  }

  /** Rejects only when `decide` throws. A checker that fails is reported and left out. */
  async screen(content: Content): Promise<Decision> {
    const checkers = this.#checkers.filter((checker) => checker.kinds.includes(content.kind));
    const deadline = startDeadline(this.#budgetMs);
    const asked = checkers.map((checker) => this.#ask(checker, content, deadline));
    const answers = await Promise.all(asked);
    deadline.clear();
    return this.#decide(answers.flatMap((answer) => answer));
  }

  /** One reading, or none when the checker failed. */
  async #ask(checker: Checker<Reading>, content: Content, deadline: Deadline): Promise<readonly Reading[]> {
    try {
      const reading = checker.check(content, deadline.signal);
      return [await Promise.race([reading, deadline.expired])];
    } catch (error) {
      void this.#report({ checker: checker.name, reason: reasonOf(error) });
      return [];
    }
  }

  async #report(failure: FailureReport): Promise<void> {
    try {
      await this.#onFailure?.(failure);
    } catch {
      // A log or a counter that breaks must not change the decision.
    }
  }
}
