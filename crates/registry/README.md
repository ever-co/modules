# ever-module-registry

Build a separate registry for each host. Register trusted plugin metadata before binding transports, entities and handlers.

```rust
use ever_module_access::AccessManifest;
use ever_module_registry::{ModuleManifest, build_module_registry};

let access = AccessManifest::new("stock", &["stock.read"], &["stock.enabled"])?;
let stock = ModuleManifest::new(access, vec![], vec!["stock_item".into()], vec![], String::new())?;
let host = build_module_registry(vec![stock])?;
assert_eq!(host.modules()[0].namespace(), "stock");
# Ok::<(), Box<dyn std::error::Error>>(())
```

The [registration contract](../../spec/registry/README.md) defines dependency order and table ownership. Modules can depend on the same provider. Each physical table has one owner. Host code must validate composed schema text and choose implementations. The registry runs no migrations, imports no plugins and grants no permissions.
