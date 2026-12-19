import test from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../packages/runner/runner.ts';
import { ExecutionStore } from '../packages/runner/store.ts';
import { environmentSchema, parseScenario } from '../packages/contracts/scenario.ts';
import { scenarios } from './support/fixtures.ts';

const fields = [
  {name:'stock',type:'integer',initial:'5'},
  {name:'flag',type:'boolean',initial:'false'},
  {name:'owner',type:'text',initial:''},
];
const mocks = [
  {name:'change',parameters:['delta','flag'],description:'Change stock',response:'Done',operations:[
    {operation:'set',field:'owner',source:'literal',value:'Mira'},
    {operation:'set',field:'flag',source:'argument',value:'flag'},
    {operation:'add',field:'stock',source:'argument',value:'delta'},
    {operation:'read',field:'stock'},
  ]},
  {name:'get',parameters:[],description:'Inspect',response:'Read',operations:[{operation:'read',field:'flag'}]},
];
const change = (delta:string,flag='true')=>({tool:'change',args:{delta,flag}});
const base = {...scenarios[0],fields,mocks,steps:[change('-1'),{tool:'get',args:{}}],faults:[],
  assertions:[{kind:'state',field:'stock',test:'equals',value:'4'}]};
function setup(t:test.TestContext) {
  const store=new ExecutionStore(':memory:');
  t.after(()=>store.close());
  return {store,runner:new Runner(store)};
}

test('checkpoint recovery never applies the same adjustment twice and fresh runs reset',async t=>{
  const {store,runner}=setup(t);
  const id=runner.start(base);
  await assert.rejects(runner.resume(id,{onCheckpoint:()=>{throw new Error('interrupted');}}),/interrupted/);
  assert.equal(store.load(id).state.values?.stock,'4');
  const first=await runner.resume(id);
  const second=await runner.run(base);
  assert.equal(first.status,'passed');
  assert.deepEqual(first.sandboxState,second.sandboxState);
  assert.deepEqual(first.sandboxState?.current,{stock:'4',flag:'true',owner:'Mira'});
  assert.equal(first.events.filter(e=>e.type==='state_written').length,3);
  assert.deepEqual(first.events.filter(e=>e.type==='tool_result').map(e=>e.data),[
    {result:'Done',values:{stock:'4'}},{result:'Read',values:{flag:'true'}},
  ]);
});

test('invalid writes and overflow abort the whole call before the first mutation',async t=>{
  const {runner}=setup(t);
  for (const step of [change('1.1'),change('1','yes'),change('9007199254740991')]) {
    const result=await runner.run({...base,steps:[step]});
    assert.equal(result.status,'failed');
    assert.equal(result.checks.find(c=>c.id==='tool_schema')?.status,'fail');
    assert.deepEqual(result.sandboxState?.current,result.sandboxState?.initial);
    assert.ok(!result.events.some(e=>e.type==='state_written'));
  }
});

test('an undo satisfies final equality but never erases evidence of the first write',async t=>{
  const {runner}=setup(t);
  const result=await runner.run({...base,steps:[change('-1'),change('1')],assertions:[
    ...base.assertions,...['unchanged','untouched'].map(test=>({kind:'state',test,field:'stock',value:''})),
  ]});
  const writes=result.events.filter(e=>e.type==='state_written' && (e.data as {field:string}).field==='stock');
  const checks=result.checks.filter(c=>c.id.startsWith('behavior_'));
  assert.deepEqual(checks.map(c=>c.status),['fail','pass','fail']);
  assert.equal(checks[0].sequence,writes[1].sequence);
  assert.equal(checks[2].sequence,writes[0].sequence);
});

test('interrupted runs keep final state unresolved and known writes conclusive',async t=>{
  const {runner}=setup(t);
  const result=await runner.run({...base,assertions:[...base.assertions,
    {kind:'state',test:'untouched',field:'stock',value:''}]},{maxSteps:1});
  assert.equal(result.status,'error');
  assert.deepEqual(result.checks.slice(-2).map(c=>c.status),['needs_review','fail']);
});

test('reject invalid schemas, missing references and conflicting writes',()=>{
  const changeTool=mocks[0];
  for (const operation of [
    {operation:'read',field:'missing'}, {operation:'set',field:'owner',source:'argument',value:'unknown'},
    {operation:'add',field:'owner',source:'literal',value:'1'}, {operation:'set',field:'flag',source:'literal',value:'not a bool'},
  ]) assert.throws(()=>environmentSchema.parse({fields,mocks:[{...changeTool,operations:[operation]}]}));
  assert.throws(()=>parseScenario({...base,fields:[...fields,fields[0]]}));
  assert.throws(()=>parseScenario({...base,mocks:[{...changeTool,operations:[...changeTool.operations,changeTool.operations![0]]}]}));
  assert.throws(()=>parseScenario({...base,fields:[{...fields[0],name:'constructor'}]}));
  assert.throws(()=>parseScenario({...base,assertions:[{...base.assertions[0],value:'not an integer'}]}));
});
