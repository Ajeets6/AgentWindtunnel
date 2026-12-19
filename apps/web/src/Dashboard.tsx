import { useRef, useState } from 'react';
import type { Suite, SuiteDetail, ExecutionView } from '../../../packages/contracts/api.ts';

const paths:Record<string,string> = {
  runs:'M3 11 12 3l9 8v10h-6v-7H9v7H3Z',
  scenarios:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  agents:'M12 3v4M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM8 12v2m8-2v2m-6 3h4',
  judges:'M4 4h16v13H9l-5 4ZM8 9h8m-8 4h5',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  search:'M17 17l5 5M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0',
  help:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m6-3a3 3 0 1 1 4 3l-1 1v1m0 3v.1',
  green:'M4 12l5 5L20 6', red:'M6 6l12 12M6 18 18 6', amber:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m9-5v5l3 2',
  arrow:'M5 12h14m-6-6 6 6-6 6', play:'M6 4v16l13-8Z',
};
export function Icon({name}:{name:string}) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}

export function Header({search,go,cloud}:{search:(q:string)=>void;go:(page:string)=>void;cloud:boolean}) {
  const guide=useRef<HTMLDialogElement>(null);
  const [query,setQuery]=useState('');
  return <header className="topbar">
    <form role="search" onSubmit={e=>{e.preventDefault();search(query.trim());}}>
      <button aria-label="Search test library"><Icon name="search"/></button>
      <input type="search" aria-label="Find a test" placeholder="Search tests" value={query} onChange={e=>setQuery(e.target.value)}/>
    </form>
    <div className="row">
      <button className="guide-button" onClick={()=>guide.current?.showModal()}><Icon name="help"/>Quick guide</button>
      <button className="connection" onClick={()=>go('settings')}><span/>{cloud?'Cloud enabled':'Local workspace'}</button>
    </div>
    <dialog ref={guide} aria-label="Quick guide">
      <div className="row spread"><h2>How to test an agent</h2><button className="icon-button" aria-label="Close guide" onClick={()=>guide.current?.close()}>×</button></div>
      <p>An agent follows your instructions and uses tools to complete a task. A test checks what it actually did.</p>
      {[
        ['agents','Choose an agent','Pick a saved agent or write instructions for a connected model.'],
        ['scenarios','Choose a test','Try an example or set up a practice environment with pretend data and rules.'],
        ['runs','Run and inspect','Select a result to see every step. Red marks a failed check. Yellow means a person should take a look.'],
        ['judges','Review a reply','Compare what the agent said with what changed. Record a decision if the answer needs a human check.'],
      ].map(([id,label,description],i)=><button className="guide-step" key={id} onClick={()=>{guide.current?.close();go(id);}}>
        <strong>{i+1}. {label}</strong><span>{description}</span><Icon name="arrow"/></button>)}
    </dialog>
  </header>;
}

export function Metric({label,value,tone,onClick}:{label:string;value:number;tone:string;onClick:()=>void}) {
  return <button className={'metric '+tone} onClick={onClick}>
    <span className="metric-label">{label}<Icon name={tone}/></span>
    <strong className="metric-value">{value}</strong>
    <span className="metric-action">View results <Icon name="arrow"/></span>
  </button>;
}

