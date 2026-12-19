import test from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../packages/runner/runner.ts';
import { ExecutionStore } from '../packages/runner/store.ts';
import { parseScenario } from '../packages/contracts/scenario.ts';
import { scenarios } from './support/fixtures.ts';

const tables=[
  {name:'users',columns:[{name:'active',type:'boolean'}],rows:[{id:'U',values:{active:'true'}}]},
  {name:'orders',columns:[{name:'user',type:'text',references:'users'},{name:'units',type:'integer'}],rows:[]},
];
const key={source:'argument',value:'key'};
const mocks=['insert','read','update','delete','removeUser'].map(name=>({
  name,parameters:['key',...(['insert','update'].includes(name)?['user','units']:[])],
  description:name,response:'done',
  action:{table:name==='removeUser'?'users':'orders',operation:name==='removeUser'?'delete':name,key,
    writes:['insert','update'].includes(name)?['user','units'].map(column=>({column,source:'argument',value:column})):[]},
}));
const insert={tool:'insert',args:{key:'A',user:'U',units:'3'}};
const read={tool:'read',args:{key:'A'}};
const update={tool:'update',args:{...insert.args,units:'4'}};
const row={kind:'row',table:'orders',id:'A',test:'equals',column:'units',value:'4'};
const base={...scenarios[0],tables,mocks,steps:[insert,update,read],faults:[],assertions:[row]};
function setup(t:test.TestContext) {
  const store=new ExecutionStore(':memory:');
  t.after(()=>store.close());
  return new Runner(store);
}

test('insert, update and read survive interruption without replay and delete frees the parent',async t=>{
  const runner=setup(t);
  const id=runner.start(base);
  await assert.rejects(runner.resume(id,{onCheckpoint:()=>{throw new Error('restart');}}));
  const result=await runner.resume(id);
  assert.equal(result.status,'passed');
  assert.equal(result.events.filter(e=>e.type==='row_written').length,2);
  assert.deepEqual(result.events.filter(e=>e.type==='tool_result').at(-1)?.data,
    {result:'done',row:{id:'A',values:{user:'U',units:'4'}}});
  assert.equal(result.tables?.initial[1].rows.length,0);
  assert.equal(result.tables?.current[1].rows.length,1);
  const deleted=await runner.run({...base,steps:[insert,{...read,tool:'delete'},{tool:'removeUser',args:{key:'U'}}],
    assertions:[{...row,test:'absent'}]});
  assert.equal(deleted.status,'passed');
  assert.deepEqual(deleted.tables?.current.map(t=>t.rows.length),[0,0]);
});

test('relational errors return without committing rows or field mutations',async t=>{
  const runner=setup(t);
  const result=await runner.run({...base,fields:[{name:'count',type:'integer',initial:'0'}],
    mocks:mocks.map(m=>({...m,operations:[{field:'count',operation:'add',source:'literal',value:'1'}]})),
    steps:[read,insert,insert,{...update,args:{...update.args,units:'bad'}},
      {...update,args:{...update.args,user:'other'}},{tool:'removeUser',args:{key:'U'}}],
    assertions:[{...row,value:'3'},{kind:'state',field:'count',test:'equals',value:'1'}]});
  assert.equal(result.status,'passed');
  assert.deepEqual(result.events.filter(e=>e.type==='tool_result').map(e=>(e.data as {error?:string}).error),
    ['row_not_found',undefined,'duplicate_key','invalid_cell','foreign_key_violation','foreign_key_violation']);
});

test('retry check needs a later success with the same arguments',async t=>{
  const runner=setup(t);
  const config={...base,mocks:[{...mocks[0],conditions:[{left:'attempt',operator:'equals',right:{source:'literal',value:'1'},
    outcome:'error',message:'busy'}]}],assertions:[{kind:'failure',tool:'insert',test:'recovered',value:'busy'}]};
  const wrong=await runner.run({...config,steps:[insert,{...insert,args:{...insert.args,key:'B'}}]});
  assert.equal(wrong.status,'failed');
  assert.equal(wrong.checks.at(-1)?.sequence,wrong.events.find(e=>e.type==='tool_result')?.sequence);
  const ok=await runner.run({...config,steps:[insert,insert]});
  assert.equal(ok.status,'passed');
});

test('conditions can return an alternate reply using the linked row, argument or field',async t=>{
  const runner=setup(t);
  for(const [left,value] of [['related.user.active','true'],['row.value.units','3'],['arg.key','A'],['field.mode','hold']]) {
    const result=await runner.run({...base,fields:[{name:'mode',type:'text',initial:'hold'}],steps:[insert,update],
      mocks:[mocks[0],{...mocks[2],conditions:[{left,operator:'equals',right:{source:'literal',value},outcome:'reply',message:'held'}]}],
      assertions:[{...row,value:'3'}]});
    assert.equal(result.status,'passed');
    assert.deepEqual(result.events.filter(e=>e.type==='tool_result').at(-1)?.data,{result:'held'});
  }
});

test('reject broken templates and rules before inference',()=>{
  for(const bad of [
    {tables:[tables[0],tables[0]]},
    {tables:[{...tables[0],rows:[...tables[0].rows,...tables[0].rows]},tables[1]]},
    {tables:[tables[0],{...tables[1],rows:[{id:'X',values:{user:'missing',units:'3'}}]}]},
    {mocks:[{...mocks[0],action:{...mocks[0].action,writes:[]}}]},
    {mocks:[{...mocks[0],conditions:[{left:'arg.unknown',operator:'equals',right:key,outcome:'error',message:'bad'}]}]},
    {assertions:[{...row,column:'missing'}]},
  ]) assert.throws(()=>parseScenario({...base,...bad}));
});
