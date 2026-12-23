# Project guidance

Use this project folder as the source of truth. Commit and push only when the user requests it.

Before publishing, run frontend and native tests and package the Mac app. Check staged files for credentials and private transaction data. Use fictional data for screenshots and tests. Keep databases, Keychain material, local tools, app bundles, logs, and disposable output out of Git.

Preserve the app identifier and existing storage compatibility. Never reset or replace an existing database or remove bank connections during development. Use an isolated macOS user for native first-launch testing.
