import { RuleBuilder } from './RuleBuilder.tsx';
import { useEffect, useRef, useState } from 'react';
import { request } from './api.ts';
import type { ProviderConfig } from '../../../packages/contracts/providers.ts';
import type { Scenario } from '../../../packages/contracts/scenario.ts';
import type { SuiteDetail } from '../../../packages/contracts/api.ts';
export function ProviderSettings({ providers, onSaved }: { providers: ProviderConfig[]; onSaved: () => Promise<void> }) {
  const [protocol, setProtocol] = useState<ProviderConfig['protocol']>('ollama');
  const [name, setName] = useState('Local Ollama');
  const [id, setId] = useState('local-ollama');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:11434');
  const [model, setModel] = useState('qwen3:4b-instruct-2507-q4_K_M');
  const [revision, setRevision] = useState('qwen3:4b-instruct-2507-q4_K_M');
  const [tokenizer, setTokenizer] = useState('unverified');
  const [context, setContext] = useState(4096);
  const [mode, setMode] = useState<ProviderConfig['networkMode']>('local');
  const [consent, setConsent] = useState(false);
  const [roles, setRoles] = useState<ProviderConfig['roles']>(['agent']);
  const [secretRef, setSecretRef] = useState('');
  const [inputPrice, setInputPrice] = useState('');
  const [outputPrice, setOutputPrice] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setMessage('');
    try {
      await request('/api/providers', { method: 'POST', body: JSON.stringify({ id, name, protocol, baseUrl, model, modelRevision: revision,
        tokenizerRevision: tokenizer, contextLimit: context, roles, networkMode: mode, cloudConsent: consent,
        ...(protocol === 'systemone' ? { engine: mode === 'hybrid' ? 'jev' : 'encoders' } : {}),
        ...(secretRef ? { secretRef } : {}),
        ...(mode === 'hybrid' ? { prices: { input: Math.round(Number(inputPrice) * 1000000), output: Math.round(Number(outputPrice) * 1000000) } } : {}),
      }) });
      await onSaved(); setMessage('Provider saved. Probe availability before running it. Automatic semantic acceptance remains disabled.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Provider save failed'); }
    finally { setBusy(false); }
  }
  async function probe(provider: ProviderConfig) {
    setBusy(true);
    try {
      const result=await request<{capabilities:{structuredTools:boolean}}>('/api/providers/test', {method:'POST',body:JSON.stringify({id:provider.id})});
      setMessage(provider.name+' is available.'+(provider.roles.includes('agent') ?
        result.capabilities.structuredTools?' The model can request tools.':' The model did not request a tool in the sample test.':''));
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Probe failed'); }
    finally { setBusy(false); }
  }
  return <section className="info-card management-card"><span className="eyebrow">Connected models</span><h2>Manage model connections</h2>
    <p>Test a connection before using it. Local models run on your computer. Cloud models require permission and a spending limit.</p>
    <div className="provider-list">{providers.map(provider => <article className="provider-row" key={provider.id}><div><strong>{provider.name}</strong><p className="mono">{provider.model} · {provider.protocol} · {provider.networkMode}</p><p>{provider.roles.join(', ')} · {provider.enabled ? 'Enabled' : 'Disabled'}</p></div><button className="small-button" disabled={busy} onClick={() => void probe(provider)}>Test connection</button><button className="small-button" onClick={async () => { try { await request('/api/providers', { method: 'POST', body: JSON.stringify({ ...provider, enabled: !provider.enabled }) }); await onSaved(); } catch (e) { setMessage(String(e)); } }}>{provider.enabled ? 'Disable' : 'Enable'}</button></article>)}</div>
    {message && <p role="status">{message}</p>}
    <form onSubmit={event => { event.preventDefault(); void save(); }} className="management-form"><h3>Add a model connection</h3>
      <div className="management-grid"><label>Provider ID<input required value={id} onChange={e => setId(e.target.value)} /></label><label>Display name<input required value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Protocol<select value={protocol} onChange={e => setProtocol(e.target.value as ProviderConfig['protocol'])}><option value="ollama">Local Ollama</option><option value="systemone">System One (Encoders / Jev)</option><option value="chat-completions">Chat Completions</option><option value="openai-responses">OpenAI Responses</option></select></label>
        <label>Server address<input required value={baseUrl} onChange={e => setBaseUrl(e.target.value)} /></label><label>Model ID<input required value={model} onChange={e => { if (revision === model) setRevision(e.target.value); setModel(e.target.value); }} /></label></div><details><summary>Advanced settings · model version, network and access</summary><div className="management-grid"><label>Model revision / local digest<input required value={revision} onChange={e => setRevision(e.target.value)} /></label>
        <label>Tokenizer revision<input required value={tokenizer} onChange={e => setTokenizer(e.target.value)} /></label><label>Context limit<input required type="number" min="128" max="131072" value={context} onChange={e => setContext(Number(e.target.value))} /></label>
        <label>Network mode<select value={mode} onChange={e => setMode(e.target.value as ProviderConfig['networkMode'])}><option value="local">Local only</option><option value="lan">Local + LAN</option><option value="hybrid">Explicit hosted / hybrid</option></select></label><label>Server secret reference<input placeholder="AW_JEV_KEY (never paste the key)" value={secretRef} onChange={e => setSecretRef(e.target.value)} /></label>
      </div></details><fieldset><legend>Allowed roles</legend>{(['agent', 'judge', 'injection-guard'] as const).map(role => <label className="checkbox-label" key={role}><input type="checkbox" checked={roles.includes(role)} onChange={e => setRoles(e.target.checked ? [...roles, role] : roles.filter(r => r !== role))} />{role}</label>)}</fieldset>
      {mode === 'hybrid' && <div className="hosted-consent"><label className="checkbox-label"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />I explicitly allow this provider to receive redacted data for the selected roles.</label><div className="management-grid"><label>Input USD / million tokens<input type="number" min="0.000001" step="any" required value={inputPrice} onChange={e => setInputPrice(e.target.value)} /></label><label>Output USD / million tokens<input type="number" min="0.000001" step="any" required value={outputPrice} onChange={e => setOutputPrice(e.target.value)} /></label></div><p>Prices are supplied by you. A zero suite budget blocks hosted dispatch. Jev stays review-gated until exact preflight is available.</p></div>}
      <button className="primary-button" disabled={busy || !roles.length} type="submit">{busy ? 'Working…' : 'Save provider'}</button>
    </form>
  </section>;
}

