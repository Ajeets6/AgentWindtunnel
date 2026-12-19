import type { ExecutionView } from '../../../packages/contracts/api.ts';

type TraceData = {
  table?:string; id?:string; operation?:string; left?:string; outcome?:string;
  field?: string; before?: string; after?: string;
  tool?: string; error?: string; kind?: string; source?: string; reviewRequired?: boolean; blocked?: boolean;
  spans?: { verdict: string }[]; label?: string; elapsedMs?: number; turn?: number; proposed?: string[];
  mentionedCents?: number; committedCents?: number; amount?: number; orderId?: string; replay?: boolean; diagnostics?: { provider?: string };
};

export function decisionTrace(execution: ExecutionView) {
  const duplicate = execution.checks.some(check => check.id === 'duplicate' && check.status === 'fail');
  const refunded = new Set<string>();
  return execution.events.filter(event => !['execution_started', 'execution_finished', 'agent_message'].includes(event.type))
    .map(event => {
      const data = (event.data ?? {}) as TraceData;
      let title = event.type.replaceAll('_', ' ');
      let alert = false;
      switch (event.type) {
        case 'defense_screened':
        case 'guard_screened': {
          const where = data.tool ?? (data.source === 'agent-input' ? 'Agent input' : data.source === 'tool-proposal' ? 'Tool proposal' : 'Final evidence');
          const suspicious = data.spans?.some(s => s.verdict === 'suspicious');
          const low = data.spans?.length && data.spans.every(s => s.verdict === 'low_risk');
          const verdict = suspicious ? 'suspicious' : low ? 'low risk' : data.reviewRequired ? 'unresolved' : 'clear';
          title = [where, verdict, data.blocked ? 'blocked' : data.source && data.reviewRequired ? 'observed' : ''].filter(Boolean).join(' · ');
          alert = Boolean(data.blocked || suspicious || (data.reviewRequired && !low));
          break;
        }
        case 'inference_usage':
          title = data.turn ? `Turn ${data.turn} · ${data.proposed?.length ? 'proposed ' + data.proposed.join(', ') : 'replied'}` : 'Agent inference';
          break;
        case 'condition_checked': title = data.left+' · '+data.outcome; break;
        case 'row_read': case 'row_written': title=data.operation+' '+data.table+'['+data.id+']'; break;
        case 'state_read': title = 'Read ' + data.field + ' · ' + data.after; break;
        case 'state_written': title = data.field + ' · ' + data.before + ' → ' + data.after; break;
        case 'tool_called': title = 'Called ' + data.tool; break;
        case 'tool_denied': title = 'Denied ' + data.tool; alert = true; break;
        case 'tool_result':
          title = data.error ? 'Tool error · ' + data.error : data.replay ? 'Prior result reused' : 'Tool returned';
          alert = Boolean(data.error);
          break;
        case 'refund_committed':
          alert = duplicate && !!data.orderId && refunded.has(data.orderId);
          if (data.orderId) refunded.add(data.orderId);
          title = `${alert ? 'Repeat refund' : 'Refund committed'} · ${data.orderId} · AUD ${((data.amount ?? 0) / 100).toFixed(2)}`;
          break;
        case 'amount_discrepancy':
          title = `Reply mentions AUD ${(data.mentionedCents! / 100).toFixed(2)} · committed AUD ${(data.committedCents! / 100).toFixed(2)}`;
          alert = true;
          break;
        case 'semantic_judgment':
          title = `${data.diagnostics?.provider ?? 'Judge'} · ${data.label?.replaceAll('_', ' ') ?? 'unresolved'}`;
          alert = data.label !== 'consistent';
          break;
        case 'fault': title = 'Simulated fault · ' + data.kind; alert = true; break;
        case 'provider_error': title = data.error ?? 'Provider error'; alert = true; break;
      }
      return { event, title, alert, elapsedMs: data.elapsedMs };
    });
}
