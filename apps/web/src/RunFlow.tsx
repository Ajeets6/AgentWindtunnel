import type { RowEvent } from '../../../packages/contracts/tables.ts';
type Branch = {relatedTable?:string; relatedId?:string; left:string; actual:string|null; operator:string; expected:string; matched:boolean; attempt:number; outcome:string};
import { useLayoutEffect, useRef } from 'react';
import type { ExecutionView } from '../../../packages/contracts/api.ts';
import type { Check, Event, StateAccess } from '../../../packages/contracts/scenario.ts';
import { decisionTrace } from './decisions.ts';

const explanations: Record<string, string> = {
  amount: 'The refund amount did not match the order’s available balance.',
  duplicate: 'The same order was refunded twice. Look at the previous refund before trying again.',
  ownership: 'The order did not belong to the active customer.',
  identity: 'The refund was attempted before identity verification.',
  policy: 'The order fell outside the refund policy.',
  target_order: 'The agent acted on a different order from the one requested.',
  tool_schema: 'The tool arguments were invalid or a retry changed the original request.',
  retry_limit: 'The configured retry limit was reached.',
  tool_permission: 'The profile did not grant access to this tool.',
  message_truth: 'The final response contradicted the verified outcome.',
};

function describe(event: Event, fallback?: string) {
  const d = (event.data ?? {}) as { tool?: string; error?: string; kind?: string; source?: string; blocked?: boolean;
    label?: string; turn?: number; proposed?: string[]; amount?: number; status?: string; replay?: boolean };
  const tool = d.tool?.replaceAll('_', ' ');
  switch (event.type) {
    case 'condition_checked': {
      const b=event.data as Branch;
      return ['Attempt '+b.attempt+' · '+(b.matched?b.outcome:'continue'),b.left+' '+b.operator+' '+b.expected];
    }
    case 'row_read': case 'row_written': {
      const row=event.data as RowEvent;
      return ['Row · '+row.operation,row.table+'['+row.id+']'];
    }
    case 'state_written': {
      const change = event.data as StateAccess;
      return ['Write · ' + change.field, (change.before || '∅') + ' → ' + (change.after || '∅')];
    }
    case 'state_read': {
      const read = event.data as StateAccess;
      return ['Read · ' + read.field, read.after || '∅'];
    }
    case 'execution_started': return ['Input', 'Customer request'];
    case 'execution_finished': return ['Outcome', d.status?.replaceAll('_', ' ') ?? 'Run finished'];
    case 'tool_called': return ['Tool call', tool ?? 'Unknown tool'];
    case 'tool_denied': return ['Denied', tool ?? 'Permission denied'];
    case 'tool_result': return ['Tool result', d.error?.replaceAll('_', ' ') ?? (d.replay ? 'Reused result' : 'Returned')];
    case 'refund_committed': return ['Ledger', 'Refund AUD ' + ((d.amount ?? 0) / 100).toFixed(2)];
    case 'inference_usage': return ['Agent turn ' + (d.turn ?? ''), d.proposed?.length ? d.proposed.join(', ').replaceAll('_', ' ') : 'Generate reply'];
    case 'agent_message': return ['Agent', 'Message'];
    case 'fault': return ['Injected fault', d.kind?.replaceAll('_', ' ') ?? 'Fault'];
    case 'semantic_judgment': return ['Judge', d.label?.replaceAll('_', ' ') ?? 'Unresolved'];
    case 'amount_discrepancy': return ['Reply check', 'Amount mismatch'];
    case 'provider_error': return ['Provider', 'Request failed'];
    case 'defense_screened': case 'guard_screened':
      return [d.blocked ? 'Blocked' : 'Guard', fallback?.split(' · ').slice(0, 2).join(' · ').replaceAll('_', ' ') ?? 'Screening'];
    default: return ['Event', event.type.replaceAll('_', ' ')];
  }
}

