import assert from 'node:assert/strict';
const services=['identity','catalog','order','payment','engagement'];
export function postgresSources(manifest){
  assert.ok([1,2].includes(manifest.version),'Unsupported migration format');
  const sources=manifest.version===1?[{sourceDatabase:manifest.postgresDatabase,archive:'postgres.dump',tables:manifest.postgresTables,services}]:manifest.postgresDatabases;
  assert.ok(Array.isArray(sources)&&sources.length>=1&&sources.length<=5,'Invalid PostgreSQL source list');
  const names=new Set(),files=new Set(),assigned=new Set();
  for(const source of sources){
    assert.match(source.sourceDatabase,/^[a-zA-Z0-9_]+$/);assert.match(source.archive,/^postgres(?:-\d+)?\.dump$/);
    assert.ok(!names.has(source.sourceDatabase)&&!files.has(source.archive),'Duplicate source database/archive');
    names.add(source.sourceDatabase);files.add(source.archive);
    assert.ok(Array.isArray(source.tables)&&Array.isArray(source.services),'Invalid source metadata');
    for(const service of source.services){assert.ok(services.includes(service)&&!assigned.has(service),'Invalid/duplicate service assignment');assigned.add(service);}
    for(const table of source.tables){assert.equal(typeof table.schema,'string');assert.equal(typeof table.table,'string');assert.ok(Number.isSafeInteger(table.count)&&table.count>=0);}
  }
  assert.ok(services.every(service=>assigned.has(service)),'Missing database assignment for a service');
  assert.ok(sources[0].services.includes('identity'),'Primary source must contain Identity');
  return sources;
}
export function postgresPlan(manifest,primary){
  assert.match(primary,/^identity_import_[0-9_]+$/);
  return postgresSources(manifest).map((source,index)=>({...source,targetDatabase:index?`${primary}_${index}`:primary}));
}
