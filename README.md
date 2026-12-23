# Spending

A local Mac app for understanding your spending across checking, savings, and credit card accounts. Built with Tauri 2, React, TypeScript, Rust, and SQLCipher.

![Dashboard with fictional transactions](docs/dashboard-demo.jpg)

## Build your own app

Requires macOS 12 or later, Node.js 22.16 or later with npm, stable Rust installed through rustup, and Xcode Command Line Tools. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Install the command line tools with `xcode-select --install` and Rust using the [official Rust installer](https://www.rust-lang.org/tools/install).

```sh
git clone https://github.com/naivee2000/spending-mac.git
cd spending-mac
npm ci
npm run package
```

Open `src-tauri/target/release/bundle/macos/Spending.app`. Move it to Applications for a stable installation. The package is built for your Mac’s architecture. Builds use ad hoc signing and are intended for local use. Distributing a notarized app requires your own Apple signing setup.

The build uses standard Rust tooling. A project-local `.toolchain` is supported for existing developers but is optional and excluded from the repository.

## First launch

1. The setup panel opens automatically. Create your own [Plaid developer account](https://dashboard.plaid.com/signup), obtain Transactions access, and find your [API credentials](https://dashboard.plaid.com/developers/keys).
2. Enter your Plaid Client ID and Production secret in the app. Production is the default. Advanced options allow Sandbox test accounts.
3. Select Connect a bank. Authorize through your bank and Plaid in your system browser, then select the accounts to share.
4. Return to Spending. Authorization completion and transaction imports are detected automatically. Connect another bank or continue to the dashboard.

No environment files, hosted backend, public webhook, database setup, or other API keys are required. Each person supplies their own Plaid credentials. Bank passwords are entered in the browser during bank authorization.

Plaid’s [Trial plan](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) currently supports eligible developers located in the US or Canada and includes Transactions and 10 lifetime production Items. One Item represents a connection to a financial institution and can contain multiple accounts. Removing a connection does not restore the allowance. Use Reconnect for an existing connection. Eligibility, bank coverage, pricing, and continued free access depend on Plaid. Paid accounts can require additional bank registration steps. This app currently supports US institutions and USD reporting.

The app uses [Hosted Link](https://plaid.com/docs/link/hosted-link/) with session polling. New connections request 90 days of history. Banks may return less, and initial history can take time. Plaid fixes the history request when Transactions is first added to a connection.

## Features

- Compact movable desktop view and expanded dashboard with category and merchant drill-downs.
- Monthly spending, money received, trends, account filters, and searchable transactions.
- Editable categories, merchant rules, and personal transaction notes.
- Separate pending entries, credit card repayments, own-account transfers, and refundable deposits.
- Manual links between purchases and repayments or refunds, including links waiting for pending transactions to post.
- Net personal cost throughout spending reports. Details preserve original bank amounts. Repayments reduce the purchase month and allocated receipts leave money received.
- Optional spending exclusions for rent, Robinhood, and home parking. Configure the exact home parking statement description in Settings.
- Menu-bar controls, remembered window position, always-on-top, and optional launch at login.

Posted purchases and fees count as spending. Merchant refunds reduce spending. Confirmed own-account transfers and card repayments are excluded. Outgoing Zelle payments, wires, and ATM withdrawals count with a blank category until assigned. Transactions needing review remain visible. Pending entries stay outside posted totals. Only manually linked and posted reimbursements reduce your personal cost.

Daily refresh targets 9 a.m. America/Chicago, including daylight saving changes, with catch-up after launch, wake, and connection recovery. Keep the Mac awake and the app running. Closing a window keeps the menu-bar process running. Quit stops updates. Provider updates can lag. Refresh requests may depend on your Plaid plan, and the app falls back to available provider updates when on-demand refresh is unsupported.

## CSV export

Use the download icon beside Refresh in the footer. Choose a month range and any accounts. Year to date and all enabled accounts are the defaults. Exports include rent, parking, income, transfers, repayments, deposits and pending transactions, independent of dashboard filters. Notes and original statement descriptions are optional.

Amount spent is the net personal cost. Bank debits are negative and credits positive. Pending amounts count as zero spent or received. Generated deposit settlements have no bank amount. The Mac Save dialog lets you choose the CSV destination. CSV files contain your financial data in plaintext, so choose an appropriate location.

## Privacy and existing installations

The app stores its encrypted database in `~/Library/Application Support/local.spending.dashboard/`. Plaid credentials, bank access tokens, and the database key are stored in macOS Keychain. Bank data flows between this Mac, Plaid, and the authorized institution. There is no app-operated cloud service.

Keep your database and Keychain together when backing up. Never share database files, tokens, real transaction screenshots, or credentials in an issue or pull request.

Existing installations retain the same bundle identifier, storage location, credentials, corrections, notes, and links. Portable settings are initialized once. An optional private `legacy-settings.json` beside the database supplies an existing tracking start and exact home parking description during upgrade. It is consumed locally and never belongs in this repository. Existing users skip first-launch setup when a connection is already stored.

## Preview and development

```sh
npm ci
npm run dev          # browser preview with fictional data
npm run desktop      # native development app
npm test
npm run test:native
npm run package
```

Browser preview uses an isolated sample adapter. It cannot connect banks. Native development uses your installed app’s data location and Keychain, so use a separate macOS test user for isolated native onboarding tests. The screenshot above uses sample data.

Source directories are `src/` for the interface and sample adapter, `src-tauri/src/` for accounting, storage, bank imports and scheduling, and `tests/` for frontend checks. Commit both dependency lockfiles. CI builds and tests with synthetic data on macOS.

## Troubleshooting

- **Invalid credentials** — check the Client ID, matching Production secret, environment, and Transactions access in your Plaid Dashboard. Sandbox credentials only connect test accounts.
- **Authorization interrupted** — cancel the waiting session in Connections and try again. Use Reconnect for an existing bank.
- **History importing** — leave the app running. Per-bank freshness and import status distinguish incomplete history from an empty month.
- **Keychain prompt** — approve your own rebuilt Spending app using your Mac password. Always Allow can prevent repeated prompts for that build. Rebuilding can change its identity and trigger authorization again.
- **Cannot unlock existing storage** — restore the matching Keychain key. The app preserves the database rather than replacing it.
- **Bank unavailable or unsupported** — check the error and your Plaid access. There is no automatic paid-provider switch.

Automated checks cover accounting and persistence using sample data. Live bank authorization, provider history completeness, next-day updates, and real sleep/wake behavior require observation on an authorized user’s Mac.

## Contributing and license

Open an issue with synthetic reproduction steps and redact private information. Changes are committed and pushed on request. MIT licensed. See [LICENSE](LICENSE).
