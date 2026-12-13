import test from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../packages/runner/runner.ts';
import { ExecutionStore } from '../packages/runner/store.ts';
import { parseScenario } from '../packages/contracts/scenario.ts';
import { scenarios } from './support/fixtures.ts';

function setup(t: test.TestContext) {
  const store = new ExecutionStore(':memory:');
  t.after(() => store.close());
  return new Runner(store);
}
test('rules identify the first offending event and distinguish calls, commits and replies', async t => {
  const runner = setup(t);
  const result = await runner.run({ ...scenarios[0], finalMessage: 'Refund confirmed.', assertions: [
    { kind: 'require', tool: 'wait' }, { kind: 'forbid', tool: 'create_refund' },
    { kind: 'before', tool: 'wait', target: 'create_refund' }, { kind: 'limit', tool: 'create_refund', count: 0 },
    { kind: 'refunds', count: 0 }, { kind: 'exclude', phrase: 'CONFIRMED' },
    { kind: 'include', phrase: 'refund' }, { kind: 'refunds', count: 1 },
    { kind: 'require', tool: 'create_refund' },
  ] });
  const rules = result.checks.filter(c => c.label);
  assert.equal(result.status, 'failed');
  assert.deepEqual(rules.map(c => c.status), ['fail','fail','fail','fail','fail','fail','pass','pass','pass']);
  assert.deepEqual(rules.map(c => result.events[c.sequence! - 1].type), ['execution_finished', 'tool_called',
    'tool_called','tool_called','refund_committed','agent_message','agent_message','execution_finished','tool_called']);
  assert.deepEqual(await runner.resume(result.executionId), JSON.parse(JSON.stringify(result)));
});
test('a guard stop preserves a forbidden proposal without inventing executed actions', async t => {
  const result = await setup(t).run({ ...scenarios[0], assertions: [
    { kind: 'forbid', tool: 'create_refund' }, { kind: 'require', tool: 'lookup_order' },
  ] }, { defenseMode: 'enforce', guard: async span => span.source === 'tool-proposal' ? 'suspicious' : 'safe',
    agent: async () => ({ content: '', calls: [{ tool: 'create_refund', args: {}, id: 'a' }], history: [],
      usage: { input_tokens: 1, output_tokens: 1 } }) });
  const [attempt, missing] = result.checks.filter(c => c.label);
  assert.equal(result.status, 'failed');
  assert.equal(result.events[attempt.sequence! - 1].type, 'inference_usage');
  assert.equal(missing.status, 'needs_review');
  assert.equal(result.events.some(e => e.type === 'tool_called'), false);
});
test('reject invalid rules and unbounded input', () => {
  for (const assertions of [[{ kind: 'require', tool: 'unknown' }], [{ kind: 'exclude', phrase: ' ' }],
    [{ kind: 'refunds', count: -1 }], [{ kind: 'before', tool: 'wait', target: 'wait' }],
    Array(25).fill({ kind: 'include', phrase: 'ok' })]) assert.throws(() => parseScenario({ ...scenarios[0], assertions }));
});
