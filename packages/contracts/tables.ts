import { z } from 'zod';

const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine(n=>!['constructor','prototype','id'].includes(n) && !/^(authorization|api_?key|secret|verificationCode|password)$/i.test(n));
const cell = z.string().max(512);
const key = z.string().trim().min(1).max(100);
export const tableSchema = z.strictObject({
  name, columns:z.array(z.strictObject({
    name, type:z.enum(['text','integer','boolean']), references:name.optional(),
  })).min(1).max(12),
  rows:z.array(z.strictObject({id:key, values:z.record(name,cell)})).max(100),
});
export const tablesSchema = z.array(tableSchema).max(8);
const binding = z.strictObject({source:z.enum(['literal','argument']),value:cell});
export const actionSchema = z.strictObject({
  table:name, operation:z.enum(['read','insert','update','delete']), key:binding,
  writes:z.array(binding.extend({column:name})).max(12),
});
export const conditionSchema = z.strictObject({
  left:z.string().min(1).max(160), operator:z.enum(['equals','differs','below','above']),
  right:binding, outcome:z.enum(['error','reply']), message:z.string().trim().min(1).max(512),
});
export const rowRule = z.strictObject({kind:z.literal('row'),table:name,id:key,
  test:z.enum(['equals','exists','absent','untouched']),column:z.string().max(64),value:cell});
export type Table = z.infer<typeof tableSchema>;
export type Row = Table['rows'][number];
export type Action = z.infer<typeof actionSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type RowEvent = { table:string; id:string; tool:string; operation:Action['operation']; before:Row|null; after:Row|null };

export function sources(parameters:string[], fields:{name:string}[], tables:Table[], action?:Action) {
  const options=['attempt',...parameters.map(p=>'arg.'+p),...fields.map(f=>'field.'+f.name)];
  const table=tables.find(t=>t.name===action?.table);
  if(table) {
    options.push('row.exists');
    for(const col of table.columns) {
      options.push('row.value.'+col.name);
      const parent=tables.find(t=>t.name===col.references);
      for(const p of parent?.columns??[]) options.push('related.'+col.name+'.'+p.name);
    }
  }
  return options;
}

export function checkTables(tables:Table[], accepts:(type:'text'|'integer'|'boolean',value:string)=>boolean) {
  if(new Set(tables.map(t=>t.name)).size!==tables.length) return 'duplicate_table';
  for(const table of tables) {
    if(new Set(table.columns.map(c=>c.name)).size!==table.columns.length) return 'duplicate_column';
    if(new Set(table.rows.map(r=>r.id)).size!==table.rows.length) return 'duplicate_key';
    for(const col of table.columns) {
      const target=tables.find(t=>t.name===col.references);
      if(col.references && (!target || col.type!=='text')) return 'invalid_reference';
      for(const row of table.rows) {
        if(Object.keys(row.values).length!==table.columns.length || !Object.hasOwn(row.values,col.name)) return 'invalid_columns';
        const value=row.values[col.name];
        if(!accepts(col.type,value)) return 'invalid_cell';
        if(target && !target.rows.some(r=>r.id===value)) return 'foreign_key_violation';
      }
    }
  }
}
