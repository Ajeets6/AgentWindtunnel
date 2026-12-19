import { useState } from 'react';
import type { Suite, SuiteDetail } from '../../../packages/contracts/api.ts';
import type { compareRuns } from '../../../packages/judges/compare.ts';
import { request } from './api.ts';

export type Pair = Partial<ReturnType<typeof compareRuns>> & {
  executionId:string; scenarioId:string; repetition:number; previous:string|null; current:string; regression:boolean;
};

export function Experiment({suite,onRun}:{suite:SuiteDetail;onRun:(id:string)=>void}) {
  const original = suite.agentProfile!;
  const [prompt, setPrompt] = useState(original.systemPrompt);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  return <details className="scenario-editor"><summary>Compare a prompt change · {original.name}</summary>
    <form className="management-form" onSubmit={async e=>{
      e.preventDefault(); setBusy(true);
      try {
        const next = await request<{id:string}>('/api/suites/'+suite.id+'/variant',{method:'POST',body:JSON.stringify({prompt})});
        onRun(next.id);
      } catch(e) { setError(String(e)); setBusy(false); }
    }}>
      <p>Rerun {suite.total} local executions with the saved tools, models and tests. The original agent stays unchanged.</p>
      <label>Revised system prompt<textarea rows={5} required minLength={20} maxLength={16000} value={prompt} onChange={e=>setPrompt(e.target.value)}/></label>
      <button className="primary-button" disabled={busy || prompt===original.systemPrompt}>Run prompt variant</button>
      {error && <p role="alert">{error}</p>}
    </form></details>;
}

export function Comparison({pairs,current,baseline,inspect}:{pairs:Pair[];current:SuiteDetail;baseline?:Suite;inspect:(id:string,sequence?:number)=>void}) {
  return <section className="comparison-panel"><h2>Matched baseline comparison</h2>
    <p>{pairs.filter(p=>p.regression).length} regressions across {pairs.filter(p=>p.previous!==null).length} matched executions. Missing pairs are excluded.</p>
    <div className="management-grid">{[baseline,current].map((s,i)=><div key={i}>
      <strong>{i?'Current':'Baseline'} · {s?.agentProfile?.providerId ?? s?.config.agentId}</strong>
      <pre className="operation-message">{s?.agentProfile?.systemPrompt ?? 'No profile prompt'}</pre>
    </div>)}</div>
    {pairs.map(p=><article key={p.executionId}>
      <button className="text-button" onClick={()=>inspect(p.executionId,p.divergence?.after?.sequence)}>{p.scenarioId} / {p.repetition} · {p.previous ?? 'unmatched'} → {p.current}{p.regression?' · REGRESSION':''}</button>
      {p.stateChanges?.map(c=><p className="state-values" key={c.field}>Final {c.field} · {JSON.stringify(c.before)} → {JSON.stringify(c.after)}</p>)}
      {p.changes?.map((c,i)=><p key={i}>{c.label} · {c.from} → {c.to}</p>)}
      {p.divergence === null && <p>Same actions and replies</p>}
      {p.divergence && <div><p>First different action or reply</p><div className="management-grid">
        {[p.divergence.before,p.divergence.after].map((a,i)=><pre key={i} className="operation-message">{a?'#'+a.sequence+' '+a.label:'End of trace'}</pre>)}
      </div></div>}
    </article>)}
  </section>;
}
