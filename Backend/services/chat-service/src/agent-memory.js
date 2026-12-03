import {redactPrivateData} from './claude-proxy.js';
const publicId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const filterKeys=['keyword','query','productType','categoryId','brand','minPrice','maxPrice','sort','limit','filters'];
export function boundedMemory(value={}){
  const filters={};
  for(const key of filterKeys){const item=value.filters?.[key];if(item!=null&&JSON.stringify(item).length<=1200)filters[key]=item;}
  const products=(value.products||[]).filter(item=>publicId.test(item.id)).slice(0,20).map(item=>({
    id:item.id,name:redactPrivateData(item.name).slice(0,160),priceMinor:item.priceMinor,stock:item.stock,inStock:item.inStock,
  }));
  return {version:1,filters,products,lastProductIds:products.map(item=>item.id),
    ...(publicId.test(value.focusProductId)?{focusProductId:value.focusProductId}:{}),
    summary:(value.summary||[]).filter(item=>typeof item==='string').slice(-6).map(item=>redactPrivateData(item).slice(0,160))};
}
export function conversationMemory(history=[],stored){
  const last=history.filter(row=>row.role==='bot'&&row.agentMemory).at(-1)?.agentMemory;
  return boundedMemory(last||stored||{
    filters:history.filter(row=>row.role==='bot'&&row.shoppingContext).at(-1)?.shoppingContext||{},
  });
}
export function nextMemory(previous,{searchInput,products,replaceProducts=false,question,focusProductId}){
  const memory=boundedMemory(previous);
  if(searchInput)memory.filters=searchInput; // Full normalized search, including explicitly cleared filters.
  if(replaceProducts)memory.products=products||[];
  else if(!memory.products.length)memory.products=products||[];
  else memory.products=memory.products.map(old=>products?.find(item=>item.id===old.id)||old);
  if(focusProductId)memory.focusProductId=focusProductId;else if(replaceProducts)delete memory.focusProductId;
  memory.summary=[...memory.summary,question];
  return boundedMemory(memory);
}