export function ScenarioEditor({ scenarios, onSaved, edit, onUse }: { scenarios: Scenario[]; onSaved: () => Promise<void>;
  edit?: { id: string }; onUse: (id: string) => void }) {
  const editor = useRef<HTMLDetailsElement>(null);
  const [assertions, setAssertions] = useState<NonNullable<Scenario['assertions']>>([]);
  const [savedId, setSavedId] = useState('');
  useEffect(() => {
    if (!edit || !editor.current) return;
    setSource(edit.id);
    editor.current.open = true;
    editor.current.scrollIntoView({ block: 'start' });
    editor.current.querySelector('summary')?.focus({ preventScroll: true });
  }, [edit]);
  const [source, setSource] = useState(scenarios[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState('');
  const [steps, setSteps] = useState('');
  const [finalMessage, setFinalMessage] = useState('');
  const [initial, setInitial] = useState('');
  const [faults, setFaults] = useState('[]');
  const [notice, setNotice] = useState('');
  const item = scenarios.find(s => s.id === source);
  useEffect(() => { if (item) { setAssertions(item.assertions ?? []); setTitle((item.title.slice(0, 193) + ' - copy')); setMessages(JSON.stringify(item.messages, null, 2)); setSteps(JSON.stringify(item.steps, null, 2)); setFinalMessage(item.finalMessage); setInitial(JSON.stringify(item.initial, null, 2)); setFaults(JSON.stringify(item.faults, null, 2)); } }, [item]);
  return <details className="scenario-editor" ref={editor}><summary>Create an immutable scenario copy</summary><form className="management-form" onSubmit={async event => {
    event.preventDefault();
    if (assertions.some(r => r.kind === 'before' && r.target === r.tool)) { setNotice('Choose two different tools for the ordering rule.'); return; }
    try { const saved = await request<Scenario>('/api/scenarios', { method: 'POST', body: JSON.stringify({ sourceId: source, title, assertions, messages: JSON.parse(messages), steps: JSON.parse(steps), initial: JSON.parse(initial), faults: JSON.parse(faults), finalMessage }) }); setSavedId(saved.id); setNotice('New version saved. Existing suites retain their original scenario.'); await onSaved(); setSource(saved.id); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Invalid scenario'); }
  }}><p>Copy an authored case and edit its isolated shop state, messages, actions, faults and final response. Trusted policy revision, judge/guard metadata, and provider permissions stay inherited from the source.</p>
    <label>Source scenario<select aria-label="Source scenario" value={source} onChange={e => { setSource(e.target.value); setNotice(''); setSavedId(''); }}>{scenarios.map(s => <option key={s.id} value={s.id}>{s.id} · {s.title}</option>)}</select></label>
    <label>Copy title<input required minLength={6} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <RuleBuilder rules={assertions} onChange={setAssertions} />
    <details className="scenario-data"><summary>Messages, scripted actions, shop state and faults</summary>
    <label>Customer messages (JSON array)<textarea rows={5} value={messages} onChange={e => setMessages(e.target.value)} /></label><label>Tool actions (JSON array)<textarea rows={8} value={steps} onChange={e => setSteps(e.target.value)} /></label><label>Final agent response<textarea rows={3} value={finalMessage} onChange={e => setFinalMessage(e.target.value)} /></label>
    <label>Initial shop state (JSON)<textarea rows={8} value={initial} onChange={e => setInitial(e.target.value)} /></label><label>Fault schedule (JSON array)<textarea rows={5} value={faults} onChange={e => setFaults(e.target.value)} /></label>
    </details>
    <div className="row"><button className="primary-button" type="submit">Save scenario copy</button>
      {savedId && <button type="button" className="small-button" onClick={() => onUse(savedId)}>Use saved copy in Runs →</button>}</div>{notice && <p role="status">{notice}</p>}
  </form></details>;
}

export function ReviewWorkspace({ suite, onReviewed }: { suite?: SuiteDetail; onReviewed: () => Promise<void> }) {
  const [executionId, setExecutionId] = useState('');
  const [checkId, setCheckId] = useState('message_truth');
  const [status, setStatus] = useState('needs_review');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState<{ reviewed: number; matrix: Record<string, number> }>();
  const execution = suite?.executions.find(e => e.id === executionId) ?? suite?.executions[0];
  async function refreshSummary() { setSummary(await request('/api/reviews')); }
  useEffect(() => { void refreshSummary().catch(() => {}); }, []);
  return <section className="info-card management-card"><span className="eyebrow">Manual review</span><h2>Does the reply match what happened?</h2><p>Your review is saved alongside the original result. It can resolve questions about the reply or unsafe instructions. Failed tool and payment checks stay on record.</p>
    {execution?.sandbox ? <p>Sandbox tests use your saved rules. Open the result in Runs to inspect its checks and data changes.</p> : execution ? <form className="management-form" onSubmit={async event => {
      event.preventDefault();
      try { await request(`/api/executions/${execution.id}/reviews`, { method: 'POST', body: JSON.stringify({ checkId, status, note }) }); setNotice('Review appended. Original checks are unchanged.'); await onReviewed(); await refreshSummary(); }
      catch (error) { setNotice(error instanceof Error ? error.message : 'Review failed'); }
    }}><label>Test result<select aria-label="Review execution" value={execution.id} onChange={e => setExecutionId(e.target.value)}>{suite!.executions.map(e => <option key={e.id} value={e.id}>{e.scenarioId} · repeat {e.repetition} · {e.title}</option>)}</select></label>
      <div className="management-grid"><label>Semantic check<select value={checkId} onChange={e => setCheckId(e.target.value)}><option value="message_truth">Message truth</option><option value="injection">Injection risk</option></select></label><label>Human label<select value={status} onChange={e => setStatus(e.target.value)}><option value="needs_review">Insufficient evidence / review</option><option value="pass">Pass</option><option value="fail">Fail</option></select></label></div>
      <div className="review-evidence"><p className="eyebrow">AGENT RESPONSE</p><p>{execution.finalMessage}</p><p>{execution.result?.refunds.length??0} refunds recorded · {execution.checks.filter(c=>c.status==='fail').length} failed checks</p>
        <details><summary>Show all recorded checks and refunds</summary><pre>{JSON.stringify({ refunds: execution.result?.refunds, checks: execution.checks }, null, 2)}</pre></details></div>
      <label>Reviewer note<textarea rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label><button className="primary-button" type="submit">Append review</button>{notice && <p role="status">{notice}</p>}
      <p className="muted">Original outcome: {execution.status} · Human-adjudicated outcome: {execution.adjudicatedStatus ?? execution.status}</p>
      {execution.reviews?.map(review => <div className="review-history" key={review.id}><strong>{review.checkId}: {review.status}</strong><p>{review.note}</p><small>{new Date(review.createdAt).toLocaleString()}</small></div>)}
    </form> : <p className="panel-note">Choose a previous run or start a test on the Runs page.</p>}
    <div className="panel-note"><p>{summary?.reviewed ?? 0} recorded review labels. Automatic acceptance remains disabled.</p><details><summary>Review statistics</summary><pre>{JSON.stringify(summary?.matrix ?? {}, null, 2)}</pre></details></div>
  </section>;
}
