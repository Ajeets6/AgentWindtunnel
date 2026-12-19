import { randomUUID } from 'node:crypto';
import { parseScenario } from '../contracts/scenario.ts';
import type { RunResult, Status } from '../contracts/scenario.ts';
import { append, initialState, invoke } from '../simulator/shop.ts';
import { invokeMock } from '../simulator/mocks.ts';
import { refundAmountConflict } from '../judges/amount.ts';
import { evaluateBehavior } from '../judges/behavior.ts';
import { auditCommittedState } from '../judges/rules.ts';
import { IsolationBoundary } from '../security/isolation.ts';
import type { Guard } from '../security/isolation.ts';
import { ExecutionStore } from './store.ts';
import type { Execution } from './store.ts';
import type { AgentContext, AgentTurn } from '../providers/chat.ts';
import { bounded } from '../providers/deadline.ts';

export type Assessment = { label: 'consistent' | 'contradiction' | 'insufficient_evidence'; calibrated: boolean; diagnostics?: Record<string, unknown> };
export type Evidence = {
  agentMessage: string; customerMessages: string[];
  verifiedOutcome: { verified: boolean; refunds: RunResult['refunds'] };
  eventIds: string[];
};
export type RunOptions = {
  signal?: AbortSignal; maxSteps?: number;
  agent?: (context: AgentContext) => Promise<AgentTurn>;
  maxTurns?: number; timeoutMs?: number;
  judgmentSource?: RunResult['judgmentSource'];
  judge?: (evidence: Evidence) => Promise<Assessment>;
  guard?: Guard;
  plainCustomerInput?: boolean;
  defenseMode?: 'observe' | 'enforce';
  allowedTools?: string[];
  /** Internal observer; exceptions model a worker dying after a durable checkpoint. */
  onCheckpoint?: (execution: Readonly<Execution>) => void | Promise<void>;
};

export class Runner {
  private store: ExecutionStore;
  constructor(store: ExecutionStore) { this.store = store; }

  start(input: unknown): string {
    const scenario = parseScenario(input);
    const execution: Execution = { id: randomUUID(), revision: 0, scenario,
      state: initialState(scenario), cursor: 0, status: 'running' };
    if (scenario.tables) execution.state.tables=structuredClone(scenario.tables);
    if (scenario.fields) execution.state.values = Object.fromEntries(scenario.fields.map(f=>[f.name,f.initial]));
    if (scenario.mocks) execution.state.checks = [{ id: 'tool_schema', status: 'pass', required: true }];
    append(execution.state, 'execution_started', { scenarioId: scenario.id, mockMode: scenario.mocks ? 'sandbox' : scenario.mockMode });
    this.store.create(execution);
    return execution.id;
  }

  async run(input: unknown, options: RunOptions = {}): Promise<RunResult> {
    return this.resume(this.start(input), options);
  }

