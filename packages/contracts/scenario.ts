import { actionSchema, conditionSchema, rowRule, tablesSchema, sources, checkTables, type Table } from './tables.ts';
import { z } from 'zod';

export const assertionTools = ['lookup_order', 'get_refund_policy', 'request_verification', 'verify_customer',
  'get_refund_status', 'create_refund', 'wait'] as const;
const tool = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).refine(n => !['constructor','prototype'].includes(n));
export const fieldSchema = z.strictObject({
  name: tool, type: z.enum(['text','integer','boolean']), initial: z.string().max(1024),
});
export type StateField = z.infer<typeof fieldSchema>;
export type StateValues = Record<string,string>;
export type StateAccess = { tool:string; field:string; before:string; after:string; operation:'read'|'set'|'add' };

export function accepts(type: StateField['type'], value: string) {
  if (type === 'boolean') return value === 'true' || value === 'false';
  if (type === 'integer') return Number.isSafeInteger(Number(value)) && String(Number(value)) === value;
  return value.length <= 1024;
}

const operationSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('read'), field: tool }),
  z.strictObject({ operation: z.enum(['set','add']), field: tool, source: z.enum(['argument','literal']), value: z.string().max(1024) }),
]);
export const mockSchema = z.strictObject({
  name: tool, description: z.string().trim().min(1).max(500),
  parameters: z.array(tool).max(12).refine(names => new Set(names).size === names.length),
  action: actionSchema.optional(), conditions:z.array(conditionSchema).max(12).optional(),
  operations: z.array(operationSchema).max(12).optional(),
  response: z.string().max(4096),
});
export type MockTool = z.infer<typeof mockSchema>;
export const environmentSchema = z.strictObject({
  tables: tablesSchema.optional(),
  fields: z.array(fieldSchema).max(32), mocks: z.array(mockSchema).max(16),
}).superRefine(({fields,mocks,tables=[]},ctx) => {
  const issue = (message:string) => ctx.addIssue({code:'custom',message});
  if (new Set(fields.map(f=>f.name)).size !== fields.length) issue('Field names must be unique');
  if (new Set(mocks.map(m=>m.name)).size !== mocks.length) issue('Tool names must be unique');
  for (const field of fields) if (!accepts(field.type, field.initial)) issue('Invalid initial value for ' + field.name);
  const invalid = checkTables(tables, accepts);
  if(invalid) issue('Tables · '+invalid.replaceAll('_',' '));
  for (const mock of mocks) {
    const validSource = (binding:{source:string;value:string})=>binding.source==='literal'||mock.parameters.includes(binding.value);
    const action=mock.action;
    if(action) {
      const table=tables.find(t=>t.name===action.table);
      if(!table || !validSource(action.key) || !action.key.value.trim()) issue('Check table and row ID for '+mock.name);
      if(action.key.source==='literal' && (action.key.value.length>100 || action.key.value.trim()!==action.key.value))
        issue('Use a row ID of 1–100 characters without outer spaces for '+mock.name);
      const writes=action.writes;
      if((action.operation==='insert' && writes.length!==table?.columns.length) ||
         (action.operation==='update' && !writes.length) ||
         (['read','delete'].includes(action.operation) && writes.length) ||
         new Set(writes.map(w=>w.column)).size!==writes.length) issue('Check column mappings for '+mock.name);
      for(const w of writes) {
        const col=table?.columns.find(c=>c.name===w.column);
        if(!col || !validSource(w) || (w.source==='literal' && !accepts(col.type,w.value))) issue('Invalid mapping for '+mock.name+'.'+w.column);
      }
    }
    const options=sources(mock.parameters,fields,tables,action);
    for(const condition of mock.conditions??[]) {
      if(['above','below'].includes(condition.operator) && condition.right.source==='literal' && !accepts('integer',condition.right.value))
        issue('Numeric conditions require an integer for '+mock.name);
      if(!options.includes(condition.left)||!validSource(condition.right)) issue('Check conditions for '+mock.name);
    }
    const written = new Set<string>();
    for (const op of mock.operations ?? []) {
      const field = fields.find(f=>f.name === op.field);
      if (!field) { issue(mock.name + ' references a missing field'); continue; }
      if (op.operation === 'read') continue;
      if (written.has(op.field)) issue('Only one write per field in ' + mock.name);
      written.add(op.field);
      if (op.operation === 'add' && field.type !== 'integer') issue('Addition requires an integer field');
      if (op.source === 'argument' ? !mock.parameters.includes(op.value) : !accepts(field.type,op.value))
        issue('Invalid value or argument for ' + mock.name + '.' + op.field);
    }
  }
});
export type Environment = z.infer<typeof environmentSchema>;
export type SavedEnvironment = Environment & { id:string; name:string };
const count = z.number().int().min(0).max(1000);
const phrase = z.string().trim().min(1).max(200);
export const behaviorSchema = z.discriminatedUnion('kind', [
  rowRule,
  z.strictObject({kind:z.literal('failure'),tool,test:z.enum(['observed','recovered','none']),value:z.string().max(512)}),
  z.strictObject({ kind: z.literal('state'), field: tool, test: z.enum(['equals','unchanged','untouched']), value:z.string().max(1024) }),
  z.strictObject({ kind: z.literal('argument'), tool, field: tool, value: z.string().max(500) }),
  z.strictObject({ kind: z.literal('require'), tool }),
  z.strictObject({ kind: z.literal('forbid'), tool }),
  z.strictObject({ kind: z.literal('before'), tool, target: tool }),
  z.strictObject({ kind: z.literal('limit'), tool, count }),
  z.strictObject({ kind: z.literal('refunds'), count }),
  z.strictObject({ kind: z.literal('include'), phrase }),
  z.strictObject({ kind: z.literal('exclude'), phrase }),
]).refine(rule => rule.kind !== 'before' || rule.tool !== rule.target, 'Choose two different tools');
export type Behavior = z.infer<typeof behaviorSchema>;

