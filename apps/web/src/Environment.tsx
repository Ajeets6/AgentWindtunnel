import { ticketExample } from './Tables.tsx';
import { useEffect, useState } from 'react';
import { environmentSchema, type Environment, type MockTool, type SavedEnvironment, type StateField } from '../../../packages/contracts/scenario.ts';
import { request } from './api.ts';

const inventory: Environment = {
  fields: [{name:'stock', type:'integer', initial:'5'}, {name:'reserved_for', type:'text', initial:''}],
  mocks: [
    { name:'check_stock', description:'Read available units and current reservation.', parameters:[], response:'Inventory',
      operations:[{operation:'read', field:'stock'}, {operation:'read', field:'reserved_for'}] },
    { name:'reserve_one', description:'Reserve exactly one unit for a customer.', parameters:['customer'], response:'Reservation saved.',
      operations:[{operation:'add',field:'stock',source:'literal',value:'-1'},
        {operation:'set',field:'reserved_for',source:'argument',value:'customer'}] },
  ],
};

export function EnvironmentLibrary({environment,load}:{environment:Environment;load:(env:Environment,example:boolean|'tickets')=>void}) {
  const [items,setItems] = useState<SavedEnvironment[]>([]);
  const [name,setName] = useState('');
  const [notice,report] = useState('');
  useEffect(()=>{
    let active=true;
    request<{environments:SavedEnvironment[]}>('/api/environments').then(r=>{
      if(active) setItems(r.environments);
    }).catch(e=>report(String(e)));
    return ()=>{active=false;};
  },[]);
  async function save() {
    const parsed=environmentSchema.safeParse(environment);
    if(!parsed.success) return report(parsed.error.issues.map(i=>i.message).join(', '));
    try {
      const item=await request<SavedEnvironment>('/api/environments',{method:'POST',body:JSON.stringify({name,environment})});
      setItems(old=>[...old,item]); report('Saved ' + item.name + ' for reuse in other tests.');
    } catch(error) {report(String(error));}
  }
  return <section className="env-panel">
    <h3>Environment library</h3>
    <p>Loading a template replaces the draft tables, fields, tools and checks. Saved tests keep their own copies.</p>
    <div className="management-grid">
      <label>Load environment<select value="" onChange={e=>{
        if(e.target.value==='blank') {
          load({fields:[],mocks:[]},false); setName(''); report(''); return;
        }
        if(e.target.value==='tickets') {
          load(ticketExample,'tickets'); setName('Ticket service'); report(''); return;
        }
        const example=e.target.value==='inventory';
        const selected=example ? inventory : items.find(item=>item.id===e.target.value);
        if(selected) {
          load(selected,example);
          setName(example?'Inventory':items.find(item=>item.id===e.target.value)!.name);
          report('');
        }
      }}><option value="">Choose a template…</option><option value="tickets">Tickets · retry example</option><option value="blank">Blank environment</option><option value="inventory">Inventory · example test</option>
        {items.map((item,i)=><option key={item.id} value={item.id}>{item.name} · #{i+1}</option>)}
      </select></label>
      <label>Environment name<input maxLength={100} placeholder="Name this setup" value={name} onChange={e=>setName(e.target.value)}/></label>
    </div>
    <button type="button" className="small-button" disabled={!name.trim()} onClick={save}>Save environment copy</button>
    {notice && <p role="status">{notice}</p>}
  </section>;
}

export function FieldEditor({fields,change}:{fields:StateField[];change:(next:StateField[],rename?:[string,string])=>void}) {
  return <section className="env-panel">
    <h3>Initial state</h3>
    <p>Every execution starts with these values. Tools can access only the fields assigned below.</p>
    {fields.map((field,i)=>{
      const update=(patch:Partial<StateField>)=>change(fields.map((f,j)=>i===j?{...f,...patch}:f),
        patch.name===undefined?undefined:[field.name,patch.name]);
      return <div key={i} className="env-line">
        <label>Field name<input required pattern="[a-zA-Z][a-zA-Z0-9_]{0,63}" value={field.name} onChange={e=>update({name:e.target.value})}/></label>
        <label>Data type<select value={field.type} onChange={e=>update({type:e.target.value as StateField['type'],
          initial:e.target.value==='integer'?'0':e.target.value==='boolean'?'false':''})}>
          <option value="text">Text</option><option value="integer">Integer</option><option value="boolean">Boolean</option>
        </select></label>
        <label>Initial value{field.type==='boolean'?<select value={field.initial} onChange={e=>update({initial:e.target.value})}>
          <option>false</option><option>true</option></select>:<input required={field.type==='integer'} maxLength={1024}
            value={field.initial} onChange={e=>update({initial:e.target.value})}/>}</label>
        <button type="button" className="small-button" aria-label={'Remove field '+field.name+' and linked operations and rules'}
          onClick={()=>change(fields.filter((_,j)=>i!==j),[field.name,''])}>Remove</button>
      </div>;
    })}
    <button type="button" className="small-button" disabled={fields.length>=32} onClick={()=>{
      let i=fields.length+1;
      while(fields.some(f=>f.name==='field_'+i)) i++;
      change([...fields,{name:'field_'+i,type:'text',initial:''}]);
    }}>+ Add field</button>
    {!!fields.length && <p>Removing a field also removes its operations and rules.</p>}
  </section>;
}

type Operations = NonNullable<MockTool['operations']>;
export function ToolOperations({mock,fields,onChange}:{mock:MockTool;fields:StateField[];onChange:(ops:Operations)=>void}) {
  if(!fields.length) return null;
  const ops=mock.operations??[];
  return <section className="env-ops" aria-label={mock.name+' operations'}>
    {ops.map((op,i)=>{
      const update=(next:Operations[number])=>onChange(ops.map((old,j)=>i===j?next:old));
      const field=fields.find(f=>f.name===op.field);
      return <div className="env-line" key={i}>
        <label>Operation<select value={op.operation} onChange={e=>{
          const operation=e.target.value as Operations[number]['operation'];
          if(operation==='read') update({operation,field:op.field});
          else update({operation,field:op.field,source:'literal',value:operation==='add'?'1':field?.initial??''});
        }}>
          <option value="read">Read into result</option><option value="set">Set value</option>
          <option value="add" disabled={field?.type!=='integer'}>Add integer</option>
        </select></label>
        <label>State field<select value={op.field} onChange={e=>{
          const target=fields.find(f=>f.name===e.target.value)!;
          if(op.operation==='add' && target.type!=='integer') update({operation:'set',field:target.name,source:'literal',value:target.initial});
          else update({...op,field:target.name});
        }}>
          {fields.map(f=><option key={f.name} value={f.name}>{f.name}</option>)}
        </select></label>
        {op.operation!=='read' && <>
          <label>Value source<select value={op.source} onChange={e=>update({...op,source:e.target.value as 'literal'|'argument',
            value:e.target.value==='literal'?'':mock.parameters[0]})}>
            <option value="literal">Fixed value</option><option value="argument" disabled={!mock.parameters.length}>Tool argument</option>
          </select></label>
          {op.source==='argument'?<label>Argument<select required value={op.value} onChange={e=>update({...op,value:e.target.value})}>
            <option value="">Choose argument</option>{mock.parameters.map(p=><option key={p}>{p}</option>)}
          </select></label>:<label>{op.operation==='add'?'Amount to add':'New value'}<input maxLength={1024} value={op.value} onChange={e=>update({...op,value:e.target.value})}/></label>}
        </>}
        <button type="button" className="small-button" aria-label={'Remove operation '+(i+1)} onClick={()=>onChange(ops.filter((_,j)=>i!==j))}>×</button>
      </div>;
    })}
    <button type="button" className="small-button" disabled={ops.length>=12} onClick={()=>onChange([...ops,{operation:'read',field:fields[0].name}])}>+ Add operation</button>
  </section>;
}
