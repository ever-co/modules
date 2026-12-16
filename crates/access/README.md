# ever-module-access

Declare a module's keys once at startup. Register every manifest with `register_access_manifests` to reject duplicate namespace owners. An authenticated HTTP handler or worker supplies an immutable context and the host's policy.

```rust
use ever_module_access::{AccessManifest, AccessPolicy, Requirements, is_allowed};
use ever_module_context::ExecutionContext;

async fn may_read(context: &ExecutionContext, policy: &dyn AccessPolicy) -> bool {
    let Ok(stock) = AccessManifest::new("stock", &["stock.read"], &["stock.enabled"]) else {
        return false;
    };
    let required = Requirements { all_of: &["stock.read"], features: &["stock.enabled"] };
    is_allowed(&stock, Some(context), required, policy).await
}
```

Derive the operation's requirements from trusted code. The policy implements `PermissionChecker` and `FeatureGate`. Return an asynchronous `Check` and resolve membership against the supplied tenant, organization and actor. The host records provider failures and enforces timeouts. Return `Err(ProviderError)` when a check cannot be completed.

Missing context or an undeclared requirement denies access before any provider call. At least one permission is required. All permissions must succeed before any requested feature is evaluated. The same rules apply to system actors. Public operations need a separate explicit declaration.

[Shared cases](../../spec/access/README.md) cover registration and the exact callback sequence.