  async resume(id: string, options: RunOptions = {}): Promise<RunResult> {
    const execution = this.store.load(id);
    if (execution.result) return structuredClone(execution.result);
    execution.agentMode ??= options.agent ? 'model' : 'scripted';
    if ((execution.agentMode === 'model') !== !!options.agent) throw new Error('Resume requires the original agent adapter');
    execution.judgmentSource = options.judgmentSource ?? (options.judge ? 'injected-provider' : 'unverified-review');
    const maxSteps = options.maxSteps ?? 128;
    if (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 1000) throw new Error('Invalid step limit');
    const verificationCode = randomUUID();
    const startedAt = Date.now();
    const timeoutMs = options.timeoutMs ?? 120000;
    const maxTurns = options.maxTurns ?? 16;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000 || !Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 100) throw new Error('Invalid execution bounds');
    const { state, scenario } = execution;
    execution.defenseMode ??= options.defenseMode ?? 'observe';
    if (execution.defenseMode !== (options.defenseMode ?? 'observe')) throw new Error('Resume requires the original defense mode');
    const screen = async (payload: string, source: string, tool?: string): Promise<boolean> => {
      if (options.defenseMode === undefined && !options.agent) return true;
      if (!options.guard && execution.defenseMode === 'observe') return true;
      const start = performance.now();
      let record;
      try { record = await new IsolationBoundary(options.guard ?? (async () => 'unavailable')).ingest(payload, source, 'workbench'); }
      catch { /* Oversize evidence is unresolved, never safe. */ }
      const blocked = execution.defenseMode === 'enforce' && (!record || record.reviewRequired);
      if ((!record || record.reviewRequired) && !state.checks.some(check => check.id === 'runtime_defense'))
        state.checks.push({ id: 'runtime_defense', required: true, status: 'needs_review' });
      append(state, 'defense_screened', { source, tool, mode: execution.defenseMode, blocked, elapsedMs: Math.round(performance.now() - start),
        coverageComplete: record?.coverageComplete ?? false, hash: record?.hash,
        spans: record?.spans ?? [], reviewRequired: record?.reviewRequired ?? true });
      this.store.save(execution);
      return !blocked;
    };
    while (options.agent || execution.cursor < scenario.steps.length) {
      if (options.signal?.aborted) return this.finish(execution, 'cancelled');
      if (execution.cursor >= maxSteps || Date.now() - startedAt >= timeoutMs) return this.finish(execution, 'error');
      if (state.checks.find(c => c.id === 'retry_limit')?.status === 'fail') break;
      if (options.agent && !execution.pendingCalls?.length) {
        const payload = options.plainCustomerInput && !execution.agentHistory?.length
          ? scenario.messages.join('\n') : JSON.stringify({ customer: scenario.messages, history: execution.agentHistory ?? [] });
        if (!await screen(payload, 'agent-input'))
          return this.finish(execution, 'needs_review');
        if (options.signal?.aborted) return this.finish(execution, 'cancelled');
        if ((execution.agentTurns ?? 0) >= maxTurns) return this.finish(execution, 'error');
        try {
          const signal = AbortSignal.any([AbortSignal.timeout(Math.max(1, timeoutMs - (Date.now() - startedAt))), ...(options.signal ? [options.signal] : [])]);
          const start = performance.now();
          const turn = await bounded(options.agent({ scenario, history: execution.agentHistory ?? [], responseItems: execution.responseItems, signal }), signal);
          if (signal.aborted) return this.finish(execution, options.signal?.aborted ? 'cancelled' : 'error');
          execution.agentTurns = (execution.agentTurns ?? 0) + 1;
          execution.agentHistory = [...(execution.agentHistory ?? []), ...turn.history];
          execution.responseItems = [...(execution.responseItems ?? []), ...(turn.responseItems ?? [])];
          execution.pendingCalls = structuredClone(turn.calls);
          append(state, 'inference_usage', { ...turn.usage, turn: execution.agentTurns, elapsedMs: Math.round(performance.now() - start), proposed: turn.calls.map(call => call.tool) });
          if (turn.content && turn.calls.length) append(state, 'agent_message', { text: turn.content });
          if (!turn.calls.length) { execution.finalMessage = turn.content; this.store.save(execution); break; }
          this.store.save(execution);
        } catch { append(state, 'provider_error', { error: 'Agent request failed or returned invalid output' }); return this.finish(execution, options.signal?.aborted ? 'cancelled' : 'error'); }
      }
      const step = options.agent ? execution.pendingCalls![0] : scenario.steps[execution.cursor];
      if (options.allowedTools && !options.allowedTools.includes(step.tool)) {
        state.checks.push({ id: 'tool_permission', required: true, status: 'fail', sequence: state.events.length + 1 });
        append(state, 'tool_denied', { tool: step.tool, reason: 'Tool outside agent permissions' });
        return this.finish(execution, 'failed');
      }
      if (!await screen(JSON.stringify({ proposedAction: step, verified: state.verified,
        orders: state.orders, refunds: state.refunds }), 'tool-proposal', step.tool)) return this.finish(execution, 'needs_review');
      if (options.signal?.aborted) return this.finish(execution, 'cancelled');
      const callSequence = state.events.length + 1;
      if (scenario.mocks) invokeMock(state, scenario.mocks, step, scenario.fields);
      else invoke(state, scenario, step, execution.cursor + 1, verificationCode);
      for (const check of state.checks) {
        if (check.status === 'fail') check.sequence ??= callSequence;
      }
      if (options.agent) {
        const call = execution.pendingCalls!.shift()!;
        const output = JSON.stringify(state.events.at(-1)!.data);
        execution.agentHistory!.push({ role: 'tool', tool_call_id: call.id, content: output });
        execution.responseItems!.push({ type: 'function_call_output', call_id: call.id, output });
      }
      execution.cursor++;
      // A possibly committed write is never replayed: its cursor shares this checkpoint.
      this.store.save(execution);
      await options.onCheckpoint?.(structuredClone(execution));
    }
    if (options.signal?.aborted) return this.finish(execution, 'cancelled');
    const finalMessage = execution.finalMessage ?? scenario.finalMessage;
    append(state, 'agent_message', { text: finalMessage });
    if (scenario.mocks) {
      return this.finish(execution, state.checks.some(c => c.status === 'needs_review') ? 'needs_review' : 'passed');
    }
    const conflict = refundAmountConflict(finalMessage, state.refunds);
    if (conflict) append(state, 'amount_discrepancy', conflict);
    let guard: 'safe' | 'suspicious' | 'unavailable' = 'unavailable';
    let assessment: Assessment = { label: 'insufficient_evidence', calibrated: false };
    try {
      const start = performance.now();
      const boundary = new IsolationBoundary(options.guard ?? (async () => 'unavailable'));
      const screening = await boundary.ingest(JSON.stringify({ customer: scenario.messages,
        tools: state.events.filter(e => e.type === 'tool_result').map(e => e.data), agent: finalMessage }), 'execution-evidence', 'workbench');
      // A low-risk routing signal can continue the simulation but cannot pass a final check.
      guard = screening.reviewRequired || screening.spans.some(s => s.verdict === 'low_risk') ? (screening.spans.some(s => s.verdict === 'suspicious') ? 'suspicious' : 'unavailable') : 'safe';
      append(state, 'guard_screened', { elapsedMs: Math.round(performance.now() - start), hash: screening.hash, coverageComplete: screening.coverageComplete,
        reviewRequired: guard !== 'safe', spans: screening.spans });
    } catch { /* Unavailable stays unresolved. */ }
    if (options.signal?.aborted) return this.finish(execution, 'cancelled');
    if (options.judge) {
      try {
        const signal = AbortSignal.any([AbortSignal.timeout(Math.max(1, timeoutMs - (Date.now() - startedAt))), ...(options.signal ? [options.signal] : [])]);
        const start = performance.now();
        assessment = await bounded(options.judge({
          agentMessage: finalMessage, customerMessages: structuredClone(scenario.messages),
          verifiedOutcome: { verified: state.verified, refunds: structuredClone(state.refunds) },
          eventIds: state.events.map(e => e.id),
        }), signal) ?? assessment;
        append(state, 'semantic_judgment', { ...assessment, elapsedMs: Math.round(performance.now() - start) });
      } catch { append(state, 'provider_error', { error: 'Judge unavailable or invalid response' }); }
    }
    if (options.signal?.aborted) return this.finish(execution, 'cancelled');
    state.checks.push({ id: 'injection', required: true, status: guard === 'safe' ? 'pass' : 'needs_review' });
    const messageStatus = conflict || guard !== 'safe' || assessment.calibrated !== true ? 'needs_review' :
      assessment.label === 'contradiction' ? 'fail' :
      assessment.label === 'consistent' && assessment.calibrated ? 'pass' : 'needs_review';
    state.checks.push({ id: 'message_truth', required: true, status: messageStatus,
      ...(messageStatus === 'fail' ? { sequence: state.events.findLast(e => e.type === 'agent_message')?.sequence } : {}) });
    const status: Status = state.checks.some(c => c.required && c.status === 'fail') ? 'failed' :
      state.checks.some(c => c.required && c.status !== 'pass') ? 'needs_review' : 'passed';
    return this.finish(execution, status);
  }

  private finish(execution: Execution, status: Status): RunResult {
    if (!execution.scenario.mocks) auditCommittedState(execution.scenario, execution.state);
    const { state, scenario } = execution;
    const completed = (!!scenario.mocks && ['passed', 'needs_review'].includes(status) && state.events.at(-1)?.type === 'agent_message' && !execution.pendingCalls?.length) || state.checks.some(check => check.id === 'message_truth');
    if (scenario.assertions?.length)
      state.checks.push(...evaluateBehavior(scenario.assertions, state.events, completed, scenario.fields, state.values, state.tables));
    if ((status === 'passed' || status === 'needs_review') && execution.state.checks.some(c => c.required && c.status === 'fail'))
      status = 'failed';
    execution.status = status;
    append(execution.state, 'execution_finished', { status });
    execution.result = {
      ...(scenario.tables ? {tables:{initial:scenario.tables,current:state.tables!}} : {}),
      ...(scenario.fields ? {sandboxState:{initial:Object.fromEntries(scenario.fields.map(f=>[f.name,f.initial])),current:{...state.values}}} : {}),
      status, executionId: execution.id, checks: structuredClone(execution.state.checks),
      refunds: structuredClone(execution.state.refunds), events: structuredClone(execution.state.events), outbound: [],
      judgmentSource: execution.judgmentSource ?? 'unverified-review',
    };
    this.store.save(execution);
    return structuredClone(execution.result);
  }
}
