# @ever-co/nestjs-content-screening

Have a text or an image checked before other people see it. The host names its checkers: a moderation endpoint, a chat model that can see, a classifier it runs itself, or its own code. The package asks all of them at the same time, within one time budget, and hands their readings to the host's decision. It holds no categories and no limits of its own.

`@ever-co/content-screening` supplies those: it reads the answers of common checkers and applies a policy.

```ts
import { JUDGEMENT_INSTRUCTIONS, decide, judgementSchema, readJudgement, readModeration } from '@ever-co/content-screening';
import type { Policy, Reading } from '@ever-co/content-screening';
import { Logger } from '@nestjs/common';
import {
  ContentScreeningModule, chatRequest, httpChecker, moderationRequest, readChatAnswer,
} from '@ever-co/nestjs-content-screening';

const logger = new Logger('ContentScreening');
const policy: Policy = {
  sexual: { review: 300, refuse: 600 },
  violence: { refuse: 700 },
};

ContentScreeningModule.forRootAsync({
  imports: [SecretsModule],
  inject: [Secrets],
  useFactory: (secrets: Secrets) => {
    const headers = async () => ({ authorization: 'Bearer ' + (await secrets.read('screening')) });
    return {
      checkers: [
        httpChecker({
          name: 'moderation',
          kinds: ['text', 'image'],
          url: 'https://checker.example.com/v1/moderations',
          headers,
          request: moderationRequest('your-moderation-model'),
          read: (answer, kind) => readModeration('moderation', kind, answer),
        }),
        httpChecker({
          name: 'vision',
          kinds: ['image'],
          url: 'https://checker.example.com/v1/chat/completions',
          headers,
          request: chatRequest({
            model: 'your-vision-model',
            instructions: JUDGEMENT_INSTRUCTIONS,
            schemaName: 'judgement',
            schema: judgementSchema(),
          }),
          read: (answer) => readJudgement('vision', readChatAnswer(answer)),
        }),
      ],
      decide: (readings: readonly Reading[]) => decide(policy, readings),
      onFailure: ({ checker, reason }) => logger.warn(checker + ' gave no reading: ' + reason),
    };
  },
});
```

`forRoot` takes the same options as a value. Inject the screener where content arrives, and show the content only when the decision allows it:

```ts
constructor(@Inject(CONTENT_SCREENER) private readonly screener: ContentScreener<Reading, Decision>) {}

const { outcome } = await this.screener.screen({ kind: 'image', bytes, mediaType: 'image/png' });
```

Most checkers judge only the first image of an animated picture, and everybody sees the rest. When you show pictures exactly as they were sent, turn away the ones that move before you ask:

```ts
import { readMotion } from '@ever-co/content-screening';

if (readMotion(bytes) !== 'still') throw new UnprocessableEntityException();
```

## When a checker fails

A checker that fails is left out and reported to `onFailure`. `decide` gets the readings that did come in, and an empty list when there are none. Never take an empty list as clean. `screen` rejects only when `decide` throws.

| Reason        | What happened                                                      |
| ------------- | ------------------------------------------------------------------ |
| `timeout`     | no answer within `budgetMs`, 10 seconds by default                 |
| `unreachable` | the connection could not be made, or it broke                      |
| `refused`     | a status other than 2xx, a redirect included                       |
| `unreadable`  | the answer was longer than `maxBytes`, cut off or of another shape |
| `failed`      | the checker's own code threw, for example while it read a secret   |

A failure holds its reason alone. The content, the headers, the address and the answer never appear in it.

## Requests

| Builder             | Posts                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `moderationRequest` | `{ model, input }` with one text or one image                                                 |
| `chatRequest`       | a chat completion that has to answer in your JSON schema. Its `extra` fields can hold routing |
| `rawImageRequest`   | the bytes of the image with their own content type                                            |

For another shape, pass your own `request`: a function from the content to `{ json }` or `{ bytes, mediaType }`.

`httpChecker` posts to `https:` addresses, and to `http:` on a loopback host. Keep the address in the host's configuration and never take it from a user. The content leaves the host with every check, so name only endpoints that may receive it.

## Your own checker

```ts
const blocklist: Checker<Reading> = {
  name: 'blocklist',
  kinds: ['text'],
  check: async (content, signal) => lookUp(content, signal),
};
```

Stop when the signal aborts. The screening does not wait for a checker past the budget, whether it stops or not.
