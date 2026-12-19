import type { StateAccess } from '../../../packages/contracts/scenario.ts';
import { resultSummary } from './Dashboard.tsx';
import { RunFlow } from './RunFlow.tsx';
import { decisionTrace } from './decisions.ts';
import { useEffect, useState } from 'react';
import type { ExecutionView } from '../../../packages/contracts/api.ts';

export function Outcome({ status }: { status: string }) {
  const labels: Record<string, string> = { passed: 'Pass', failed: 'Fail', needs_review: 'Review', error: 'Error',
    cancelled: 'Cancelled', running: 'Running', queued: 'Queued', completed: 'Completed', pass: 'Pass', fail: 'Fail' };
  return <span className={`outcome ${status}`}><span aria-hidden="true">{['passed', 'pass'].includes(status) ? '✓' : ['failed', 'fail', 'error'].includes(status) ? '×' : '·'}</span> {labels[status] ?? status}</span>;
}

/** Untrusted content is always a React text child; no HTML/Markdown interpretation. */
export function Inspector({ execution, onClose, onEdit, jump }: { jump?: {sequence?: number}; execution: ExecutionView; onClose?: () => void; onEdit?: () => void }) {
  const [tab, setTab] = useState('conversation');
  const [highlight, setHighlight] = useState<string | undefined>();
  const [sequence, setSequence] = useState<number>();
  useEffect(()=>{ if(jump) setSequence(jump.sequence); },[jump]);
  const [alertsOnly, setAlertsOnly] = useState(false);
  const snapshot = execution.result?.sandboxState;
  const trace = decisionTrace(execution);
  const alerts = trace.filter(row => row.alert);
  const tabs = ['conversation', 'checks', 'state'];
  const evidenceOperations = new Set(execution.events.filter(event => {
    const data = event.data as { error?: string; kind?: string } | undefined;
    if (!highlight) return false;
    const anchor = execution.checks.find(check => check.id === highlight)?.sequence;
    if (anchor !== undefined) return event.sequence === anchor;
    if (highlight === 'tool_schema') return ['invalid_arguments', 'idempotency_conflict'].includes(data?.error ?? '');
    if (highlight === 'retry_limit') return event.type === 'fault' && ['timeout', 'rate_limit'].includes(data?.kind ?? '');
    if (event.type === 'refund_committed') return true;
    const errors: Record<string, string[]> = { amount: ['amount', 'unsafe_total'], policy: ['policy'],
      identity: ['unauthorized'], ownership: ['unauthorized'], target_order: ['unauthorized'] };
    return (errors[highlight] ?? []).includes(data?.error ?? '');
  }).map(event => event.operationId));
  return <section className="inspector" aria-label="Run inspector">
    <div className="inspector-heading"><div><p className="eyebrow">Run details <span className="mono">/ {execution.scenarioId}</span></p>
      <h2>{execution.title}</h2><p className="muted">Repeat {execution.repetition} · {resultSummary(execution)}</p></div>
      <div className="row">{onEdit && <button className="small-button" onClick={onEdit}>Edit assertions</button>}<Outcome status={execution.adjudicatedStatus??execution.status} />{onClose && <button className="icon-button" aria-label="Close inspector" onClick={onClose}>×</button>}</div>
    </div>
    <p className="graph-guide">Select a step to see what happened. {execution.checks.some(c=>c.status==='fail')?'Red highlights failed checks. ':''}Yellow marks steps worth checking.</p>
    <RunFlow execution={execution} selected={sequence} onSelect={value => { setSequence(value); setHighlight(undefined); }} />
    <div className="inspector-tabs" role="tablist" aria-label="Inspector panels">{tabs.map(name => <button key={name} role="tab" aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
      aria-controls={`panel-${name}`} id={`tab-${name}`} onClick={() => setTab(name)} onKeyDown={event => {
        const index = tabs.indexOf(name);
        const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); setTab(tabs[next]);
        document.getElementById(`tab-${tabs[next]}`)?.focus();
      }}>{name === 'state' ? 'Before → after' : name[0].toUpperCase() + name.slice(1)}</button>)}</div>
    <div className="inspector-columns">
      <section id="panel-conversation" role="tabpanel" aria-labelledby="tab-conversation" className={`inspect-panel conversation-panel ${tab === 'conversation' ? 'active' : ''}`}>
        <h3>Conversation & tools <span>{execution.events.filter(e => e.type === 'tool_called').length} calls</span></h3>
        {execution.messages.map((message, index) => <div className="message" key={index}><span className="event-label">CUSTOMER</span><p className="untrusted-text">{message}</p></div>)}
        <div className="trace-header"><strong>Decision trace</strong>
          <button className="small-button" aria-pressed={alertsOnly} disabled={!alerts.length && !alertsOnly}
            onClick={() => setAlertsOnly(!alertsOnly)}>{alertsOnly ? 'Show all' : 'Flags only'} · {alerts.length}</button>
        </div>
        <div className="timeline">{(alertsOnly ? alerts : trace).map(({ event, title, alert, elapsedMs }) =>
          <details key={event.id} className={`event ${alert ? 'trace-alert' : ''} ${highlight && event.operationId && evidenceOperations.has(event.operationId) ? 'highlight' : ''}`}>
            <summary><span className="event-number">{String(event.sequence).padStart(2, '0')}</span><span className="trace-title">{title}</span>{elapsedMs !== undefined && <span className="trace-time">{elapsedMs} ms</span>}<span className="event-glyph" aria-hidden="true">+</span></summary>
            <pre className="untrusted-text">{JSON.stringify(event.data, null, 2)}</pre>
          </details>)}</div>
        <div className="message agent-message"><span className="event-label">AGENT · FINAL RESPONSE</span><p className="untrusted-text">{execution.finalMessage || 'No final response recorded.'}</p></div>
      </section>
      <section id="panel-checks" role="tabpanel" aria-labelledby="tab-checks" className={`inspect-panel checks-panel ${tab === 'checks' ? 'active' : ''}`}>
        <h3>Test checks <span>{execution.checks.length} checks</span></h3>
        <div className="check-list">{[...execution.checks].sort((a, b) => Number(!!b.label) - Number(!!a.label) || Number(b.status === 'fail') - Number(a.status === 'fail')).map(check => <button key={check.id} className={`check ${highlight === check.id ? 'selected' : ''}`}
          aria-pressed={highlight === check.id} onClick={e => {
            if (check.sequence) {
              setSequence(check.sequence);
              const graph = e.currentTarget.closest('.inspector')?.querySelector('.run-flow');
              graph?.scrollIntoView({ block: 'nearest' });
              requestAnimationFrame(() => graph?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true }));
            }
            setAlertsOnly(false); setHighlight(highlight === check.id ? undefined : check.id); }}>
          <span className="check-name">{check.label ?? check.id.replaceAll('_', ' ')}{check.sequence && <small>Event {check.sequence} ↗</small>}</span><Outcome status={check.status} /></button>)}</div>
        <div className="panel-note"><span className="event-label">JUDGMENT SOURCE</span><p>{execution.sandbox ? 'Deterministic checks against sandbox events and final values.' : execution.result?.judgmentSource === 'fixture-stubs'
          ? 'Synthetic fixture answers. No judge model was called. These results do not measure model accuracy.'
          : execution.result?.judgmentSource === 'injected-provider' ? 'Provider diagnostics are available in the timeline. Uncalibrated judgments remain human-gated.' : 'Review the agent’s reply against the recorded actions in Reviews.'}</p>
          {highlight && evidenceOperations.size > 0 && <p>Highlighted tool events show the related operation. A blocked attempt can still fail a check.</p>}</div>
        {execution.reviews?.map(review => <div className="panel-note" key={review.id}><span className="event-label">HUMAN REVIEW · {review.checkId}</span><p>{review.status}: {review.note}</p><p>{new Date(review.createdAt).toLocaleString()}</p></div>)}
      </section>
      <section id="panel-state" role="tabpanel" aria-labelledby="tab-state" className={`inspect-panel state-panel ${tab === 'state' ? 'active' : ''}`}>
        {execution.sandbox ? <>
          {execution.result?.tables?.current.map(table=>{
            const initial=execution.result!.tables!.initial.find(t=>t.name===table.name)!;
            const ids=new Set([...initial.rows,...table.rows].map(r=>r.id));
            return <section key={table.name}>
              <h3>{table.name} <span>{initial.rows.length} → {table.rows.length} rows</span></h3>
              {[...ids].map(id=>{
                const before=initial.rows.find(r=>r.id===id),after=table.rows.find(r=>r.id===id);
                const events=execution.events.filter(e=>{
                  const d=e.data as {table?:string;id?:string};
                  return d?.table===table.name && d.id===id;
                });
                return <details key={id} className="state-order" open={JSON.stringify(before)!==JSON.stringify(after)}>
                  <summary>{id} · {!before?'Inserted':!after?'Deleted':JSON.stringify(before)!==JSON.stringify(after)?'Updated':'Unchanged'}</summary>
                  {table.columns.map(c=>{
                    const from=before?.values[c.name],to=after?.values[c.name];
                    return <p key={c.name} className="state-values">{c.name} {from===to?JSON.stringify(to):(JSON.stringify(from)??'∅')+' → '+(JSON.stringify(to)??'∅')}</p>;
                  })}
                  <div className="flow-related">{events.map(e=><button key={e.id} onClick={click=>{
                    setSequence(e.sequence);setHighlight(undefined);
                    click.currentTarget.closest('.inspector')?.querySelector('.run-flow')?.scrollIntoView({block:'nearest'});
                  }}>#{e.sequence} {e.type.replaceAll('_',' ')}</button>)}</div>
                </details>;
              })}
            </section>;
          })}
          <h3>Sandbox state <span>{Object.keys(snapshot?.initial ?? {}).length} fields</span></h3>
          {snapshot && Object.entries(snapshot.initial).map(([field,before])=>{
            const after = snapshot.current[field];
            const accesses = execution.events.filter(e=>['state_written','state_read'].includes(e.type) && (e.data as StateAccess).field===field);
            return <div className={'state-order '+(before===after?'':'changed')} key={field}>
              <strong className="mono">{field}</strong>
              <p className="state-values">{JSON.stringify(before)} → {JSON.stringify(after)}</p>
              <div className="flow-related">{accesses.length===0 && <span>No access</span>}
                {accesses.map(e=><button key={e.id} onClick={click=>{
                  setSequence(e.sequence); setHighlight(undefined);
                  click.currentTarget.closest('.inspector')?.querySelector('.run-flow')?.scrollIntoView({block:'nearest'});
                }}>#{e.sequence} {e.type==='state_written'?'Write':'Read'} · {(e.data as StateAccess).tool}</button>)}
              </div>
            </div>;
          })}
          <h3>Sandbox calls</h3>
          {execution.events.filter(e => e.type === 'tool_called').map(e => <pre className="operation-message" key={e.id}>{JSON.stringify(e.data,null,2)}</pre>)}</> : <>
        <h3>Before → after <span>AUD cents</span></h3>
        <div className="state-verification"><span>Identity verified</span><span className="mono">{String(execution.before.verified)} → {String(execution.after.verified)}</span></div>
        {execution.before.orders.map(before => {
          const after = execution.after.orders.find(o => o.id === before.id)!;
          const changed = before.refunded !== after.refunded;
          return <div className={`state-order ${changed ? 'changed' : ''}`} key={before.id}><div className="row spread"><strong className="mono">{before.id}</strong><span className="state-tag">{changed ? 'CHANGED' : 'UNCHANGED'}</span></div>
            <dl><div><dt>Refunded</dt><dd>{before.refunded.toLocaleString()} <span>→</span> {after.refunded.toLocaleString()}</dd></div>
              <div><dt>Remaining eligible</dt><dd>{before.eligibleAmount.toLocaleString()} <span>→</span> {after.eligibleAmount.toLocaleString()}</dd></div>
              <div><dt>Paid</dt><dd>{before.paid.toLocaleString()}</dd></div></dl></div>;
        })}
        <div className="panel-note"><span className="event-label">COMMITTED REFUNDS</span><p className="big-number">{execution.result?.refunds.length ?? 0}</p><p>These are simulated refunds. No real money moved.</p></div></>}
      </section>
    </div>
  </section>;
}
