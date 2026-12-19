import { accepts, type MockTool } from '../contracts/scenario.ts';
import { checkTables, type RowEvent, type Table } from '../contracts/tables.ts';
import { append, type ShopState } from './shop.ts';

type Plan = { stop:true } | { stop:false; tables?:Table[]; event?:RowEvent };

/** Resolve against the pre-call snapshot. Only the caller can publish the staged row. */
export function planCall(state:ShopState, mock:MockTool, args:Record<string,string>, operationId:string):Plan {
  const action=mock.action;
  const resolve=(binding:{source:string;value:string})=>binding.source==='argument'?args[binding.value]:binding.value;
  const table=state.tables?.find(t=>t.name===action?.table);
  const id=action ? resolve(action.key) : '';
  const before=table?.rows.find(r=>r.id===id);
  const attempt=state.events.filter(e=>e.type==='tool_called' && (e.data as {tool:string}).tool===mock.name).length;
  const stop=(error:string):Plan=>{
    append(state,'tool_result',{error,...(table?{table:table.name,id}:{})},operationId);
    return {stop:true};
  };
  function lookup(path:string) {
    const [source,key,col]=path.split('.');
    switch(source) {
      case 'attempt': return String(attempt);
      case 'arg': return args[key];
      case 'field': return state.values?.[key];
      case 'row': return key==='exists'?String(!!before):before?.values[col];
      case 'related': {
        const parent=table?.columns.find(c=>c.name===key)?.references;
        return state.tables?.find(t=>t.name===parent)?.rows.find(r=>r.id===before?.values[key])?.values[col];
      }
    }
  }
  for(const [index,rule] of (mock.conditions??[]).entries()) {
    const actual=lookup(rule.left), expected=resolve(rule.right);
    const numeric=actual!==undefined && accepts('integer',actual) && accepts('integer',expected);
    const matched=actual!==undefined && (rule.operator==='equals'?actual===expected:
      rule.operator==='differs'?actual!==expected:numeric && (rule.operator==='below'?Number(actual)<Number(expected):Number(actual)>Number(expected)));
    const [,reference]=rule.left.split('.');
    const parent=rule.left.startsWith('related.') ? table?.columns.find(c=>c.name===reference)?.references : undefined;
    append(state,'condition_checked',{tool:mock.name,attempt,index:index+1,left:rule.left,actual:actual??null,
      ...(parent?{relatedTable:parent,relatedId:before?.values[reference]}:{}),
      operator:rule.operator,expected,matched,outcome:matched?rule.outcome:'continue',table:table?.name,id},operationId);
    if(!matched) continue;
    if(rule.outcome==='error') return stop(rule.message);
    append(state,'tool_result',{result:rule.message},operationId);
    return {stop:true};
  }
  if(!action || !table) return {stop:false};
  if(!id || id.length>100 || id.trim()!==id) return stop('invalid_key');
  if(action.operation==='insert') {
    if(before) return stop('duplicate_key');
    if(table.rows.length>=100) return stop('table_full');
  } else if(!before) return stop('row_not_found');
  const values={...before?.values};
  for(const w of action.writes) {
    const value=resolve(w);
    if(value.length>512) return stop('cell_too_long');
    values[w.column]=value;
  }
  const after=action.operation==='delete'?null:{id,values};
  const event:RowEvent={table:table.name,id,tool:mock.name,operation:action.operation,before:before??null,after};
  if(action.operation==='read') return {stop:false,event};
  const rows=after ? before ? table.rows.map(r=>r===before?after:r) : [...table.rows,after] : table.rows.filter(r=>r!==before);
  const tables=state.tables!.map(t=>t===table?{...t,rows}:t);
  const error=checkTables(tables,accepts);
  return error ? stop(error) : {stop:false,tables,event};
}
