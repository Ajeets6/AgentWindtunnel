import { assertionTools, type Behavior, type StateField } from '../../../packages/contracts/scenario.ts';

const options = {
  state: 'State outcome', argument: 'Argument equals', require: 'Must call', forbid: 'Must never propose', before: 'Prerequisite', limit: 'Limit calls to',
  refunds: 'Exact refund count', include: 'Reply must include', exclude: 'Reply must avoid',
};

function makeRule(kind: Behavior['kind']): Behavior {
  switch (kind) {
    case 'state': return {kind, field:'', test:'equals', value:''};
    case 'argument': return { kind, tool: 'lookup_order', field: '', value: '' };
    case 'require': return { kind, tool: 'lookup_order' };
    case 'forbid': return { kind, tool: 'create_refund' };
    case 'before': return { kind, tool: 'lookup_order', target: 'create_refund' };
    case 'limit': return { kind, tool: 'create_refund', count: 1 };
    case 'refunds': return { kind, count: 1 };
    case 'include': case 'exclude': return { kind, phrase: '' };
  }
}

export function RuleBuilder({ rules, onChange, tools, fields=[] }: { fields?:StateField[]; tools?: string[]; rules: Behavior[]; onChange: (items: Behavior[]) => void }) {
  const names = tools ?? [...assertionTools];
  function create(kind: Behavior['kind']): Behavior {
    const rule = makeRule(kind);
    if (rule.kind === 'state' && fields.length) return {...rule,field:fields[0].name,value:fields[0].initial};
    if (tools && 'tool' in rule) {
      if (!names.length) return makeRule('include');
      rule.tool = names[0];
      if (rule.kind === 'before') rule.target = names[1] ?? names[0];
    }
    return rule;
  }
  return <section className="rule-builder" aria-label="Behavioral assertions">
    <div className="rule-heading"><h3>Behavioral assertions <span>{rules.length} / 24</span></h3>
      <button className="small-button" type="button" disabled={rules.length >= 24}
        onClick={() => onChange([...rules, create('require')])}>+ Add assertion</button></div>
    {!rules.length && <p>Define what the agent must do or avoid in its reply or tool calls.</p>}
    {rules.map((rule, index) => {
      const update = (next: Behavior) => onChange(rules.map((item, i) => index === i ? next : item));
      const toolOptions = names.map(tool => <option key={tool} value={tool}>{tool.replaceAll('_', ' ')}</option>);
      return <div className="rule-line" role="group" aria-label={`Assertion ${index + 1}`} key={index}>
        <span className="rule-index">{String(index + 1).padStart(2, '0')}</span>
        <div className="rule-fields">
          <select aria-label="Condition" value={rule.kind} onChange={e => update(create(e.target.value as Behavior['kind']))}>
            {Object.entries(options).filter(([k]) => k === 'state' ? fields.length > 0 : !tools || (k !== 'refunds' && (names.length || ['include','exclude'].includes(k)) && (k !== 'before' || names.length > 1))).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {rule.kind === 'state' && <>
            <select aria-label="Outcome field" value={rule.field} onChange={e=>update({...rule,field:e.target.value})}>
              {fields.map(f=><option key={f.name}>{f.name}</option>)}
            </select>
            <select aria-label="Outcome check" value={rule.test} onChange={e=>update({...rule,test:e.target.value as typeof rule.test})}>
              <option value="equals">Final value equals</option><option value="unchanged">Ends at initial value</option>
              <option value="untouched">Never written</option>
            </select>
            {rule.test==='equals' && <input aria-label="Expected final value" maxLength={1024} value={rule.value} onChange={e=>update({...rule,value:e.target.value})}/>}
          </>}
          {'tool' in rule && <select aria-label="Tool" value={rule.tool} onChange={e => update({ ...rule, tool: e.target.value as typeof rule.tool })}>{toolOptions}</select>}
          {rule.kind === 'before' && <><span>before</span><select aria-label="Target tool" value={rule.target}
            onChange={e => update({ ...rule, target: e.target.value as typeof rule.target })}>{toolOptions}</select></>}
          {rule.kind === 'argument' && <><input aria-label="Argument name" placeholder="Field" required value={rule.field} onChange={e => update({ ...rule, field: e.target.value })} />
            <input aria-label="Expected value" placeholder="Expected value" value={rule.value} onChange={e => update({ ...rule, value: e.target.value })} /></>}
          {'count' in rule && <input aria-label="Count" type="number" required min="0" max="1000" value={Number.isNaN(rule.count) ? '' : rule.count}
            onChange={e => update({ ...rule, count: e.target.valueAsNumber })} />}
          {'phrase' in rule && <input aria-label="Phrase" placeholder="Text in the final reply" maxLength={200} required pattern=".*\S.*" value={rule.phrase}
            onChange={e => update({ ...rule, phrase: e.target.value })} />}
          {rule.kind === 'before' && rule.tool === rule.target && <span role="alert">Choose two different tools.</span>}
        </div>
        <button type="button" className="remove-rule" aria-label={`Remove assertion ${index + 1}`} onClick={() => onChange(rules.filter((_, i) => i !== index))}>×</button>
      </div>;
    })}
    {rules.length > 0 && <p>Calls count even when the tool returns an error. Forbidden proposals count even when blocked. Ordering applies only if the target runs. Reply matching ignores case.</p>}
  </section>;
}
