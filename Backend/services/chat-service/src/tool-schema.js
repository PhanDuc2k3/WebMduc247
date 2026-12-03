// Validator for the JSON Schema subset used by our tool definitions; no code generation.
export function validateToolInput(schema,value,path='input',depth=0){
  const fail=()=>{throw Object.assign(new Error(`Tham số công cụ không hợp lệ: ${path}.`),{status:400,code:'INVALID_TOOL_INPUT'});};
  if(depth>10)fail();
  const types=Array.isArray(schema.type)?schema.type:[schema.type];
  const matches=type=>type==='null'?value===null:type==='array'?Array.isArray(value):type==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):
    type==='integer'?Number.isSafeInteger(value):type==='number'?typeof value==='number'&&Number.isFinite(value):typeof value===type;
  if(schema.type&&!types.some(matches))fail();
  if(schema.enum&&!schema.enum.includes(value))fail();
  if(typeof value==='string'){
    if(value.length<(schema.minLength??0)||value.length>(schema.maxLength??2000)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail();
    if(schema.format==='uuid'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))fail();
  }
  if(typeof value==='number'&&(value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity)))fail();
  if(Array.isArray(value)){
    if(value.length<(schema.minItems??0)||value.length>(schema.maxItems??20))fail();
    if(schema.uniqueItems&&new Set(value.map(item=>JSON.stringify(item))).size!==value.length)fail();
    for(const [index,item]of value.entries())if(schema.items)validateToolInput(schema.items,item,`${path}[${index}]`,depth+1);
  }else if(value&&typeof value==='object'){
    if(Object.keys(value).length>(schema.maxProperties??30))fail();
    if((schema.required||[]).some(key=>!Object.hasOwn(value,key)))fail();
    for(const [key,item]of Object.entries(value)){
      if(['__proto__','constructor','prototype'].includes(key))fail();
      const child=schema.properties?.[key];
      if(child)validateToolInput(child,item,`${path}.${key}`,depth+1);
      else if(schema.additionalProperties===false)fail();
      else if(schema.additionalProperties&&typeof schema.additionalProperties==='object')validateToolInput(schema.additionalProperties,item,`${path}.${key}`,depth+1);
    }
  }
  return value;
}
