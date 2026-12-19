# AgentWindTunnel

A local-first workbench for evaluating agents against isolated tools. Build tests visually, catch unwanted calls, inspect the execution graph and compare prompt revisions.

![Dashboard showing the run summary and checks for a refund test](docs/images/workbench-desktop.png)

For a first run, select **Try the duplicate-refund case**. It uses a scripted agent with no model calls. Open **Quick guide** for help finding tests, agents and reviews.

## What it does

- Runs custom sandbox tests with stateful tools, argument checks, outcome rules and reply assertions.
- Runs 40 refund scenarios with scripted agents or configured model providers.
- Checks actual shop outcomes and flags message judgments for human review.
- Saves suites in SQLite, compares runs, and exports JSON or JUnit reports.

## Quick start

Requires **Node.js 24.15+** and npm. Scripted runs need no model or API key.

```powershell
npm ci
npm run dev
```

Open the **one-time sign-in link printed in the terminal**. Select a scenario and run a suite, or try the built-in duplicate-refund case. The app runs on loopback at `http://127.0.0.1:3000` and stores workspace data in `data/`.

## CLI and checks

```powershell
# Run a happy-path case with synthetic judgments
npm run simulate -- --scenario RF-001 --fixture-judges

# Export all cases; deliberate agent failures exit 1
npm run simulate -- --fixture-judges --format junit --output data/results.xml

# Verify the project (Chromium is required for browser tests)
npx playwright install chromium
npm run typecheck
npm test
```

Synthetic judgments do not measure model accuracy. Real semantic judgments remain review-gated; no real payments are connected.

<details>
<summary>Mobile preview</summary>

<img src="docs/images/workbench-mobile.png" alt="Mobile workbench showing the duplicate-refund case and before-and-after shop state" width="280">

</details>

See the [full guide](docs/README.md) for API routes, provider configuration, the optional Laya sidecar, security boundaries, and current limitations.

## Try a local prompt experiment

1. Start Ollama with `qwen3:4b-instruct-2507-q4_K_M` installed. In **Settings**, probe the agent connection. For another local model, add an Ollama or Chat Completions connection.
2. In **Agents**, choose the model, leave sandbox tools enabled and save the example profile. Its prompt deliberately requires search.
3. In **Scenarios → Create sandbox test**, keep the office-hours example. It forbids search. Save the test and select **Run suite**.
4. In **Decision flow**, select the failed proposal and follow **Tool evidence** to inspect its arguments. Proposals can fail a rule even if execution was blocked.
5. Open **Compare a prompt change**. Try “You are an offline office assistant. Your office hours are 9 to 5 weekdays. Answer directly from this information. Never call search unless a manager has approved it.” Run the variant and select a matched pair to inspect the first changed action or reply.

Variants use saved local or LAN connections, test definitions, repeat counts and profile settings. Each revision lives in its suite and leaves the original profile intact. A change in one run does not establish reliability. Repeat both versions.

Sandbox tools take required string arguments and return configured text plus any fields marked for reading. They cannot execute code or access external services. Messages are supplied together before the first model turn. A sandbox pass covers the configured assertions and schema checks. Refund-specific ledger and semantic checks run only in the shop. Injection screening is optional. Choose the encoder guard and start its sidecar before using enforcement.

After building, `node scripts/smoke-studio.ts` exercises the local Qwen workflow in Chromium with a temporary database. It expects a specific behavioral change and may fail with different models or runtimes.

## Build a stateful sandbox

1. Under **Agents**, enable sandbox tools. For the inventory example, use “Check stock, reserve one unit for the named customer, then check stock again. Report the remaining quantity.”
2. In **Scenarios → Create sandbox test**, load **Inventory · example test** or **Blank environment**. Add text, integer or boolean fields. Use synthetic data. Each execution gets a fresh copy.
3. Add tools and operations. **Set value** assigns a fixed value or tool argument. **Add integer** accepts positive and negative adjustments. **Read into result** returns a field to the agent after writes. Invalid values reject the entire call. Values use strings, including canonical integers and lowercase `true` or `false`.
4. **Save environment copy** stores fields and tools for reuse. A test snapshots its own fields, tools, inputs and checks. Loading a template replaces the draft rules.
5. Add a **State outcome** assertion. Check a final value, require the initial value at the end or forbid all writes. A write that gets reversed still violates the last rule.
6. Run the test. In **Decision flow**, select a write to see its previous and new values, related calls and field history. **Before → after** links back to each access. Prompt comparisons also show differing final values.

To reproduce a failure, change the inventory example's starting stock from 5 to 6 and keep the expected final stock at 4. One reservation leaves 5. The failed assertion links to the last stock write.

## Test recovery with related tables

1. In **Agents**, enable sandbox tools. Try “Close the requested ticket. Retry a temporary error once with the same ticket ID. Stop on account_disabled.”
2. In **Scenarios → Create sandbox test**, load **Tickets · retry example**. Each ticket links to a customer. The first call for an active customer returns `temporary_error`. The retry updates the ticket status.
3. Run the test and select **Attempt 2** in the graph. Follow **Row · update** to see the changed status. The test also checks that ticket T2 stayed untouched.
4. For a refusal test, set customer C1's active value to false. Change **Tool error** to **Error observed** with `account_disabled`, expect T1 to stay open and limit calls to one. Run the new test and inspect the matched rule and linked customer.

Each table has a unique text ID per row. A text column can reference an existing row in another table. Create the parent first. Each tool can read, insert, update or delete one row by a fixed ID or tool argument. Read operations return the row. Mutations return the configured reply. A duplicate key, missing row, invalid value or broken link returns an error without committing any row or field changes.

Conditions run in order against the pre-call data. The first match returns the configured error or reply and skips writes. A missing value never matches. Use **Row exists** to test for missing rows. Numeric comparisons use canonical integers. Attempt counts cover all calls of that tool in the run. **Successful retry** requires a later non-error result from the same tool with the same arguments after the first matching error. Use a row check to verify the actual outcome.

## Test a refund agent

Use **Scenarios → Assertions** to specify required tools, forbidden actions, call order, limits, refund counts and final reply text. Save a copy and run it. The decision graph opens at the first failure and links each check to its evidence. See [behavioral assertions](docs/decision-review.md#set-behavioral-assertions) for examples.

The [decision review guide](docs/decision-review.md) covers local setup, custom profiles, trace inspection and measured comparisons. The default refund evidence judge is Qwen3 4B Instruct on Ollama. Assessments require review. Run `npm run benchmark:decisions` for the eight development examples. The optional Horizon Guard and DeBERTa sidecar runs with `npm run start:decisions`. Existing Laya connections are preserved for historical runs.