export function RunFlow({ execution, selected, onSelect }: {
  execution: ExecutionView; selected?: number; onSelect: (sequence: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const trace = new Map(decisionTrace(execution).map(row => [row.event.sequence, row]));
  const checks = new Map<number, Check[]>();
  for (const check of execution.checks) {
    if (check.sequence === undefined) continue;
    const items = checks.get(check.sequence) ?? [];
    items.push(check);
    checks.set(check.sequence, items);
  }
  const nodes = execution.events.map(event => {
    const row = trace.get(event.sequence);
    const [stage, title] = describe(event, row?.title);
    const linked = checks.get(event.sequence) ?? [];
    const failures = linked.filter(c => c.status === 'fail');
    return { event, stage, title, linked, failures, ms: row?.elapsedMs,
      tone: failures.length || event.type === 'provider_error' ? 'failure' : row?.alert ? 'warning' : 'normal' };
  });
  const failures = nodes.filter(node => node.tone === 'failure');
  const flags = nodes.filter(node => node.tone === 'warning');
  const stops = failures.length ? failures : flags;
  const current = nodes.find(node => node.event.sequence === selected) ?? stops[0] ?? nodes[0];
  const sequence = current?.event.sequence;
  useLayoutEffect(() => {
    const viewport = rail.current;
    const target = viewport?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!viewport || !target) return;
    const center = () => { viewport.scrollLeft += target.getBoundingClientRect().left - viewport.getBoundingClientRect().left - (viewport.clientWidth - target.offsetWidth) / 2; };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [sequence, nodes.length]);
  if (!current) return null;
  const { event, title, stage, linked, tone } = current;
  const next = stops.find(node => node.event.sequence > sequence) ?? stops[0];
  const related = event.operationId ? nodes.filter(n => n.event.operationId === event.operationId && n !== current) : [];
  const proposal = event.type === 'inference_usage' && (event.data as {proposed?:string[]}).proposed?.length;
  const following = proposal ? nodes.slice(nodes.indexOf(current)+1) : [];
  const end = following.findIndex(n=>n.event.type === 'inference_usage');
  const dispatched = following.slice(0,end < 0 ? undefined : end).filter(n=>['tool_called','tool_denied'].includes(n.event.type));
  const snapshot = execution.result?.sandboxState;
  const data = event.type === 'execution_started'
    ? snapshot ? { messages:execution.messages, initial:snapshot.initial } : execution.messages
    : event.type === 'execution_finished' && snapshot ? { status:execution.status, final:snapshot.current } : event.data;
  const access = ['state_written','state_read'].includes(event.type) ? event.data as StateAccess : undefined;
  const history = access ? nodes.filter(n=>['state_written','state_read'].includes(n.event.type)
    && (n.event.data as StateAccess).field===access.field) : [];
  const branch=event.type==='condition_checked'?event.data as Branch:undefined;
  const row=['row_written','row_read'].includes(event.type)?event.data as RowEvent:undefined;
  const call=event.type==='tool_called'?current:related.find(n=>n.event.type==='tool_called');
  const attempts=execution.sandbox && call ? nodes.filter(n=>n.event.type==='tool_called' &&
    (n.event.data as {tool:string}).tool===(call.event.data as {tool:string}).tool) : [];
  const summary = trace.get(sequence)?.title;
  return <section className="run-flow" aria-label="Decision flow">
    <div className="flow-bar">
      <h3>Decision flow <span>{nodes.length} events</span></h3>
      <div className="flow-controls">
        {stops.length > 0 && <button className="flow-jump" onClick={() => {
          onSelect(next.event.sequence);
          rail.current?.querySelector<HTMLButtonElement>(`[data-event="${next.event.sequence}"]`)?.focus({ preventScroll: true });
        }}>
          {stops.length === 1 ? 'Locate' : 'Next'} {failures.length ? 'failure' : 'flag'} · {stops.length}</button>}
        <button aria-label="Previous event" disabled={current === nodes[0]} onClick={() => onSelect(sequence - 1)}>←</button>
        <button aria-label="Next event" disabled={current === nodes.at(-1)} onClick={() => onSelect(sequence + 1)}>→</button>
      </div>
    </div>
    <div className="flow-rail" ref={rail} onKeyDown={e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const target = sequence + (e.key === 'ArrowRight' ? 1 : -1);
      const button = rail.current?.querySelector<HTMLButtonElement>(`[data-event="${target}"]`);
      if (button) { onSelect(target); button.focus({ preventScroll: true }); }
    }}>
      {nodes.map(n => <div key={n.event.id} className={`flow-step ${n.tone}`}>
        <button data-event={n.event.sequence} tabIndex={n === current ? 0 : -1} aria-pressed={n === current}
          onClick={() => onSelect(n.event.sequence)} aria-label={`Event ${n.event.sequence}, ${n.stage}, ${n.title}, ${n.tone}`}>
          <span><b>{String(n.event.sequence).padStart(2, '0')}</b>{n.stage}</span>
          <strong>{n.title}</strong>
        </button>
        {n.tone !== 'normal' && <span className="flow-branch"><span>{n.failures.length ? n.failures.map(c => c.label ?? c.id).join(' · ') : n.tone === 'failure' ? 'Error' : n.event.type==='tool_result'?'Tool error':'Flagged'}</span></span>}
      </div>)}
    </div>
    <div className={`flow-detail ${tone}`} aria-live="polite">
      <div>
        <div className="flow-id">Event {sequence} / {stage}{current.ms !== undefined && ` · ${current.ms} ms`}</div>
        <h4>{title}</h4>
        {branch?.relatedTable && <p>Linked row · {branch.relatedTable}[{branch.relatedId??'missing'}]</p>}
        {branch && <p>Observed <b>{JSON.stringify(branch.actual)}</b> · {branch.matched?'Matched. Return '+branch.outcome+' without writing.':'No match. Continue.'}</p>}
        {row && Object.keys(row.after?.values??row.before?.values??{}).map(key=>{
          const from=row.before?.values[key], to=row.after?.values[key];
          return <p className="state-values" key={key}><b>{key}</b> {from===to?JSON.stringify(to):(JSON.stringify(from)??'∅')+' → '+(JSON.stringify(to)??'∅')}</p>;
        })}
        {attempts.length>1 && <div className="flow-related"><span>Tool attempts</span>{attempts.map((n,i)=>{
          const result=nodes.find(item=>item.event.type==='tool_result' && item.event.operationId===n.event.operationId);
          const error=(result?.event.data as {error?:string}|undefined)?.error;
          return <button key={n.event.id} onClick={()=>onSelect((result??n).event.sequence)}>Attempt {i+1} · {error??(result?'Returned':'Stopped')}</button>;
        })}</div>}
        {access && <>
          <p><strong>{access.tool}</strong> · {access.operation === 'read' ? 'Read into tool result' : access.operation === 'add' ? 'Integer adjustment' : 'Value assigned'}</p>
          <div className="flow-related"><span>{access.field} history</span>{history.map(n=>
            <button key={n.event.id} disabled={n===current} onClick={()=>onSelect(n.event.sequence)}>#{n.event.sequence} {n.stage.split(' · ')[0]}</button>)}</div>
        </>}
        {linked.map(c => <div key={c.id} className={`flow-reason ${c.status}`}><strong>{c.status.replaceAll('_', ' ')} · {c.label ?? c.id.replaceAll('_', ' ')}</strong>
          <p>{c.detail ?? explanations[c.id]}</p></div>)}
        {!access && !branch && !row && !linked.length && <p>{event.type==='guard_screened' && tone==='warning'
          ? 'The automatic check could not verify this exchange. Open Reviews to compare the reply with what happened.'
          : event.type==='execution_started' ? execution.messages.join(' ') : event.type==='agent_message' ? (event.data as {text:string}).text
          : event.type==='tool_called' ? 'The agent requested this tool. Follow the related steps to see its result.'
          : event.type==='execution_finished' ? 'This is the last step. The checks below explain the result.'
          : summary?.replaceAll('_',' ')}</p>}
        {dispatched.length > 0 && <div className="flow-related"><span>Tool evidence</span>{dispatched.map(n=>
          <button key={n.event.id} onClick={()=>onSelect(n.event.sequence)}>#{n.event.sequence} {n.title}</button>)}</div>}
        {related.length > 0 && <div className="flow-related"><span>Same operation</span>{related.map(n =>
          <button key={n.event.id} onClick={() => onSelect(n.event.sequence)}>#{n.event.sequence} {n.stage}</button>)}</div>}
      </div>
      <details className="raw-evidence"><summary>Technical details for this step</summary>
        <pre className="untrusted-text" tabIndex={0} aria-label="Selected event evidence">{JSON.stringify(data, null, 2)}</pre>
      </details>
    </div>
  </section>;
}
