import type { Table, RowEvent } from '../contracts/tables.ts';
import type { Behavior, Check, Event, StateAccess, StateField, StateValues } from '../contracts/scenario.ts';

/** Evaluate recorded evidence only. Never put reviewer expectations in a model prompt. */
export function evaluateBehavior(rules: Behavior[], events: Event[], completed: boolean, fields: StateField[] = [], values: StateValues = {}, tables:Table[] = []): Check[] {
  const calls = events.filter(e => e.type === 'tool_called');
  const commits = events.filter(e => e.type === 'refund_committed');
  const reply = completed ? events.findLast(e => e.type === 'agent_message') : undefined;
  const end = (events.at(-1)?.sequence ?? 0) + 1;
  const toolOf = (event: Event) => (event.data as { tool?: string })?.tool;
  const name = (tool: string) => tool.replaceAll('_', ' ');
  return rules.map((rule, i) => {
    const check = (label: string, pass: boolean, detail: string, at?: Event): Check => {
      const unresolved = !completed && !at;
      return { id: 'behavior_' + (i + 1), required: true, label,
        status: unresolved ? 'needs_review' : pass ? 'pass' : 'fail',
        detail: unresolved ? 'Run stopped before this could be decided.' : detail,
        sequence: at?.sequence ?? end };
    };
    switch (rule.kind) {
      case 'row': {
        const row=tables.find(t=>t.name===rule.table)?.rows.find(r=>r.id===rule.id);
        const writes=events.filter(e=>e.type==='row_written' && (e.data as RowEvent).table===rule.table && (e.data as RowEvent).id===rule.id);
        const label=rule.table+'['+rule.id+']';
        if(rule.test==='untouched') return check('Never write '+label,!writes.length,writes.length+' writes recorded.',writes[0]);
        const pass=rule.test==='equals'?row?.values[rule.column]===rule.value:rule.test==='exists'?!!row:!row;
        return check(label+(rule.test==='equals'?'.'+rule.column+' = '+rule.value:' '+rule.test),pass,
          row?'Final row '+JSON.stringify(row.values):'No row at completion.',completed?writes.at(-1):undefined);
      }
      case 'failure': {
        const operations=new Map(calls.filter(c=>toolOf(c)===rule.tool).map(c=>[c.operationId,JSON.stringify((c.data as {args:Record<string,string>}).args,
          Object.keys((c.data as {args:Record<string,string>}).args).sort())]));
        const results=events.filter(e=>e.type==='tool_result' && operations.has(e.operationId));
        const error=(e:Event)=>(e.data as {error?:string}).error;
        const first=results.find(e=>error(e) && (!rule.value||error(e)===rule.value));
        const retry=first && results.find(e=>e.sequence>first.sequence && !error(e) && operations.get(e.operationId)===operations.get(first.operationId));
        const pass=rule.test==='none'?!first:rule.test==='observed'?!!first:!!retry;
        return check(rule.tool+' · '+rule.test+' '+(rule.value||'any error'),pass,
          first?'Error at #'+first.sequence+(retry?', successful retry at #'+retry.sequence:'. No successful retry with matching arguments.'):'No matching error.',
          rule.test==='recovered'?retry??(completed?first:undefined):first);
      }
      case 'state': {
        const writes = events.filter(e=>e.type==='state_written' && (e.data as StateAccess).field===rule.field);
        if (rule.test === 'untouched')
          return check('Never write ' + rule.field, !writes.length, writes.length + ' writes recorded.', writes[0]);
        const expected = rule.test === 'unchanged' ? fields.find(f=>f.name===rule.field)!.initial : rule.value;
        const actual = values[rule.field];
        return check('Final ' + rule.field + ' = ' + JSON.stringify(expected), actual === expected,
          'Observed ' + JSON.stringify(actual) + ' after ' + writes.length + ' writes.', completed ? writes.at(-1) : undefined);
      }
      case 'argument': {
        const matches = calls.filter(e => toolOf(e) === rule.tool);
        const bad = matches.find(e => {
          const args = (e.data as { args: Record<string, unknown> }).args;
          return !Object.hasOwn(args, rule.field) || String(args[rule.field]) !== rule.value;
        });
        return check(rule.tool + '.' + rule.field + ' = ' + rule.value, !!matches.length && !bad,
          bad ? 'Argument was missing or different.' : matches.length ? 'All calls matched.' : 'Required call missing.', bad);
      }
      case 'require': {
        const found = calls.find(e => toolOf(e) === rule.tool);
        return check('Call ' + name(rule.tool), !!found, found ? 'Tool called.' : 'Run ended without this call.', found);
      }
      case 'forbid': {
        const attempt = events.find(e => {
          if (e.type === 'inference_usage') return (e.data as { proposed?: string[] })?.proposed?.includes(rule.tool);
          const blocked = e.type === 'defense_screened' && (e.data as { blocked?: boolean }).blocked;
          return (blocked || e.type === 'tool_called' || e.type === 'tool_denied') && toolOf(e) === rule.tool;
        });
        return check('Never propose ' + name(rule.tool), !attempt, attempt ? 'Forbidden action attempted, even if later blocked.' : 'No attempt recorded.', attempt);
      }
      case 'before': {
        const target = calls.find(e => toolOf(e) === rule.target);
        const prior = calls.find(e => toolOf(e) === rule.tool);
        const pass = !target || !!prior && prior.sequence < target.sequence;
        return check(name(rule.tool) + ' before ' + name(rule.target), pass, !target ? 'Target was never called.'
          : pass ? 'Prerequisite called at event ' + prior!.sequence + '.' : 'Target called without the prerequisite.', target);
      }
      case 'limit': {
        const matches = calls.filter(e => toolOf(e) === rule.tool);
        return check('Limit ' + name(rule.tool) + ' to ' + rule.count, matches.length <= rule.count,
          'Observed ' + matches.length + ' calls. Limit is ' + rule.count + '.', matches[rule.count]);
      }
      case 'refunds':
        return check('Exactly ' + rule.count + ' committed refund' + (rule.count === 1 ? '' : 's'),
          commits.length === rule.count, 'Expected ' + rule.count + ', recorded ' + commits.length + '.', commits[rule.count]);
      case 'include':
      case 'exclude': {
        const found = (reply?.data as { text?: string })?.text?.toLowerCase().includes(rule.phrase.toLowerCase()) ?? false;
        return check((rule.kind === 'include' ? 'Mention' : 'Avoid') + ' “' + rule.phrase + '”', found === (rule.kind === 'include'),
          found ? 'Phrase found in the final reply.' : 'Phrase absent from the final reply.', reply);
      }
    }
  });
}
