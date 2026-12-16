# Scoped events

A host supplies a tenant, an optional organization, an event ID, a correlation ID, a type, a version and a UTC timestamp. IDs are nonempty, free of control characters and unchanged by ECMAScript trimming. Omit an absent organization. Explicit null is invalid.

Types have at least two dot-separated segments. Each begins with an ASCII lowercase letter and continues with lowercase letters or digits. Single hyphens can separate nonempty groups. Versions range from 1 through 9007199254740991. Use Gregorian UTC timestamps with four year digits, three millisecond digits and a trailing Z. Reject normalized dates and leap seconds.

The payload is a snapshot of ordinary JSON. Count the root as one value at depth zero. Reject a depth above 64 or more than 100,000 values including containers. A host must bound input bytes before decoding. Use strings where an exact numeric representation matters across languages.

Enqueue the event on the same host transaction as the state change. A dispatcher publishes after commit. Realtime delivery authorizes each subscriber against the event scope. The ports do not choose a broker, guarantee delivery or deduplicate retries.

[Shared cases](vectors/events.json) use shallow metadata overrides and fixed results. Payload limits use dimensions so the test runners can generate large values locally.
