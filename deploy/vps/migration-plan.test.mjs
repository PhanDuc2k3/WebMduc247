import test from 'node:test';
import assert from 'node:assert/strict';
import {postgresPlan,postgresSources} from './migration-plan.mjs';
const tables=[{schema:'public',table:'users',count:3}];
const manifest={version:2,postgresDatabases:[
  {sourceDatabase:'identity',archive:'postgres.dump',services:['identity','catalog','engagement'],tables},
  {sourceDatabase:'buyer_wallet_vnpay_demo',archive:'postgres-1.dump',services:['order','payment'],tables:[]},
]};
test('split local databases retain their service assignments in distinct fresh target databases',()=>{
  const plan=postgresPlan(manifest,'identity_import_20261117_120000_123');
  assert.equal(plan.length,2);assert.equal(plan[0].targetDatabase,'identity_import_20261117_120000_123');
  assert.equal(plan[1].targetDatabase,'identity_import_20261117_120000_123_1');
  assert.deepEqual(plan[1].services,['order','payment']);assert.equal(plan[1].archive,'postgres-1.dump');
});
test('single database migration format remains supported',()=>{
  const plan=postgresPlan({version:1,postgresDatabase:'identity',postgresTables:tables},'identity_import_1');
  assert.equal(plan.length,1);assert.equal(plan[0].services.length,5);
});
test('invalid, overlapping or missing service assignments and unsafe archive names are refused',()=>{
  for(const change of [m=>m.postgresDatabases[1].services.push('catalog'),m=>m.postgresDatabases[1].services=[],
    m=>m.postgresDatabases[1].archive='../keys.dump',m=>m.postgresDatabases[1].sourceDatabase='bad; DROP DATABASE x',
    m=>m.postgresDatabases[1].sourceDatabase='identity',m=>m.postgresDatabases[0].tables[0].count=-1]){
    const copy=structuredClone(manifest);change(copy);assert.throws(()=>postgresSources(copy));
  }
  assert.throws(()=>postgresPlan(manifest,'identity'));
});
