# Accounts

PsychoEngine is a local tool with no accounts, OAuth or external sign-in. The `accounts` manifest block is absent, `status` reports an empty `accounts` list, and every method sets `accounts: "none"`. An account-free installation presents no provider sign-in, requests no credentials and keeps working when no provider is connected.

The OS user is the trust boundary. Upstream sessions carry grants such as `read`, `stage`, `commit`, `execute`, `acquire` and `native`. The plugin narrows the ceiling with `--grants read` when `access` is `"read-only"`.
