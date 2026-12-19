import { planCall } from './tables.ts';
import { randomUUID } from 'node:crypto';
import { accepts, type MockTool, type Step, type StateField, type StateAccess } from '../contracts/scenario.ts';
import { append, fail, type ShopState } from './shop.ts';

/** Validate the full call before publishing changes. Reads return post-write values. */
export function invokeMock(state: ShopState, mocks: MockTool[], step: Step, fields: StateField[] = []) {
  const id = randomUUID();
  const mock = mocks.find(m => m.name === step.tool);
  append(state, 'tool_called', { tool: step.tool, args: step.args }, id);
  if (!mock || Object.keys(step.args).length !== mock.parameters.length ||
      mock.parameters.some(key => !Object.hasOwn(step.args, key) || typeof step.args[key] !== 'string')) {
    fail(state, 'tool_schema');
    append(state, 'tool_result', { error: 'invalid_arguments' }, id);
    return;
  }
  const plan=planCall(state,mock,step.args as Record<string,string>,id);
  if(plan.stop) return;
  const next = { ...state.values };
  const changes: StateAccess[] = [];
  const reads: Record<string,string> = {};
  for (const op of mock.operations ?? []) {
    if (op.operation === 'read') continue;
    const field = fields.find(f=>f.name===op.field)!;
    const before = next[op.field];
    const input = op.source === 'argument' ? step.args[op.value] as string : op.value;
    const after = op.operation === 'add' ? String(Number(before) + Number(input)) : input;
    if (!accepts(field.type,input) || !accepts(field.type,after)) {
      fail(state,'tool_schema');
      append(state,'tool_result',{error:'invalid_state_value',field:op.field,expected:field.type},id);
      return;
    }
    next[op.field] = after;
    changes.push({tool:mock.name,field:op.field,before,after,operation:op.operation});
  }
  if(plan.tables) state.tables=plan.tables;
  if(plan.event) append(state,plan.event.operation==='read'?'row_read':'row_written',plan.event,id);
  state.values = next;
  for (const change of changes) append(state,'state_written',change,id);
  for (const op of mock.operations ?? []) {
    if (op.operation !== 'read') continue;
    const value = next[op.field];
    reads[op.field] = value;
    append(state,'state_read',{tool:mock.name,field:op.field,before:value,after:value,operation:'read'},id);
  }
  append(state, 'tool_result', { result: mock.response, ...(plan.event?.operation==='read'?{row:plan.event.after}:{}), ...(Object.keys(reads).length ? {values:reads} : {}) }, id);
}
