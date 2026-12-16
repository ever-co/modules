// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const orm = require('typeorm');
const { planList } = require('../dist/index.cjs');
const { CursorCodec, DynamicQueryFields, toApiQuery } = require('@ever-co/query');
const { rows, cases } = require('../../../spec/query/vectors/scalar.json');
const context = (tenantId, organizationId) => ({
  tenantId, organizationId, actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: tenantId + organizationId,
});
const a = context('a', 'east');
const scopes = [a, context('b','east'), context('a','west')];
const columns = ['id','qty','score','label'];
const schema = {
  resource: 'stock', filterable: columns, sortable: columns, selectable: columns,
  defaultSort: ['id'], kinds: { id:'ID', qty:'NUMBER', score:'NUMBER', label:'STRING' },
};
const resource = { level:'organization', schema, columns, cursorColumns:['score'] };
const table = 'CREATE TABLE stock (tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, ' +
  'id TEXT NOT NULL, qty INTEGER, score INTEGER NOT NULL, label TEXT, PRIMARY KEY (tenant_id, org_id, id))';
const pk = { type: String, primary: true };
const entity = new orm.EntitySchema({
  name:'Stock', tableName:'stock',
  columns: { tenantId:{...pk,name:'tenant_id'}, organizationId:{...pk,name:'org_id'},
    id:pk, qty:{type:Number,nullable:true}, score:{type:Number}, label:{type:String,nullable:true} },
});
let data, db, mikro;

beforeAll(async () => {
  const { EntitySchema, MikroORM } = await import('@mikro-orm/core');
  const { SqliteDriver } = await import('@mikro-orm/sqlite');
  const key = { type:'string', primary:true };
  mikro = new EntitySchema({
    name:'Stock', tableName:'stock',
    properties: { tenantId:{...key,fieldName:'tenant_id'}, organizationId:{...key,fieldName:'org_id'},
      id:key, qty:{type:'integer',nullable:true}, score:{type:'integer'}, label:{type:'string',nullable:true} },
  });
  db = await MikroORM.init({driver: SqliteDriver, entities:[mikro], dbName:':memory:'});
  data = await new orm.DataSource({type:'sqljs', entities:[entity], synchronize:false}).initialize();
  const connection = db.em.getConnection();
  await data.query(table);
  await connection.execute(table);
  for (const {tenantId, organizationId} of scopes) {
    for (const {id,qty,score,label} of rows) {
      const insert = 'INSERT INTO stock VALUES (?, ?, ?, ?, ?, ?)';
      const params = [tenantId,organizationId,id,qty,score,label];
      await data.query(insert,params);
      await connection.execute(insert,params);
    }
  }
}, 30000);

afterAll(async () => {
  if (data?.isInitialized) await data.destroy();
  await db?.close(true);
});

test.each(cases)('$name on both engines', async ({ params, cursor, ids }) => {
  if (cursor) {
    const { sort } = toApiQuery(params,schema);
    const token = CursorCodec.encode(cursor.value, cursor.id, sort);
    const direction = cursor.before ? 'before' : 'after';
    params = { ...params, page:{ ...params.page, [direction]:token } };
  }
  for (const ctx of scopes) {
    const plan = planList(ctx,resource,params);
    const options = plan.typeOrm(orm);
    for (const branch of options.where) {
      expect(branch).toMatchObject({tenantId:ctx.tenantId, organizationId:ctx.organizationId});
    }
    const first = await data.getRepository(entity).find(options);
    const second = plan.mikroOrm();
    const other = await db.em.fork().find(mikro,second.where,second.options);
    const expected = ids.map(id => params.fields ? {id} : rows.find(r => r.id===id));
    expect(plan.finish(first)).toEqual(expected);
    expect(plan.finish(other)).toEqual(expected);
  }
});

test('rejects missing scope, mismatched data and unexpected rows', () => {
  expect(() => planList({...a,organizationId:undefined},resource,{})).toThrow();
  expect(() => planList({...a,tenantId:''},resource,{})).toThrow();
  expect(() => planList(a,{...resource,level:'company'},{})).toThrow();
  const plan = planList(a,resource,{page:{limit:1}});
  expect(() => plan.finish([{...a,tenantId:'other'}])).toThrow();
  expect(() => plan.finish([{...a,organizationId:'other'}])).toThrow();
  expect(() => plan.finish([a,a])).toThrow();
  const opt = planList(a,{...resource,level:'tenant'},{}).typeOrm(orm);
  expect(opt.where).toEqual([{tenantId:'a'}]);
});

test.each(['tenantId','tenant_id','organizationId','organization_id','__proto__','constructor','prototype','x.y'])(
  'refuses a reserved or composite mapping %s', field => {
    expect(() => planList(a,{...resource,columns:[...columns,field]},{})).toThrow();
  }
);

test.each([
  {filter:{tenantId:'b'}}, {filter:{organizationId:'west'}}, {sort:'organizationId'}, {fields:'tenantId'},
  {withDeleted:true}, {q:'find'}, {filter:{label:{ilike:'a%'}}}, {filter:{qty:{in:[]}}},
  {filter:{$or:[]}}, {filter:{$or:[{qty:10},{}]}}, {filter:{label:{contains:'alpha'}}},
])('rejects unsupported request %#', params => {
  expect(() => planList(a,resource,params)).toThrow();
});

test('bounds expansion before the database sees any work', () => {
  const group = { $or:Array.from({length:17},(_,score)=>({score})) };
  expect(() => planList(a,resource,{filter:{$and:[group,group]}})).toThrow();
  const list = Array.from({length:200},(_,i)=>i);
  const values = Array.from({length:5},()=>({score:{in:list}}));
  expect(() => planList(a,resource,{filter:{$and:values}})).toThrow();
});

test('a cursor cannot omit a compound key or resume a nullable property', () => {
  for (const sort of ['score,label,id','qty,id','id,score']) {
    const token = CursorCodec.encode('10','1',toApiQuery({sort},schema).sort);
    expect(() => planList(a,resource,{sort,page:{after:token}})).toThrow();
  }
});

test('a resolver belongs to the calling scope and cannot write scope columns', async () => {
  const local = new DynamicQueryFields();
  const other = new DynamicQueryFields();
  const resolver = { resolve:() => ({kind:'NUMBER',filterable:true,sortable:true}) };
  const dispose = local.register('cf',resolver);
  const bind = (dynamicFields,field) => ({...resource,schema:{...schema,dynamicFields},resolveColumn:() => field});
  const read = mapping => planList(a,mapping,{filter:{'cf.count':5},sort:'-cf.count'});
  const operations = await Promise.allSettled([bind(local,'qty'),bind(other,'qty'),bind(local,'tenantId')]
    .map(async mapping => read(mapping).typeOrm(orm)));
  expect(operations.map(r=>r.status)).toEqual(['fulfilled','rejected','rejected']);
  expect(operations[0].value.order).toEqual({qty:'DESC',id:'ASC'});
  dispose();
  expect(() => read(bind(local,'qty'))).toThrow();
});

test('plans keep operator arrays private across independent driver reads', () => {
  const plan = planList(a,resource,{filter:{id:{in:['1','2']}}});
  const first = plan.mikroOrm();
  first.where.$and[1].id.$in.push('3');
  first.where.$and[0].tenantId = 'changed';
  const second = plan.typeOrm(orm);
  expect(second.where[0].tenantId).toBe('a');
  expect(second.where[0].id.value).toEqual(['1','2']);
  second.where[0].id.value.length = 0;
  expect(plan.mikroOrm().where.$and[1].id.$in).toEqual(['1','2']);
});
