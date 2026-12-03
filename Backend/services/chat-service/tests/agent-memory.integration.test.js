import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {connectMongo} from '../src/repository.js';
import {ChatService} from '../src/service.js';

test('Mongo agent memory survives service reconstruction and long conversations without crossing sessions',{
  skip:process.env.CHAT_AGENT_MONGO_TEST!=='true',timeout:30000,
},async()=>{
  assert.ok(process.env.CHAT_MONGO_URL);
  const {connection,repo}=await connectMongo(process.env.CHAT_MONGO_URL,365),sessions=[];
  const product={id:randomUUID(),name:'Áo thun kiểm thử',priceMinor:100000,stock:5,inStock:true};
  const ai={eligible:()=>true,createMessage:async request=>{
    const last=request.messages.at(-1);
    if(last.content[0].type==='tool_result')return {stopReason:'end_turn',content:[{type:'text',text:'Mình đã kiểm tra dữ liệu sản phẩm.'}]};
    const question=last.content.at(-1).text;
    const state=JSON.parse(last.content[0].text.split(': ').slice(1).join(': '));
    if(question==='Start A')return {stopReason:'tool_use',content:[{type:'tool_use',id:randomUUID(),name:'search_products',input:{maxPrice:300000}}]};
    if(question==='Recall A'){
      assert.equal(state.filters.maxPrice,300000);assert.deepEqual(state.lastProductIds,[product.id]);
      return {stopReason:'tool_use',content:[{type:'tool_use',id:randomUUID(),name:'check_inventory',input:{productId:state.lastProductIds[0]}}]};
    }
    if(question==='Check B')assert.deepEqual(state.lastProductIds,[]);
    return {stopReason:'end_turn',content:[{type:'text',text:'Bạn muốn mình giúp thêm gì?'}]};
  }};
  const build=()=>{const chat=new ChatService(repo,{ai,aiMode:'all',catalogUrl:'http://fixture.test'});chat.remote=async url=>new URL(url).pathname.endsWith('/categories')?{categories:[]}:
    new URL(url).pathname.includes('/products/')?{product}:{products:[product],total:1};return chat;};
  let chat=build();
  try{
    const a=await chat.botSession(null),b=await chat.botSession(null);sessions.push(a,b);
    const ask=(session,text)=>chat.botMessage(null,session.sessionId,session.sessionToken,{text,clientMessageId:randomUUID()},session.sessionId);
    await ask(a,'Start A');await ask(b,'Check B');
    for(let index=0;index<8;index++)await ask(a,'A general conversation '+index);
    chat=build();const recalled=await ask(a,'Recall A');assert.equal(recalled.products[0].id,product.id);
    await assert.rejects(chat.botHistory(null,a.sessionId,b.sessionToken),{code:'FORBIDDEN'});
    const output=await chat.botHistory(null,a.sessionId,a.sessionToken);
    assert.ok(output.messages.every(row=>row.agentMemory===undefined));
  }finally{
    for(const session of sessions)await chat.deleteBotSession(null,session.sessionId,session.sessionToken);
    await connection.close();
  }
});
