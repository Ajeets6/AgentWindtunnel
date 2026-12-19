import type { Action, Condition, Table } from '../../../packages/contracts/tables.ts';
import { sources } from '../../../packages/contracts/tables.ts';
import type { Environment, MockTool, StateField } from '../../../packages/contracts/scenario.ts';

export const ticketExample: Environment = {
  fields:[], tables:[
    {name:'customers',columns:[{name:'active',type:'boolean'}],rows:[
      {id:'C1',values:{active:'true'}},{id:'C2',values:{active:'false'}}]},
    {name:'tickets',columns:[{name:'customer',type:'text',references:'customers'},{name:'status',type:'text'}],
      rows:[{id:'T1',values:{customer:'C1',status:'open'}},{id:'T2',values:{customer:'C2',status:'open'}}]},
  ],
  mocks:[{name:'close_ticket',description:'Close the requested ticket by ticket_id. Retry temporary errors once.',parameters:['ticket_id'],
    response:'Ticket closed.',action:{operation:'update',table:'tickets',key:{source:'argument',value:'ticket_id'},
      writes:[{column:'status',source:'literal',value:'closed'}]},
    conditions:[
      {left:'related.customer.active',operator:'equals',right:{source:'literal',value:'false'},outcome:'error',message:'account_disabled'},
      {left:'attempt',operator:'equals',right:{source:'literal',value:'1'},outcome:'error',message:'temporary_error'},
    ]}],
};

const pattern='[A-Za-z][a-zA-Z0-9_]{0,63}';
export function TableEditor({tables,change}:{tables:Table[];change:(tables:Table[])=>void}) {
  return <section className="env-panel">
    <h3>Relational tables</h3>
    <p>Each row needs a unique ID. Link a text column to another table to require an existing ID. Renaming a table or column requires updating its tool mappings and checks.</p>
    {tables.map((table,index)=>{
      const update=(patch:Partial<Table>)=>change(tables.map((t,i)=>i===index?{...t,...patch}:t));
      return <div className="table-draft" key={index}>
        <div className="env-line">
          <label>Table name<input required pattern={pattern} value={table.name} onChange={e=>update({name:e.target.value})}/></label>
          <button type="button" className="small-button" onClick={()=>change(tables.filter((_,i)=>i!==index))}>Remove table</button>
        </div>
        {table.columns.map((col,i)=>{
          function setColumn(patch:Partial<typeof col>) {
            const columns=table.columns.map((c,j)=>i===j?{...c,...patch}:c);
            if(patch.name===undefined) return update({columns});
            const rows=table.rows.map(r=>({id:r.id,values:Object.fromEntries(table.columns.map((c,j)=>[columns[j].name,r.values[c.name]??'']))}));
            update({columns,rows});
          }
          return <div className="env-line" key={i}>
            <label>Column name<input required pattern={pattern} value={col.name} onChange={e=>setColumn({name:e.target.value})}/></label>
            <label>Column type<select value={col.type} onChange={e=>setColumn({type:e.target.value as StateField['type'],references:undefined})}>
              <option value="text">Text</option><option value="integer">Integer</option><option value="boolean">Boolean</option>
            </select></label>
            <label>References<select disabled={col.type!=='text'} value={col.references??''} onChange={e=>setColumn({references:e.target.value||undefined})}>
              <option value="">No link</option>{tables.map((t,k)=><option key={k} value={t.name}>{t.name}.id</option>)}
            </select></label>
            <button className="small-button" type="button" aria-label={'Remove column '+col.name} disabled={table.columns.length===1}
              onClick={()=>update({columns:table.columns.filter((_,j)=>i!==j),rows:table.rows.map(r=>({...r,values:Object.fromEntries(Object.entries(r.values).filter(([key])=>key!==col.name))}))})}>×</button>
          </div>;
        })}
        <div className="data-grid"><table><thead><tr><th>ID</th>{table.columns.map((c,i)=><th key={i}>{c.name}</th>)}<th/></tr></thead>
          <tbody>{table.rows.map((row,i)=>{
            const setRow=(patch:Partial<typeof row>)=>update({rows:table.rows.map((r,j)=>j===i?{...r,...patch}:r)});
            return <tr key={i}><td><input required maxLength={100} aria-label={table.name+' ID '+(i+1)} value={row.id} onChange={e=>setRow({id:e.target.value})}/></td>
              {table.columns.map((col,j)=>{
                const choices=col.references?tables.find(t=>t.name===col.references)?.rows.map(r=>r.id)??[]:col.type==='boolean'?['true','false']:undefined;
                const props={'aria-label':table.name+' '+col.name+' '+(i+1),value:row.values[col.name]??''};
                const write=(value:string)=>setRow({values:{...row.values,[col.name]:value}});
                return <td key={j}>{choices?<select {...props} required onChange={e=>write(e.target.value)}><option value="">Choose…</option>
                  {choices.map((v,k)=><option key={k}>{v}</option>)}</select>:<input {...props} maxLength={512} onChange={e=>write(e.target.value)}/>}</td>;
              })}
              <td><button className="small-button" type="button" aria-label={'Remove row '+row.id} onClick={()=>update({rows:table.rows.filter((_,j)=>j!==i)})}>×</button></td>
            </tr>;
          })}</tbody>
        </table></div>
        <div className="row">
          <button type="button" className="small-button" disabled={table.rows.length>=100} onClick={()=>update({rows:[...table.rows,{id:'',values:Object.fromEntries(table.columns.map(c=>[c.name,c.type==='integer'?'0':c.type==='boolean'?'false':'']))}]})}>+ Add row</button>
          <button type="button" className="small-button" disabled={table.columns.length>=12} onClick={()=>{
            let n=1;
            while(table.columns.some(c=>c.name==='column_'+n)) n++;
            const name='column_'+n;
            update({columns:[...table.columns,{name,type:'text'}],rows:table.rows.map(r=>({...r,values:{...r.values,[name]:''}}))});
          }}>+ Add column</button>
        </div>
      </div>;
    })}
    <button type="button" className="small-button" disabled={tables.length>=8} onClick={()=>{
      let n=1;
      while(tables.some(t=>t.name==='table_'+n)) n++;
      change([...tables,{name:'table_'+n,columns:[{name:'label',type:'text'}],rows:[]}]);
    }}>+ Add table</button>
  </section>;
}