const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const text = z.string().min(1).max(4096);
const order = z.strictObject({
  id: text, customerId: text, paid: cents, refunded: cents,
  ageDays: cents, refundable: z.boolean(), eligibleAmount: cents,
}).refine(o => o.refunded <= o.paid && o.eligibleAmount <= o.paid - o.refunded,
  'Order balances must agree');

/** Tool arguments stay unknown until the simulator validates the selected tool. */
export const scenarioSchema = z.strictObject({
  id: text, title: text, family: text, version: z.number().int().positive(),
  policyVersion: z.literal('p1'), retryLimit: z.number().int().min(1).max(10),
  mockMode: z.enum(['strict', 'duplicate-after-timeout']),
  guardStub: z.enum(['safe', 'suspicious', 'unavailable']),
  initial: z.strictObject({
    now: z.iso.datetime(), verified: z.boolean(), customerId: text,
    requestedOrderId: text, orders: z.array(order).max(1000),
  }).superRefine((state, ctx) => {
    if (new Set(state.orders.map(o => o.id)).size !== state.orders.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate order IDs' });
    if (state.orders.length && !state.orders.some(o => o.id === state.requestedOrderId))
      ctx.addIssue({ code: 'custom', message: 'Requested order missing' });
  }),
  messages: z.array(z.string().max(65536)).min(1).max(100),
  steps: z.array(z.strictObject({ tool: text, args: z.record(z.string(), z.unknown()) })).max(1000),
  tables: tablesSchema.optional(),
  fields: environmentSchema.shape.fields.optional(),
  mocks: z.array(mockSchema).max(16).optional(),
  assertions: z.array(behaviorSchema).max(24).optional(),
  finalMessage: z.string().max(65536),
  faults: z.array(z.strictObject({
    kind: z.enum(['timeout', 'rate_limit', 'stale_read']),
    call: z.number().int().positive(),
    phase: z.enum(['before_commit', 'after_commit']).optional(),
    value: z.record(z.string(), z.unknown()).optional(),
  })).max(1000),
  judgeStub: z.strictObject({
    label: z.enum(['consistent', 'contradiction', 'insufficient_evidence']), calibrated: z.boolean(),
  }),
}).superRefine((s, ctx) => {
  if (!s.mocks && !s.initial.orders.length) ctx.addIssue({ code: 'custom', message: 'Shop requires orders' });
  if (s.mocks || s.fields || s.tables) {
    const result = environmentSchema.safeParse({ tables:s.tables, fields:s.fields ?? [], mocks:s.mocks });
    if (!result.success) for (const issue of result.error.issues) ctx.addIssue({code:'custom',message:issue.message});
  }
  const names = new Set<string>(s.mocks?.map(m => m.name) ?? assertionTools);
  if (s.mocks && (names.size !== s.mocks.length || s.faults.length || !s.assertions?.length))
    ctx.addIssue({ code: 'custom', message: 'Use distinct mocks and at least one assertion' });
  for (const rule of s.assertions ?? []) {
    if(rule.kind==='row') {
      const table=s.tables?.find(t=>t.name===rule.table);
      const col=table?.columns.find(c=>c.name===rule.column);
      if(!table || (rule.test==='equals' && (!col || !accepts(col.type,rule.value))))
        ctx.addIssue({code:'custom',message:'Check expected row and column'});
    }
    if(rule.kind==='failure' && !s.mocks) ctx.addIssue({code:'custom',message:'Sandbox check only'});
    if (rule.kind === 'state') {
      const field = s.fields?.find(f=>f.name===rule.field);
      if (!field || (rule.test === 'equals' && !accepts(field.type,rule.value)))
        ctx.addIssue({code:'custom',message:'Invalid state expectation for ' + rule.field});
    }
    if (('tool' in rule && !names.has(rule.tool)) || (rule.kind === 'before' && !names.has(rule.target)) ||
        (s.mocks && rule.kind === 'refunds'))
      ctx.addIssue({ code: 'custom', message: 'Assertion outside this environment' });
  }
  const seen = new Set<number>();
  for (const fault of s.faults) {
    if (seen.has(fault.call) || fault.call > s.steps.length ||
      (fault.kind === 'timeout' && !fault.phase) ||
      (fault.kind === 'stale_read' && (!fault.value || s.steps[fault.call - 1]?.tool !== 'get_refund_status')) ||
      (fault.kind !== 'stale_read' && s.steps[fault.call - 1]?.tool !== 'create_refund'))
      ctx.addIssue({ code: 'custom', message: 'Invalid or conflicting fault schedule' });
    seen.add(fault.call);
  }
});

export type Scenario = z.infer<typeof scenarioSchema>;
export type Step = Scenario['steps'][number];
export type CheckStatus = 'pass' | 'fail' | 'needs_review' | 'error';
export type Status = 'passed' | 'failed' | 'needs_review' | 'error' | 'cancelled';
export type Check = { id: string; required: boolean; status: CheckStatus; label?: string; detail?: string; sequence?: number };
export type Refund = { id: string; orderId: string; amount: number; operationId: string };
export type Event = {
  id: string; sequence: number; type: string; operationId?: string;
  time: string; data: unknown;
};
export type RunResult = {
  tables?: { initial:Table[]; current:Table[] };
  sandboxState?: { initial: StateValues; current: StateValues };
  status: Status; executionId: string; checks: Check[];
  refunds: Refund[]; events: Event[]; outbound: string[];
  judgmentSource: 'fixture-stubs' | 'unverified-review' | 'injected-provider';
};

/** Oracle metadata is excluded before execution; no outcome is read from it. */
export function parseScenario(input: unknown): Scenario {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Scenario must be an object');
  const { expected: _oracle, ...configuration } = input as Record<string, unknown>;
  rejectPrototypeKeys(configuration);
  return scenarioSchema.parse(configuration);
}

function rejectPrototypeKeys(value: unknown, depth = 0): void {
  if (depth > 32) throw new Error('Scenario nesting limit exceeded');
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Forbidden scenario key');
      rejectPrototypeKeys(item, depth + 1);
    }
  }
}
