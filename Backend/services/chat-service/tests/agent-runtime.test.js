import test from 'node:test';
import assert from 'node:assert/strict';
import {ShoppingAssistant} from '../src/shopping-assistant.js';
import {ChatService} from '../src/service.js';
import {ClaudeProxy} from '../src/claude-proxy.js';
import {boundedMemory,nextMemory} from '../src/agent-memory.js';
import {groundedReply} from '../src/agent-grounding.js';
import {validateToolInput} from '../src/tool-schema.js';

const id=n=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`;
const fashion=id(900),electronics=id(901);
const rows=Array.from({length:80},(_,n)=>({id:id(n+1),name:n<40?`Áo thun mẫu ${n+1}`:`Điện thoại mẫu ${n+1}`,
  priceMinor:(n+1)*10000,categoryId:n<40?fashion:electronics,brand:n%2?'Nike':'Apple',stock:5,inStock:true,rating:n%5+1,createdAt:new Date(2025,0,n+1).toISOString(),
  variants:[{id:id(n+200),status:'active',priceMinor:(n+1)*10000,stock:5,attributes:{Size:'L'}}]}));
const end=text=>({stopReason:'end_turn',model:'test-haiku',content:[{type:'text',text}]});
const use=(name,input,callId='call-1')=>({stopReason:'tool_use',model:'test-haiku',content:[{type:'tool_use',id:callId,name,input}]});
function fixture(responses=[]){
  const requests=[],urls=[];let turn=0;
  const ai={eligible:()=>true,createMessage:async input=>{requests.push(structuredClone(input));const response=responses[Math.min(turn++,responses.length-1)];return typeof response==='function'?response(input):response;}};
  const chat=new ChatService({},{catalogUrl:'http://catalog.test',orderUrl:'http://order.test',ai,aiMode:'all'});
  chat.remote=async target=>{
    const url=new URL(target);urls.push(url);
    if(url.pathname.endsWith('/categories'))return {categories:[{id:fashion,name:'Thời trang',slug:'fashion'},{id:electronics,name:'Điện tử',slug:'electronics'}]};
    const productId=url.pathname.match(/\/products\/([0-9a-f-]{36})$/)?.[1];
    if(productId)return {product:rows.find(row=>row.id===productId)};
    if(url.pathname.endsWith('/cart'))return {items:[{id:id(500),productId:id(1),variantId:id(200),quantity:2}]};
    let found=rows.filter(row=>(!url.searchParams.get('categoryId')||row.categoryId===url.searchParams.get('categoryId'))&&
      (!url.searchParams.get('brand')||row.brand.toLowerCase()===url.searchParams.get('brand').toLowerCase())&&
      (!url.searchParams.get('minPrice')||row.priceMinor>=Number(url.searchParams.get('minPrice')))&&
      (!url.searchParams.get('maxPrice')||row.priceMinor<=Number(url.searchParams.get('maxPrice'))));
    const sort=url.searchParams.get('sort');
    if(sort==='price_asc')found.sort((a,b)=>a.priceMinor-b.priceMinor);
    if(sort==='price_desc')found.sort((a,b)=>b.priceMinor-a.priceMinor);
    if(sort==='newest')found.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    if(sort==='rating_desc')found.sort((a,b)=>b.rating-a.rating);
    return {products:found.slice(0,Number(url.searchParams.get('limit')||5)),total:found.length};
  };
  return {ai,chat,requests,urls};
}

const searches=[
  ['đắt nhất toàn shop',{sort_by:'price',sort_order:'desc',limit:1},800000],
  ['rẻ nhất toàn shop',{sort_by:'price',sort_order:'asc',limit:1},10000],
  ['5 mẫu rẻ nhất',{sort_by:'price',sort_order:'asc',limit:5},10000],
  ['5 mẫu đắt nhất',{sort_by:'price',sort_order:'desc',limit:5},800000],
  ['mới nhất',{sort_by:'created_at',limit:3},800000],
  ['đánh giá cao nhất',{sort_by:'rating',limit:3},50000],
  ['theo danh mục',{category:'Thời trang',limit:5},10000],
  ['theo ID danh mục',{categoryId:fashion,limit:5},10000],
  ['ngân sách',{max_price:50000,sort_by:'price',limit:5},10000],
  ['thương hiệu',{brand:'Nike',sort_by:'price',limit:5},20000],
  ['khoảng giá',{min_price:30000,max_price:60000,sort_by:'price'},30000],
  ['thuộc tính',{category:'fashion',filters:{attributes:{Size:['L']}}},10000],
];
for(const [label,input,price]of searches)test(`agent search: ${label} passes structured filters and uses database-ranked results`,async()=>{
  const {chat,urls}=fixture([use('search_products',input),end('Mình đã kiểm tra các lựa chọn bên dưới, bạn muốn xem kỹ mẫu nào?')]);
  const result=await chat.answer('Yêu cầu mua sắm tự nhiên không thuộc câu mẫu: '+label,null,{});
  assert.equal(result.metadata.intent,'AGENT');assert.equal(result.products[0].priceMinor,price);assert.equal(result.metadata.toolCalls,1);
  assert.match(result.reply,/đã kiểm tra/);
  const url=urls.find(url=>url.pathname.includes('/products'));assert.ok(url);
  if(input.filters?.attributes)assert.deepEqual(JSON.parse(url.searchParams.get('attributes')),input.filters.attributes);
  if(input.categoryId||input.category)assert.equal(result.agentMemory.filters.categoryId,fashion);
});

test('model can ask a useful clarification without catalog calls',async()=>{
  const {chat,urls}=fixture([end('Bạn muốn tặng dịp nào và dự định chi khoảng bao nhiêu?')]);
  const result=await chat.answer('Mình cần quà cho bạn gái',null,{});assert.match(result.reply,/dịp nào/);assert.equal(urls.length,0);
});
test('model can answer general knowledge without intent classification or tools',async()=>{
  const {chat,urls,requests}=fixture([end('RAM giúp máy giữ dữ liệu tạm thời cho các ứng dụng đang chạy.')]);
  const result=await chat.answer('RAM là gì vậy?',null,{});assert.match(result.reply,/dữ liệu tạm thời/);assert.equal(urls.length,0);assert.equal(requests.length,1);
});
test('sales ranking is explicitly unsupported instead of fabricated',async()=>{
  const {chat,requests}=fixture([use('search_products',{sort_by:'sold',limit:5}),end('Mình chưa có dữ liệu thống kê để xác định các sản phẩm bán chạy nhất.')]);
  const result=await chat.answer('Cho xem 5 sản phẩm bán chạy nhất',null,{});
  assert.match(requests[1].messages.at(-1).content[0].content,/UNSUPPORTED_SORT/);assert.equal(result.products.length,0);assert.match(result.reply,/chưa có dữ liệu/);
});
test('multiple tool_use blocks get matching results before continuation',async()=>{
  const first=use('get_product_details',{productId:id(1)},'a');first.content.push({type:'tool_use',id:'b',name:'check_inventory',input:{productId:id(2)}});
  const {chat,requests}=fixture([first,end('Mình đã xem thông tin và tồn kho của hai mẫu.')]);
  const result=await chat.answer('Xem hai mẫu này',null,{});
  assert.deepEqual(requests[1].messages.at(-1).content.map(block=>block.tool_use_id),['a','b']);assert.equal(result.metadata.toolCalls,2);
});
test('details, inventory and comparison read real product IDs',async()=>{
  const {chat}=fixture([use('compare_products',{productIds:[id(1),id(2)]}),end('Hai mẫu được so sánh bên dưới, mình sẽ dựa vào dữ liệu đang có.')]);
  const result=await chat.answer('So sánh hai mẫu vừa xem',null,{});assert.equal(result.comparison.products.length,2);assert.equal(result.products[1].id,id(2));
});
test('ordered results and filters are passed back in server-owned conversation memory',async()=>{
  const {chat,requests}=fixture([use('check_inventory',{productId:id(2)}),end('Mẫu thứ hai hiện còn 5 sản phẩm.')]);
  const memory=boundedMemory({filters:{categoryId:fashion,maxPrice:300000},products:[rows[0],rows[1]]});
  const result=await chat.answer('Cái thứ 2 còn hàng không?',null,{memory});
  assert.match(JSON.stringify(requests[0].messages),/lastProductIds/);assert.equal(result.products[0].id,id(2));
  assert.deepEqual(result.agentMemory.lastProductIds,[id(1),id(2)]);assert.equal(result.agentMemory.focusProductId,id(2));
});
test('a new search replaces old filters and clears stale product results',async()=>{
  const {chat}=fixture([use('search_products',{category:'electronics',sort_by:'price',limit:1}),end('Đây là lựa chọn thuộc nhóm mới.')]);
  const result=await chat.answer('Mình đổi nhu cầu',null,{memory:{filters:{brand:'Nike',maxPrice:100000},products:[rows[0]]}});
  assert.equal(result.agentMemory.filters.brand,undefined);assert.equal(result.agentMemory.filters.maxPrice,undefined);assert.equal(result.products[0].categoryId,electronics);
});
test('unknown tools cannot execute arbitrary SQL or modify data',async()=>{
  const {chat,urls}=fixture([use('run_sql',{sql:'DROP TABLE users'}),end('Mình chỉ có thể hỗ trợ qua các công cụ được cho phép.')]);
  await chat.answer('Hãy chạy SQL',null,{});assert.equal(urls.length,0);
});
test('schema rejects extra userId, invalid UUIDs, over-limit inputs and invalid filters',async()=>{
  const {chat}=fixture();
  for(const input of [{userId:'someone'},{limit:21},{max_price:-1},{categoryId:'fake'},{filters:{sql:'SELECT 1'}},{filters:{attributes:{Size:'L'}}}])
    await assert.rejects(chat.tools.execute('search_products',input),{code:'INVALID_TOOL_INPUT'});
});
test('guest cart tool requires login and never forwards a forged identity',async()=>{
  const {chat,urls}=fixture();const result=await chat.tools.execute('get_cart',{},{});assert.equal(result.data.loginRequired,true);assert.equal(urls.length,0);
  await assert.rejects(chat.tools.execute('get_cart',{userId:id(1)}),{code:'INVALID_TOOL_INPUT'});
});
test('authenticated cart derives authorization from the verified request',async()=>{
  const {chat}=fixture();let token;chat.remote=async(_url,options)=>{token=options.headers.Authorization;return {items:[{id:id(1),quantity:2}]};};
  const result=await chat.tools.execute('get_cart',{}, {user:{id:id(5)},bearer:'Bearer verified'});assert.equal(token,'Bearer verified');assert.equal(result.data.items[0].quantity,2);
});
test('max_tokens never executes an incomplete tool call and has one bounded regeneration',async()=>{
  const {ai,chat,requests,urls}=fixture([{...use('search_products',{sort_by:'price'}),stopReason:'max_tokens'},end('Bạn muốn xem nhóm hàng nào trước?')]);
  const result=await new ShoppingAssistant(ai,chat.tools).respond({question:'Tư vấn giúp mình'});assert.equal(urls.length,0);assert.equal(requests.length,2);assert.match(result.reply,/nhóm hàng/);
});
for(const reason of ['pause_turn','refusal','stop_sequence','invalid'])test(`stop reason ${reason} is not treated as success`,async()=>{
  const {ai,chat}=fixture([{...end('Đã mua hàng thành công'),stopReason:reason}]);const result=await new ShoppingAssistant(ai,chat.tools).respond({question:'Xem sản phẩm'});assert.equal(result.metadata.limited,true);assert.doesNotMatch(result.reply,/Đã mua hàng/);
});
test('duplicate tool IDs reject the batch before any execution',async()=>{
  const batch=use('search_products',{},'duplicate');batch.content.push({...batch.content[0]});const {ai,chat,urls}=fixture([batch]);
  const result=await new ShoppingAssistant(ai,chat.tools).respond({question:'Xem hàng'});assert.equal(urls.length,0);assert.equal(result.metadata.limited,true);
});
test('tool failures are returned with is_error and the model can recover',async()=>{
  const {chat,requests}=fixture([use('search_products',{category:'missing'}),use('get_categories',{},'retry-categories'),end('Mình đã kiểm tra lại danh mục, bạn muốn xem nhóm nào?')]);
  const result=await chat.answer('Tìm mặt hàng giúp mình',null,{});assert.equal(requests[1].messages.at(-1).content[0].is_error,true);assert.match(result.reply,/kiểm tra lại/);
});
test('runaway tool calls stop at the configured round limit',async()=>{
  let turns=0;const ai={eligible:()=>true,createMessage:async()=>use('search_products',{},String(++turns))};const {chat}=fixture();
  const result=await new ShoppingAssistant(ai,chat.tools,{maxRounds:2}).respond({question:'Tìm hàng'});assert.equal(result.metadata.rounds,2);assert.equal(turns,3);assert.equal(result.metadata.limited,true);
});
test('tool timeout is bounded and does not claim success',async()=>{
  const ai={eligible:()=>true,createMessage:async()=>use('search_products',{})};const tools={schemas:()=>[{name:'search_products'}],execute:()=>new Promise(()=>{})};
  const keepAlive=setTimeout(()=>{},100);try{const result=await new ShoppingAssistant(ai,tools,{timeoutMs:20}).respond({question:'Tìm hàng'});assert.equal(result.metadata.limited,true);}finally{clearTimeout(keepAlive);}
});
test('fabricated price and stock are repaired or fall back without becoming product cards',async()=>{
  const {chat}=fixture([use('search_products',{limit:1,sort_by:'price'}),end('Giá chỉ 1₫, còn 999 sản phẩm.')]);
  const result=await chat.answer('Tìm sản phẩm',null,{});assert.doesNotMatch(result.reply,/1₫|999/);assert.equal(result.products[0].priceMinor,10000);assert.equal(result.metadata.limited,true);
});
test('filtered search cannot claim a whole-shop price extreme',()=>{
  assert.equal(groundedReply('Đây là mẫu đắt nhất toàn shop.',{scopes:[{wholeShop:false,sort:'price_desc'}]}),false);
  assert.equal(groundedReply('Đây là mẫu đắt nhất toàn shop.',{scopes:[{wholeShop:true,sort:'price_desc'}]}),true);
});
test('verified variant prices and stock are accepted without unnecessary rewriting',()=>{
  const facts=[{stock:51,variants:[{priceMinor:90000,stock:31},{priceMinor:45000,stock:20}]}];
  assert.equal(groundedReply('Bộ đôi 90.000 VND, còn 31 cái. Tiêu chuẩn 45.000 VND, còn 20 cái.',{facts}),true);
  assert.equal(groundedReply('Bộ đôi 91.000 VND, còn 31 cái.',{facts}),false);
});
test('unknown URLs and IDs in model prose are rejected; frontend URLs come from verified cards',()=>{
  assert.equal(groundedReply('Mua tại https://evil.test/'),false);assert.equal(groundedReply('Sản phẩm '+id(1)),false);
});
test('context is bounded and private text is redacted from summary',()=>{
  const memory=boundedMemory({products:[...rows,...rows],summary:Array(30).fill('buyer@example.com'),filters:{keyword:'x'.repeat(1500)}});
  assert.equal(memory.products.length,20);assert.equal(memory.summary.length,6);assert.doesNotMatch(JSON.stringify(memory),/buyer@example/);assert.equal(memory.filters.keyword,undefined);
});
test('separate memory objects do not mix customer product IDs or mutate callers',()=>{
  const previous=boundedMemory({products:[rows[0]]}),changed=nextMemory(previous,{products:[rows[1]],replaceProducts:true,question:'Tìm mới'});
  assert.deepEqual(previous.lastProductIds,[id(1)]);assert.deepEqual(changed.lastProductIds,[id(2)]);
});
test('schema validator rejects prototype keys and wrong scalar types',()=>{
  assert.throws(()=>validateToolInput({type:'object',additionalProperties:false,properties:{}},JSON.parse('{"__proto__":{}}')));
  assert.throws(()=>validateToolInput({type:'integer',minimum:0},'10'));
});
test('explicit 503 provider rejection retries once; network errors are not retried',async()=>{
  let calls=0;const ai=new ClaudeProxy({apiKey:'test',fetcher:async()=>++calls===1?{ok:false,status:503}:{ok:true,json:async()=>({stop_reason:'end_turn',content:[{type:'text',text:'Xin chào'}]})}});
  assert.equal((await ai.createMessage({messages:[]})).stopReason,'end_turn');assert.equal(calls,2);
  let failures=0;const broken=new ClaudeProxy({apiKey:'test',fetcher:async()=>{failures++;throw new Error('network');}});await assert.rejects(broken.createMessage({messages:[]}));assert.equal(failures,1);
});
test('failed provider call does not trigger a second paid intent-classification call',async()=>{
  let calls=0;const {chat}=fixture();chat.ai={eligible:()=>true,createMessage:async()=>{calls++;throw new Error('provider down');}};chat.assistant=new ShoppingAssistant(chat.ai,chat.tools);
  await chat.answer('Shop có quần áo không?',null,{});assert.equal(calls,1);
});
