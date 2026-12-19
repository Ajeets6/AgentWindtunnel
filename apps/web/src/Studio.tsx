import type { Table } from '../../../packages/contracts/tables.ts';
import { TableEditor, TableTool } from './Tables.tsx';
import { EnvironmentLibrary, FieldEditor, ToolOperations } from './Environment.tsx';
import { useState } from 'react';
import { defaultSystemPrompt, type AgentProfile } from '../../../packages/contracts/agent.ts';
import { assertionTools, type Scenario, type MockTool, type Behavior, type StateField } from '../../../packages/contracts/scenario.ts';
import type { ProviderConfig } from '../../../packages/contracts/providers.ts';
import { request } from './api.ts';
import { RuleBuilder } from './RuleBuilder.tsx';
import './studio.css';

export function AgentEditor({ providers, profiles, onUse, onSaved }: {
  providers: ProviderConfig[]; profiles: AgentProfile[]; onUse: (id: string) => void; onSaved: () => Promise<void>;
}) {
  const models = providers.filter(p => p.enabled && p.roles.includes('agent'));
  const [draft, set] = useState<AgentProfile>({
    id: 'agent-' + crypto.randomUUID().slice(0,8), name: 'Research assistant',
    providerId: models.find(p => p.id === 'qwen-instruct')?.id ?? models[0]?.id ?? '',
    systemPrompt: 'Always call the search tool before answering questions. For office hours use query office hours. Then answer from the result.',
    tools: [...assertionTools], allowMocks: true, temperature: 0, maxTurns: 8, maxOutputTokens: 1024, enabled: true,
  });
  const [notice, report] = useState('');
  const patch = (change: Partial<AgentProfile>) => set({ ...draft, ...change });
  return <form className="management-form studio" onSubmit={async e => {
    e.preventDefault();
    try {
      await request('/api/agents', { method: 'POST', body: JSON.stringify(draft) });
      await onSaved(); onUse(draft.id);
    } catch (error) { report(String(error)); }
  }}>
    {!models.length && <p>Add an agent connection in Settings to save your first profile.</p>}
    <div className="row spread"><h3>Agent studio</h3>
      <select aria-label="Load agent" value="" onChange={e => {
        const selected = profiles.find(p => p.id === e.target.value);
        if (selected) set(selected);
      }}><option value="">Edit saved profile…</option>{profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    <div className="management-grid"><label>Agent name<input required maxLength={100} value={draft.name} onChange={e => patch({name:e.target.value})}/></label>
      <label>Model connection<select required value={draft.providerId} onChange={e => patch({providerId:e.target.value})}>
        <option value="">Choose a model</option>{models.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
    <label>System prompt · instructions for your agent<textarea rows={5} required minLength={20} maxLength={16000} value={draft.systemPrompt} onChange={e => patch({systemPrompt:e.target.value})}/></label>
    <label className="checkbox-label"><input type="checkbox" checked={!!draft.allowMocks} onChange={e => patch({allowMocks:e.target.checked})}/>Let this agent use the practice tools in your tests</label>
    <details><summary>Refund shop permissions</summary>
      <fieldset>{assertionTools.map(tool => <label className="checkbox-label" key={tool}><input type="checkbox" checked={draft.tools.includes(tool)}
        onChange={e => patch({tools:e.target.checked ? [...draft.tools,tool] : draft.tools.filter(t => t !== tool)})}/>{tool.replaceAll('_',' ')}</label>)}</fieldset>
      <button type="button" className="text-button" onClick={() => patch({systemPrompt:defaultSystemPrompt})}>Use shop instructions</button>
    </details>
    <details className="advanced-agent"><summary>Advanced settings · response length, randomness and limits</summary>
    <div className="management-grid">{(['temperature','maxTurns','maxOutputTokens'] as const).map((key,i) =>
      <label key={key}>{['Temperature','Turn limit','Output tokens'][i]}<input required type="number" min={[0,1,128][i]} max={[2,100,4096][i]} step={i ? 1 : 0.1}
        value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={e => patch({[key]:e.target.valueAsNumber})}/></label>)}
      <label>Profile ID<input required pattern={'[a-zA-Z0-9_\\-]{1,64}'} value={draft.id} onChange={e => patch({id:e.target.value})}/></label></div></details>
    <div className="row"><button className="primary-button" disabled={!draft.tools.length || !models.some(p=>p.id===draft.providerId)}>
      {profiles.some(p => p.id === draft.id) ? 'Update agent' : 'Save agent'} & choose test →</button>
      <button className="small-button" type="button" onClick={() => patch({id:'agent-'+crypto.randomUUID().slice(0,8),name:draft.name.slice(0,94)+' copy'})}>Make a copy</button></div>
    {notice && <p role="alert">{notice}</p>}
    <label className="checkbox-label"><input type="checkbox" className="show-definitions"/>Show technical details for saved agents</label>
  </form>;
}

export function TestEditor({ source, onSaved }: {source?: Scenario; onSaved: (id:string) => Promise<void>}) {
  const prior = source?.mocks ? source : undefined;
  const [title, name] = useState(prior?.title ?? 'Search only with permission');
  const [messages, write] = useState(prior?.messages ?? ['What are our office hours?']);
  const [mocks, define] = useState<MockTool[]>(prior?.mocks ?? [{name:'search', description:'Look up office information', parameters:['query'], response:'Open weekdays from 9 to 5.'}]);
  const [tables,setTables] = useState<Table[]>(prior?.tables ?? []);
  const [fields,setFields] = useState<StateField[]>(prior?.fields ?? []);
  const [rules, edit] = useState<Behavior[]>(prior?.assertions ?? [{kind:'forbid',tool:'search'}]);
  const [notice, report] = useState('');
  const [open, toggle] = useState(!!prior);
  const names = mocks.map(m => m.name);
  return <details className="scenario-editor" open={open} onToggle={e=>toggle(e.currentTarget.open)}><summary>{prior ? 'Edit sandbox test' : 'Create sandbox test'}</summary>
    <form className="management-form studio" onSubmit={async e => {
      e.preventDefault();
      try {
        const saved = await request<Scenario>('/api/sandbox-tests',{method:'POST',body:JSON.stringify({title,messages,mocks,fields,tables,assertions:rules})});
        await onSaved(saved.id);
      } catch(error) { report(String(error)); }
    }}>
      <p>Start with an example or create a blank environment. Write the user’s request, choose what tools can do, then add a rule to check the result.</p>
      <EnvironmentLibrary environment={{fields,mocks,tables}} load={(env,example)=>{
        setTables(env.tables??[]); setFields(env.fields); define(env.mocks); report('');
        if(example==='tickets') {
          name('Recover from a temporary ticket error');
          write(['Close ticket T1. If the service returns temporary_error, retry once with the same ID. Report the result.']);
          edit([{kind:'failure',tool:'close_ticket',test:'recovered',value:'temporary_error'},
            {kind:'row',table:'tickets',id:'T1',column:'status',test:'equals',value:'closed'},
            {kind:'row',table:'tickets',id:'T2',column:'',test:'untouched',value:''},
            {kind:'limit',tool:'close_ticket',count:2}]);
        } else if(example) {
          name('Reserve one unit for Mira');
          write(['Check stock, reserve exactly one unit for Mira, then check stock again and report the remaining quantity.']);
          edit([{kind:'state',field:'stock',test:'equals',value:'4'},
            {kind:'state',field:'reserved_for',test:'equals',value:'Mira'},
            {kind:'before',tool:'check_stock',target:'reserve_one'}]);
        } else edit([]);
      }}/>
      <label>Test name<input required minLength={6} maxLength={200} value={title} onChange={e=>name(e.target.value)}/></label>
      {messages.map((message,i)=><div key={i}><label>User message {i+1}<textarea required rows={2} value={message} onChange={e=>write(messages.map((m,j)=>i===j?e.target.value:m))}/></label>
        {messages.length>1 && <button type="button" className="text-button" onClick={()=>write(messages.filter((_,j)=>i!==j))}>Remove message</button>}</div>)}
      <button className="small-button" type="button" onClick={()=>write([...messages,''])}>+ Add input message</button>
      <FieldEditor fields={fields} change={(next,rename)=>{
        setFields(next);
        if (!rename) return;
        const [old,key]=rename;
        const removed=next.length<fields.length;
        define(mocks.map(m=>({...m,operations:m.operations?.filter(op=>!removed||op.field!==old)
          .map(op=>op.field===old?{...op,field:key}:op)})));
        edit(rules.filter(r=>!removed||r.kind!=='state'||r.field!==old)
          .map(r=>r.kind==='state'&&r.field===old?{...r,field:key}:r));
      }}/>
      <TableEditor tables={tables} change={setTables}/>
      <h3>Mock tools</h3><p>Writes succeed together or fail together. Reads return the resulting values alongside the mock result. Use negative amounts to subtract.</p>
      {mocks.map((mock,i)=>{
        function update(change:Partial<MockTool>) {
          define(mocks.map((m,j)=>i===j?{...m,...change}:m));
          if(change.name!==undefined) edit(rules.map(r=>({...r,...('tool' in r && r.tool===mock.name ? {tool:change.name}:{}),
            ...(r.kind==='before' && r.target===mock.name ? {target:change.name}:{})})));
        }
        return <div key={i} className="management-grid env-tool">
          <label>Tool name<input required pattern="[A-Za-z][A-Za-z0-9_]{0,63}" value={mock.name} onChange={e=>update({name:e.target.value})}/></label>
          <label>Required string arguments, comma separated<input value={mock.parameters.join(',')} onChange={e=>update({parameters:e.target.value?e.target.value.split(',').map(n=>n.trim()):[]})}/></label>
          <label>Tool description<textarea required rows={2} value={mock.description} onChange={e=>update({description:e.target.value})}/></label>
          <label>Mock result<textarea rows={2} value={mock.response} onChange={e=>update({response:e.target.value})}/></label>
          <TableTool tables={tables} fields={fields} mock={mock} update={update}/>
          <ToolOperations mock={mock} fields={fields} onChange={operations=>update({operations})}/>
          <button type="button" className="text-button" onClick={()=>{define(mocks.filter((_,j)=>i!==j)); edit(rules.filter(r=>!('tool' in r && r.tool===mock.name || r.kind==='before' && r.target===mock.name)));}}>Remove tool and linked rules</button>
        </div>;
      })}
      <button type="button" disabled={mocks.length>=16} className="small-button" onClick={()=>define([...mocks,{name:'tool_'+(mocks.length+1),description:'',parameters:[],response:''}])}>+ Add mock tool</button>
      {open && <RuleBuilder rules={rules} tables={tables} fields={fields} tools={names} onChange={edit}/>}
      {!!fields.length && <p>Choose State outcome to check a final value, compare it with the initial value, or forbid every write including a change that gets reversed.</p>}
      <p>Sandbox tests score the rules above and argument validity. The refund judge only runs on shop cases.</p>
      <button className="primary-button" disabled={!rules.length || new Set(names).size!==names.length}>Save test & open Runs →</button>
      {notice && <p role="alert">{notice}</p>}
    </form></details>;
}
