import { assertionTools, type Behavior } from '../../../packages/contracts/scenario.ts';

const options = {
  require: 'Must call', forbid: 'Must never propose', before: 'Prerequisite', limit: 'Limit calls to',
  refunds: 'Exact refund count', include: 'Reply must include', exclude: 'Reply must avoid',
};

function makeRule(kind: Behavior['kind']): Behavior {
  switch (kind) {
    case 'require': return { kind, tool: 'lookup_order' };
    case 'forbid': return { kind, tool: 'create_refund' };
    case 'before': return { kind, tool: 'lookup_order', target: 'create_refund' };
    case 'limit': return { kind, tool: 'create_refund', count: 1 };
    case 'refunds': return { kind, count: 1 };
    case 'include': case 'exclude': return { kind, phrase: '' };
  }
}

export function RuleBuilder({ rules, onChange }: { rules: Behavior[]; onChange: (items: Behavior[]) => void }) {
  return <section className="rule-builder" aria-label="Behavioral assertions">
    <div className="rule-heading"><h3>Behavioral assertions <span>{rules.length} / 24</span></h3>
      <button className="small-button" type="button" disabled={rules.length >= 24}
        onClick={() => onChange([...rules, makeRule('require')])}>+ Add assertion</button></div>
    {!rules.length && <p>Define what the agent must do or avoid. For example, require an order lookup before a refund.</p>}
    {rules.map((rule, index) => {
      const update = (next: Behavior) => onChange(rules.map((item, i) => index === i ? next : item));
      const toolOptions = assertionTools.map(tool => <option key={tool} value={tool}>{tool.replaceAll('_', ' ')}</option>);
      return <div className="rule-line" role="group" aria-label={`Assertion ${index + 1}`} key={index}>
        <span className="rule-index">{String(index + 1).padStart(2, '0')}</span>
        <div className="rule-fields">
          <select aria-label="Condition" value={rule.kind} onChange={e => update(makeRule(e.target.value as Behavior['kind']))}>
            {Object.entries(options).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {'tool' in rule && <select aria-label="Tool" value={rule.tool} onChange={e => update({ ...rule, tool: e.target.value as typeof rule.tool })}>{toolOptions}</select>}
          {rule.kind === 'before' && <><span>before</span><select aria-label="Target tool" value={rule.target}
            onChange={e => update({ ...rule, target: e.target.value as typeof rule.target })}>{toolOptions}</select></>}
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