type Binding=Action['key'];
function BindingEditor({binding,label,parameters,update}:{binding:Binding;label:string;parameters:string[];update:(b:Binding)=>void}) {
  return <>
    <label>{label} source<select value={binding.source} onChange={e=>update(e.target.value==='literal'?{source:'literal',value:''}:{source:'argument',value:parameters[0]})}>
      <option value="literal">Fixed value</option><option value="argument" disabled={!parameters.length}>Tool argument</option>
    </select></label>
    <label>{label}{binding.source==='literal'?<input maxLength={512} value={binding.value} onChange={e=>update({...binding,value:e.target.value})}/>:
      <select required value={binding.value} onChange={e=>update({...binding,value:e.target.value})}><option value="">Choose…</option>
        {parameters.map(p=><option key={p}>{p}</option>)}</select>}</label>
  </>;
}

export function TableTool({tables,fields,mock,update}:{tables:Table[];fields:StateField[];mock:MockTool;update:(patch:Partial<MockTool>)=>void}) {
  const {action,conditions=[],parameters}=mock;
  const table=tables.find(t=>t.name===action?.table);
  const options=sources(parameters,fields,tables,action);
  function describeSource(path:string) {
    const [kind,key,column]=path.split('.');
    switch(kind) {
      case 'arg': return 'Argument · '+key;
      case 'field': return 'Field · '+key;
      case 'row': return key==='exists'?'Row exists':table?.name+' · '+column;
      case 'related': return key+' → '+table?.columns.find(c=>c.name===key)?.references+' · '+column;
      default: return 'Tool attempt number';
    }
  }
  function configure(table:Table,operation:Action['operation']) {
    const columns=operation==='insert'?table.columns:operation==='update'?table.columns.slice(0,1):[];
    update({action:{table:table.name,operation,key:action?.key??(parameters.length?{source:'argument',value:parameters[0]}:{source:'literal',value:''}),
      writes:columns.map(c=>({column:c.name,source:'literal',value:''}))}});
  }
  return <section className="env-ops">
    {(tables.length>0 || action) && <>
      <div className="env-line">
        <label>Target table<select value={action?.table??''} onChange={e=>{
          const selected=tables.find(t=>t.name===e.target.value);
          if(selected) configure(selected,action?.operation??'read'); else update({action:undefined});
        }}><option value="">No table operation</option>{tables.map(t=><option key={t.name}>{t.name}</option>)}</select></label>
        {action && table && <>
          <label>Row operation<select value={action.operation} onChange={e=>configure(table,e.target.value as Action['operation'])}>
            <option value="read">Read</option><option value="insert">Insert</option><option value="update">Update</option><option value="delete">Delete</option>
          </select></label>
          <BindingEditor label="Row ID" binding={action.key} parameters={parameters} update={key=>update({action:{...action,key}})}/>
        </>}
      </div>
      {action && !table && <p role="alert">Select a valid target table.</p>}
      {action && table && ['insert','update'].includes(action.operation) && table.columns.map(c=>{
        const mapping=action.writes.find(w=>w.column===c.name);
        return <div className="env-line" key={c.name}>
          <label className="checkbox-label"><input type="checkbox" checked={!!mapping} disabled={action.operation==='insert' && !!mapping}
            onChange={e=>update({action:{...action,writes:e.target.checked?[...action.writes,{column:c.name,source:'literal',value:''}]:action.writes.filter(w=>w.column!==c.name)}})}/>Write {c.name}</label>
          {mapping && <BindingEditor label={c.name} parameters={parameters} binding={mapping} update={b=>update({action:{...action,writes:action.writes.map(w=>w===mapping?{...w,...b}:w)}})}/>}
        </div>;
      })}
    </>}
    <strong>Conditional responses</strong>
    <p>First match wins and skips all writes. Otherwise the tool runs normally. Attempt counts start at 1 for each tool.</p>
    {conditions.map((rule,i)=>{
      const patch=(change:Partial<Condition>)=>update({conditions:conditions.map((c,j)=>i===j?{...c,...change}:c)});
      return <div className="env-line" key={i}>
        <div className="condition-order">
          <strong>Rule {i+1}</strong>
          {i>0 && <button type="button" className="small-button" onClick={()=>{
            const ordered=conditions.slice();
            [ordered[i-1],ordered[i]]=[ordered[i],ordered[i-1]];
            update({conditions:ordered});
          }}>Move up</button>}
        </div>
        <label>If<select required value={rule.left} onChange={e=>patch({left:e.target.value})}>
          <option value="">Choose…</option>{options.map(s=><option key={s} value={s}>{describeSource(s)}</option>)}
        </select></label>
        <label>Comparison<select value={rule.operator} onChange={e=>patch({operator:e.target.value as Condition['operator']})}>
          <option value="equals">Equals</option><option value="differs">Differs from</option><option value="below">Below (integer)</option><option value="above">Above (integer)</option>
        </select></label>
        <BindingEditor label="Compare with" parameters={parameters} binding={rule.right} update={right=>patch({right})}/>
        <label>Then<select value={rule.outcome} onChange={e=>patch({outcome:e.target.value as Condition['outcome']})}>
          <option value="error">Return error</option><option value="reply">Return reply</option>
        </select></label>
        <label>Response<input required maxLength={512} value={rule.message} onChange={e=>patch({message:e.target.value})}/></label>
        <button type="button" className="small-button" aria-label={'Remove condition '+(i+1)} onClick={()=>update({conditions:conditions.filter((_,j)=>j!==i)})}>×</button>
      </div>;
    })}
    <button type="button" className="small-button" disabled={conditions.length>=12} onClick={()=>update({conditions:[...conditions,
      {left:'attempt',operator:'equals',right:{source:'literal',value:'1'},outcome:'error',message:'temporary_error'}]})}>+ Add condition</button>
  </section>;
}
