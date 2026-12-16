# Access declarations and decisions

[The shared file](vectors/access.json) contains 46 registration cases and 20 protected operations. NestJS and Rust run the same file. The host owns authentication and membership policy.

A namespace or dot-separated key segment begins with a lowercase ASCII letter, followed by lowercase ASCII letters or digits. An internal hyphen can separate nonempty runs. A key must start with the declared namespace and contain at least one further segment. Permission and feature names cannot overlap. Each namespace has a single owner.

The decision fixture uses permissions `cart.read` and `cart.write` with features `cart.enabled` and `cart.beta`. The system actor has no implicit permissions. Reject missing context, empty permission requirements or unknown keys without calling providers. When all requirements are declared, check permissions in order followed by features in order. Preserve repeated checks. The provider allows each key unless the case specifies a denial or provider error. Stop immediately on either result. Verify the decision, the exact call order and the identity of the context passed to each call.
