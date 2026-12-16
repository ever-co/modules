# @ever-co/money-nestjs

Inject exact decimal arithmetic into a NestJS application. Import the module once at the application root. The global provider is available to feature modules in that application.

```ts
import { MoneyModule, MoneyService } from '@ever-co/money-nestjs';

const registration = MoneyModule.forRoot({ display: { withSymbol: true, symbol: '$' } });

function quote(service: MoneyService) {
  const total = service.sum([service.of('0.1', 'USD'), service.of('0.2', 'USD')], 'USD');
  return service.format(total); // $ 0.30
}
```

Include `registration` in the root module imports. Use `MoneyModule.forRootAsync({ imports, inject, useFactory })` for settings from other providers. Import `MoneyModule` directly for the defaults. Display settings are copied per application. Options passed to `format` override the defaults for one call.

Currency precision and rounding strategies belong to the shared `@ever-co/money` installation. Configure these at startup. Never select them per request or per tenant. Direct callers and injected services using the same installed copy see the same strategy. A value keeps the precision it had at creation. Use separate processes for installations with incompatible policies.

Register `moneyManifest` with the host registry where needed. The module owns no tables, migrations, permissions or endpoints. Hosts supply their transport and persistence. Pass decimal strings for exact input and retain those strings across storage boundaries.
