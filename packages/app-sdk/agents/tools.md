# Tools and purpose texts

Write the purpose in the words a person will see when deciding whether to grant access. Name the action, the affected records, the recipient and any side effect. For example, “Read the titles of notes you own to fill the recent notes list” explains why the app needs a read. “Access notes” leaves the decision unclear.

Declare the smallest input and result shapes that serve the purpose. Check the caller, role and ownership before use. A tool that sends, spends, edits, queues work or changes state must never be marked read-only. Check limits and require a person for privileged actions.

A model’s tool call is a proposal. Allow only known names, validate the arguments against the declared shape and apply the same authorization as a direct request. Keep the test local and replace external effects with a test double. See [services and limits](services.md) and the [review checklist](security.md).