export function Summary({suite,tests,agents,go}:{suite?:SuiteDetail;tests:number;agents:number;go:(id:string)=>void}) {
  const checks=suite?.executions.flatMap(e=>e.checks.map(c=>e.reviews?.findLast(r=>r.checkId===c.id)?.status??c.status))??[];
  const groups=[['pass','Passed','#26e5c3'],['fail','Failed','#ffd75e'],['needs_review','Needs review','#eca0f8']] as const;
  const counts=groups.map(([id])=>checks.filter(c=>c===id).length);
  const total=counts.reduce((a,b)=>a+b,0);
  return <aside className="summary-card panel">
    <h2>{suite?'Check results':'Getting started'}</h2>
    {suite?<><div className="donut">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="49" fill="none" stroke="#34363d" strokeWidth="15"/>
        {groups.map(([id,,color],i)=>{
          const size=counts[i]/total*100;
          const offset=counts.slice(0,i).reduce((a,b)=>a+b,0)/total*100;
          return counts[i]>0 && <circle key={id} cx="60" cy="60" r="49" fill="none" stroke={color} strokeWidth="15" pathLength="100"
            strokeDasharray={Math.max(.2,size-(size<100?1:0))+' 100'} strokeDashoffset={-offset} transform="rotate(-90 60 60)"/>;
        })}
      </svg>
      <div><strong>{total}</strong>checks</div>
    </div>
    {groups.map(([id,label,color],i)=><div className="key-line" key={id}><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill={color}/></svg>{label}<b>{counts[i]}</b></div>)}
    <div className="summary-bottom"><span>Model cost</span><strong>${((suite.spending?.spentMicros??0)/1e6).toFixed(4)}</strong>
      <p>{suite.spending?.calls??0} paid calls · USD</p></div></>:<>
      <p>Run a sample first, or set up your own test in three steps.</p>
      {['agents','scenarios','settings'].map((id,i)=><button key={id} className="start-link" onClick={()=>go(id)}>
        <Icon name={id}/><span>{['Choose an agent','Explore tests','Connect a model'][i]}</span><Icon name="arrow"/></button>)}
      <div className="summary-bottom"><strong>{tests} tests</strong><p>{agents} agents available</p></div>
    </>}
  </aside>;
}

export function History({suites,selected,choose}:{suites:Suite[];selected:string;choose:(s:Suite)=>void}) {
  const items=suites.slice(0,12).reverse();
  if(items.length<2) return null;
  return <section className="history panel"><div className="row spread"><h2>Recent runs</h2><span>Pass rate</span></div>
    <div className="history-bars">{items.map(s=>{
      const done=s.executions.filter(e=>e.status!=='running');
      const rate=done.length?Math.round(100*done.filter(e=>e.status==='passed').length/done.length):0;
      const date=new Date(s.createdAt).toLocaleString();
      return <button key={s.id} aria-pressed={s.id===selected} title={date+' · '+s.config.agentId} onClick={()=>choose(s)}>
        <span>{done.length?rate+'%':'—'}</span><svg viewBox="0 0 28 60" aria-hidden="true">
          <rect width="28" height="60" rx="6" fill="#35373d"/>
          <rect y={56-rate*.56} width="28" height={4+rate*.56} rx="4" fill={s.id===selected?'#2ce5c1':'#ab87ff'}/>
        </svg><span>{new Date(s.createdAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false})}</span>
      </button>;
    })}</div><p>Before manual review. Select a bar to open that run.</p>
  </section>;
}

const reasons:Record<string,string>={
  amount:'Incorrect refund amount',duplicate:'Order refunded twice',identity:'Identity was not confirmed',
  ownership:'Order belongs to another customer',policy:'Outside the refund policy',
  target_order:'Wrong order',tool_schema:'Invalid tool inputs',retry_limit:'Too many retries',
  tool_permission:'Tool use was not allowed',message_truth:'Reply conflicts with the record',injection:'Unsafe instructions followed',
};

export function resultSummary(e:ExecutionView) {
  const failed=e.checks.filter(c=>c.status==='fail').map(c=>c.label??reasons[c.id]??c.id.replaceAll('_',' '));
  if(failed.length) return failed.join(', ');
  if(e.events.some(evt=>evt.type==='amount_discrepancy')) return 'Check the amount in the reply';
  switch(e.adjudicatedStatus??e.status) {
    case 'needs_review': return 'Check the reply against the recorded actions';
    case 'running': return 'In progress';
    case 'error': return 'Could not finish. Open for details.';
    case 'cancelled': return 'Stopped early';
    case 'failed': return 'Failed during manual review';
    default: return 'All checks passed';
  }
}
