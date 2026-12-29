# Written security review

Write a review when a change touches identities, roles, public routes, tools, outgoing addresses, uploads, SQL, secrets or migrations. Review the diff and the change in requested rights. When a reviewer agent is available, use one that did not write the change and give it read access only.

- Check identity and authorization on every route. Flag public writes and missing ownership checks for IDs supplied by a caller.
- Check tool purposes, argument validation and read-only flags against actual effects.
- Restrict outbound destinations and redirects. Limit upload size and type and verify who may read the stored result.
- Use parameterized SQL. Explain why any [contract migration](data.md) is necessary and how recovery was tested.
- Check code, logs, build output and the release for exposed secrets. Keep `.ever/secrets.env` ignored and untracked. Keep signing material outside the project.

Record each finding with file, line, risk and proposed fix. Include the checks that reproduce it. Keep the review with the release. A high-risk finding blocks approval until fixed or explicitly accepted with a written reason by an [authorized person](approval.md).
