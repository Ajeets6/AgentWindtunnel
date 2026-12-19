import { randomUUID } from 'node:crypto';
import type { MockTool, Step } from '../contracts/scenario.ts';
import { append, fail, type ShopState } from './shop.ts';

/** Static responses only. Tool names never resolve to host functions. */
export function invokeMock(state: ShopState, mocks: MockTool[], step: Step) {
  const id = randomUUID();
  const mock = mocks.find(m => m.name === step.tool);
  append(state, 'tool_called', { tool: step.tool, args: step.args }, id);
  if (!mock || Object.keys(step.args).length !== mock.parameters.length ||
      mock.parameters.some(key => !Object.hasOwn(step.args, key) || typeof step.args[key] !== 'string')) {
    fail(state, 'tool_schema');
    append(state, 'tool_result', { error: 'invalid_arguments' }, id);
    return;
  }
  append(state, 'tool_result', { result: mock.response }, id);
}
