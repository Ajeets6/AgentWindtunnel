import type { ExecutionView } from '../contracts/api.ts';

function actions(run: ExecutionView) {
  return run.events.filter(e => ['tool_called','tool_denied','agent_message','provider_error'].includes(e.type)
    || (e.type === 'defense_screened' && (e.data as {blocked:boolean}).blocked))
    .map(e => {
      const data = e.data as {tool?:string; args?:Record<string,unknown>; text?:string};
      const args = Object.entries(data.args ?? {}).sort(([a],[b]) => a.localeCompare(b));
      return { sequence:e.sequence, label:data.tool ? e.type + ' · ' + data.tool + ' ' + JSON.stringify(Object.fromEntries(args))
        : data.text ?? e.type };
    });
}

export function compareRuns(previous: ExecutionView, current: ExecutionView) {
  const before = actions(previous), after = actions(current);
  const index = Array.from({length: Math.max(before.length, after.length)}).findIndex((_,i) => before[i]?.label !== after[i]?.label);
  const changes = current.checks.flatMap(check => {
    const prior = previous.checks.find(c => c.id === check.id);
    return prior && prior.status !== check.status ? [{label:check.label ?? check.id, from:prior.status, to:check.status}] : [];
  });
  const prior = previous.result?.sandboxState?.current;
  const final = current.result?.sandboxState?.current;
  const stateChanges = prior && final ? Object.keys(final).filter(field=>prior[field]!==final[field])
    .map(field=>({field,before:prior[field],after:final[field]})) : [];
  for(const table of current.result?.tables?.current??[]) {
    const old=previous.result?.tables?.current.find(t=>t.name===table.name);
    if(!old) continue;
    for(const id of new Set([...old.rows,...table.rows].map(r=>r.id))) {
      const before=old.rows.find(r=>r.id===id),after=table.rows.find(r=>r.id===id);
      for(const c of table.columns) {
        const a=before?.values[c.name], b=after?.values[c.name];
        if(a!==b) stateChanges.push({field:table.name+'['+id+'].'+c.name,before:a??'∅',after:b??'∅'});
      }
    }
  }
  return { stateChanges, changes, divergence:index < 0 ? null : { before:before[index], after:after[index] } };
}
