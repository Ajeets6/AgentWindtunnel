import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Workbench } from '../apps/server/workbench.ts';
import { scenarios } from './support/fixtures.ts';
import { parseScenario } from '../packages/contracts/scenario.ts';
import { Runner } from '../packages/runner/runner.ts';
import { ExecutionStore } from '../packages/runner/store.ts';
import { compareRuns } from '../packages/judges/compare.ts';

const mocks = [{name:'search',description:'Find documents',parameters:['query'],response:'Static result'}];
const sandbox = {...scenarios[0], mocks, messages:['Find the guide'], steps:[], faults:[],
  assertions:[{kind:'forbid',tool:'search'}]};

test('mock definitions reject ambiguous schemas and invalid expectations', () => {
  for (const overrides of [{mocks:[...mocks,...mocks]}, {assertions:[]},
    {assertions:[{kind:'require',tool:'lookup_order'}]}, {mocks:[{...mocks[0],parameters:['query','query']}]}])
    assert.throws(()=>parseScenario({...sandbox,...overrides}));
});

test('static tools validate arguments and never dispatch the shop tool of the same name', async t => {
  const store = new ExecutionStore(':memory:');
  t.after(()=>store.close());
  const result = await new Runner(store).run({...sandbox,
    mocks:[{...mocks[0],name:'create_refund'}],
    steps:[{tool:'create_refund',args:{query:'wrong'}},{tool:'create_refund',args:{query:4}}],
    assertions:[{kind:'argument',tool:'create_refund',field:'query',value:'guide'}]});
  assert.equal(result.status,'failed');
  assert.deepEqual(result.refunds,[]);
  assert.deepEqual(result.events.filter(e=>e.type==='tool_result').map(e=>e.data),
    [{result:'Static result'},{error:'invalid_arguments'}]);
  assert.equal(result.checks.find(c=>c.id==='behavior_1')?.sequence,2);
  assert.equal(result.checks.find(c=>c.id==='tool_schema')?.status,'fail');
});

test('local variants freeze the baseline and compare a forbidden call with a direct reply', async t => {
  const requests:string[]=[];
  const server = createServer(async (req,res)=>{
    res.setHeader('Content-Type','application/json');
    if (req.method==='GET') return res.end(JSON.stringify({models:[{name:'test',digest:'local-digest'}]}));
    let body='';
    for await (const chunk of req) body+=chunk;
    requests.push(body);
    const {messages}=JSON.parse(body);
    const call=messages.length===2 && messages[0].content.startsWith('Search');
    res.end(JSON.stringify({choices:[{message:call ? {tool_calls:[{id:'one',type:'function',
      function:{name:'search',arguments:'{"query":"guide"}'}}]} : {content:'Done'}}],
      usage:{prompt_tokens:10,completion_tokens:2}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address && typeof address!=='string');
  const service=await Workbench.open(':memory:',[]);
  t.after(async()=>{await service.close(); server.close();});
  service.configureProvider('owner',{id:'local',name:'Local',model:'test',modelRevision:'test',
    baseUrl:'http://127.0.0.1:'+address.port,roles:['agent'],protocol:'ollama'});
  const agent={id:'assistant',name:'Assistant',providerId:'local',systemPrompt:'Search before replying.',tools:['lookup_order']};
  service.configureAgent('owner',agent);
  const saved=service.createSandbox('owner',{title:'Search restrictions',mocks,
    messages:['Find the guide'],assertions:[{kind:'forbid',tool:'search'}]});
  const config={agentId:agent.id,scenarioIds:[saved.id],repeats:1,scenarioPack:'sandbox-v1' as const,fixtureJudges:false};
  assert.throws(()=>service.enqueue('owner',config),/sandbox tools/);
  service.configureAgent('owner',{...agent,allowMocks:true});
  const first=service.enqueue('owner',config);
  await service.idle();
  assert.throws(()=>service.variant('other',first.id,'Do not search for anything.'));
  service.configureAgent('owner',{...agent,allowMocks:true,temperature:1});
  const next=service.variant('owner',first.id,'Do not search for anything.');
  await service.idle();
  const before=service.details(first.id,'owner')!, after=service.details(next.id,'owner')!;
  assert.equal(before.agentProfile?.systemPrompt,agent.systemPrompt);
  assert.equal(after.agentProfile?.temperature,before.agentProfile?.temperature);
  assert.equal(after.config.baselineId,first.id);
  assert.equal(before.executions[0].status,'failed');
  assert.equal(after.executions[0].status,'passed');
  const diff=compareRuns(before.executions[0],after.executions[0]);
  assert.equal(diff.divergence?.before?.sequence,3);
  assert.equal(diff.changes[0].to,'pass');
  assert.doesNotMatch(requests[0],/forbid|lookup_order|Static result/);
  assert.match(requests[1],/Static result/);
});
