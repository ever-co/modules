# Desktop bridge

Keep the worker independent of the desktop. In page code, check whether `window.ever?.desktop` is present. In a regular browser, let the user complete the task without the native action.

Declare each required ability and explain its purpose. Check bridge version and the state from `abilities()`. For `ask`, wait for a deliberate user action and request that ability. Proceed only when the state is `granted`. Respect `denied` and `unsupported` without repeated prompts.

Use the bridge’s named methods and content handles. Never reach for a shell, native file paths or privileged runtime APIs. Stop event listeners when the page closes. Test the missing bridge, a refusal, an unsupported ability and a successful call using a fake.

See [decisions for a person](approval.md) before adding a capability.
