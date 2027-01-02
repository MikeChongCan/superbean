export const SAMPLES = {
  portfolio: {
    label: 'Multi-file Portfolio',
    entry: '/main.bean',
    editable: false,
    files: {
      '/main.bean': `option "title" "Personal Portfolio 2026"
option "operating_currency" "USD"

include "accounts.bean"
include "2026/activity.bean"

2026-01-31 price AAPL 192.40 USD
2026-02-28 price AAPL 198.15 USD
2026-03-31 price EUR 1.11 USD

2026-03-31 balance Assets:Checking 12678.00 USD
2026-03-31 balance Assets:Brokerage:AAPL 12 AAPL
`,
      '/accounts.bean': `; Chart of accounts and commodities
2026-01-01 commodity USD
2026-01-01 commodity EUR
2026-01-01 commodity AAPL

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Assets:Brokerage:Cash USD
2026-01-01 open Assets:Brokerage:AAPL AAPL
2026-01-01 open Liabilities:CreditCard USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Income:Salary USD
2026-01-01 open Income:Dividends USD
2026-01-01 open Expenses:Housing:Rent USD
2026-01-01 open Expenses:Food:Groceries USD
2026-01-01 open Expenses:Food:Coffee USD
2026-01-01 open Expenses:Travel USD,EUR
2026-01-01 open Expenses:Utilities USD
`,
      '/2026/activity.bean': `; Q1 2026 activity with lots, currencies, and tags
2026-01-01 * "Opening balance"
  Assets:Checking 10000.00 USD
  Assets:Savings 15000.00 USD
  Assets:Brokerage:Cash 5000.00 USD
  Equity:Opening -30000.00 USD

2026-01-05 * "Acme Corp" "January payroll" #recurring
  Assets:Checking 4200.00 USD
  Income:Salary -4200.00 USD

2026-01-06 * "Greenline Apartments" "January rent" #recurring
  Expenses:Housing:Rent 2100.00 USD
  Assets:Checking -2100.00 USD

2026-01-10 * "Corner Market" "Weekly groceries"
  Expenses:Food:Groceries 148.50 USD
  Liabilities:CreditCard -148.50 USD

2026-01-15 * "Brokerage" "Buy Apple shares"
  Assets:Brokerage:AAPL 12 AAPL {185.00 USD, 2026-01-15}
  Assets:Brokerage:Cash -2220.00 USD

2026-01-19 * "Bluebird Roasters" "Pour-over coffee"
  Expenses:Food:Coffee 6.50 USD
  Liabilities:CreditCard -6.50 USD

2026-02-05 * "Acme Corp" "February payroll" #recurring
  Assets:Checking 4200.00 USD
  Income:Salary -4200.00 USD

2026-02-06 * "Greenline Apartments" "February rent" #recurring
  Expenses:Housing:Rent 2100.00 USD
  Assets:Checking -2100.00 USD

2026-02-14 * "Apple Inc." "Quarterly dividend"
  Assets:Brokerage:Cash 3.00 USD
  Income:Dividends -3.00 USD

2026-02-20 * "Eurostar" "Weekend rail ticket" #trip-2026
  Expenses:Travel 180.00 EUR @ 1.10 USD
  Liabilities:CreditCard -198.00 USD

2026-02-25 * "Metro Electric" "Monthly power" #recurring
  Expenses:Utilities 94.00 USD
  Assets:Checking -94.00 USD

2026-03-01 * "Credit Card" "Pay statement balance"
  Liabilities:CreditCard 353.00 USD
  Assets:Checking -353.00 USD

2026-03-05 * "Acme Corp" "March payroll" #recurring
  Assets:Checking 4200.00 USD
  Income:Salary -4200.00 USD

2026-03-06 * "Greenline Apartments" "March rent" #recurring
  Expenses:Housing:Rent 2100.00 USD
  Assets:Checking -2100.00 USD

2026-03-14 * "Harbor Market" "Groceries"
  Expenses:Food:Groceries 164.00 USD
  Assets:Checking -164.00 USD

2026-03-18 * "Bluebird Roasters" "Latte and pastry"
  Expenses:Food:Coffee 11.00 USD
  Assets:Checking -11.00 USD

2026-03-22 * "Auto-transfer" "Build emergency reserve"
  Assets:Savings 3000.00 USD
  Assets:Checking -3000.00 USD

2026-03-28 * "Credit Card" "Streaming bundle" #recurring
  Expenses:Utilities 22.00 USD
  Liabilities:CreditCard -22.00 USD
`,
    },
  },
  plugin: {
    label: 'Sample ledger',
    entry: '/main.bean',
    editable: false,
    files: {
      '/main.bean': `option "title" "Sample Ledger"
option "operating_currency" "USD"
plugin "sample"

2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-01 * "Opening balance"
  Assets:Cash  100.00 USD
  Assets:Savings  20.00 USD
  Equity:Opening  -120.00 USD
2026-01-02 * "Coffee"
  Expenses:Food  18.00 USD
  Assets:Cash  -18.00 USD
`,
    },
    plugins: {
      files: {
        'sample.py': `__plugins__ = ("mark_coffee",)
def mark_coffee(entries, options_map):
    return [
        entry._replace(narration="Coffee (processed by plugin)")
        if getattr(entry, "narration", None) == "Coffee" else entry
        for entry in entries
    ], []
`,
      },
    },
  },
  playground: {
    label: 'Editable Playground',
    entry: '/ledger.bean',
    editable: true,
    files: {
      '/ledger.bean': `option "title" "Sandbox Ledger"
option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Income:Freelance USD
2026-01-01 open Expenses:Coffee USD
2026-01-01 open Expenses:Software USD

; Try editing amounts below or click Format to align columns with WASM.
2026-01-01 * "Starting balance"
  Assets:Checking 1200.00 USD
  Equity:Opening -1200.00 USD

2026-01-03 * "Client" "API consulting"
  Assets:Checking 650 USD
  Income:Freelance -650.00 USD

2026-01-04 * "Roastery" "Morning espresso"
  Expenses:Coffee 5.50 USD
  Assets:Checking -5.50 USD

2026-01-08 * "Cloud Host" "Monthly server"
  Expenses:Software 24.00 USD
  Assets:Checking -24.00 USD
`,
    },
  },
};

export const BQL_PRESETS = [
  {
    label: 'Balances',
    sql: 'SELECT account, sum(position) AS total GROUP BY account ORDER BY account',
  },
  {
    label: 'Expenses',
    sql: "SELECT account, sum(position) AS total WHERE account ~ '^Expenses:' GROUP BY account ORDER BY account",
  },
  {
    label: 'Recent',
    sql: 'SELECT date, payee, narration, position ORDER BY date DESC LIMIT 20',
  },
  {
    label: 'Holdings',
    sql: "SELECT account, sum(cost(position)) AS cost_basis WHERE account ~ '^Assets:' GROUP BY account ORDER BY account",
  },
  {
    label: 'Accounts',
    sql: 'SELECT account FROM #accounts ORDER BY account',
  },
];
