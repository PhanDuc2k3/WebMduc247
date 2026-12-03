import test from 'node:test';
import assert from 'node:assert/strict';
import {ChatService} from '../src/service.js';
import {understandRequest} from '../src/intent-understanding.js';
import {sameProductType} from '../src/product-relevance.js';

const fashion='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',electronics='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const products=[
  {id:'11111111-1111-4111-8111-111111111111',name:'Áo thun cotton',priceMinor:200000,brand:'Nike',categoryId:fashion,stock:4,inStock:true},
  {id:'22222222-2222-4222-8222-222222222222',name:'Quần dài linen dáng suông',priceMinor:350000,brand:'Uniqlo',categoryId:fashion,stock:3,inStock:true,
    variants:[{status:'active',attributes:{'Kích cỡ':'L','Màu sắc':'Be'},priceMinor:350000,stock:3}]},
  {id:'33333333-3333-4333-8333-333333333333',name:'Áo thun cơ bản',priceMinor:100000,brand:'Nike',categoryId:fashion,stock:5,inStock:true},
  {id:'44444444-4444-4444-8444-444444444444',name:'Tai nghe Bluetooth',priceMinor:90000,brand:'Sony',categoryId:electronics,stock:2,inStock:true},
];
const categories=[{id:fashion,name:'Thời trang',slug:'fashion'},{id:electronics,name:'Điện tử',slug:'electronics'}];
function fixture(){
  const calls=[],chat=new ChatService({},{catalogUrl:'http://catalog.test',aiMode:'off'});
  chat.remote=async target=>{
    const url=new URL(target);calls.push(url);
    if(url.pathname.endsWith('/categories'))return {categories};
    const id=url.pathname.match(/\/products\/([0-9a-f-]{36})$/)?.[1];
    if(id)return {product:products.find(product=>product.id===id)};
    let rows=products.filter(product=>(!url.searchParams.has('categoryId')||product.categoryId===url.searchParams.get('categoryId'))&&
      (!url.searchParams.has('brand')||product.brand.toLowerCase()===url.searchParams.get('brand').toLowerCase())&&
      (!url.searchParams.has('maxPrice')||product.priceMinor<=Number(url.searchParams.get('maxPrice'))));
    if(url.searchParams.get('q'))rows=[]; // Keyword misses must recover through the actual category.
    if(url.searchParams.get('sort')==='price_asc')rows.sort((a,b)=>a.priceMinor-b.priceMinor);
    return {products:rows,total:rows.length};
  };
  return {chat,calls};
}
const bot=result=>({role:'bot',text:result.reply,sourceRefs:result.sourceRefs,shoppingContext:result.shoppingContext});

test('clothing availability, no accents, abbreviations and common typos browse the real fashion category',async()=>{
  for(const text of ['tôi muốn tìm quần áo, bên bạn có không','quan ao','mk mun tim qa ben ban co ko','co quna ao khong','Tôi muốn mua quần áo']){
    const {chat,calls}=fixture(),result=await chat.answer(text,null,{});
    assert.equal(result.shoppingContext.productType,'thoi trang',text);
    assert.equal(result.products.length,3,text);
    assert.ok(result.products.every(product=>product.categoryId===fashion));
    assert.ok(calls.some(url=>url.pathname==='/api/v2/products'&&url.searchParams.get('categoryId')===fashion&&!url.searchParams.has('q')));
    assert.match(result.reply,/Có nhé/);
  }
});

test('specific trousers stay specific even when category fallback returns shirts and electronics',async()=>{
  const {chat,calls}=fixture(),result=await chat.answer('Tìm quần dài dưới 500k',null,{});
  assert.deepEqual(result.products.map(product=>product.id),[products[1].id]);
  assert.ok(calls.some(url=>url.pathname==='/api/v2/products'));
  assert.ok(calls.filter(url=>url.pathname.includes('/products')).every(url=>url.searchParams.get('maxPrice')==='500000'));
  assert.match(result.reply,/Từ khóa ban đầu chưa khớp/);
});

test('narrowing from fashion to trousers keeps the customer budget and real variant sizes',async()=>{
  const {chat}=fixture();
  const result=await chat.answer('Quần còn hàng không?',null,{history:[{role:'bot',shoppingContext:{productType:'thoi trang',query:'thoi trang',maxPrice:400000}}]});
  assert.equal(result.shoppingContext.maxPrice,400000);
  assert.deepEqual(result.products.map(product=>product.id),[products[1].id]);
  const detail=await chat.tools.execute('get_product_details',{productId:products[1].id});
  assert.deepEqual(detail.data.variants[0].attributes['Kích cỡ'],['L']);
});

test('ordinal and named ordinal follow-ups use the latest real product order',async()=>{
  const {chat}=fixture(),first=await chat.answer('Cho xem quần áo',null,{});
  for(const text of ['cái thứ 2','xem mẫu số hai','chi tiết sản phẩm 2']){
    const result=await chat.answer(text,null,{history:[bot(first)]});
    assert.equal(result.products[0].id,first.products[1].id);
    assert.match(result.reply,/350.000/);
  }
  const missing=await chat.answer('cái thứ 5',null,{history:[bot(first)]});
  assert.match(missing.reply,/3 sản phẩm/);assert.deepEqual(missing.sourceRefs,[]);
});

test('cheaper alternatives use current prices and keep brand and budget filters',async()=>{
  const {chat,calls}=fixture();
  const history=[{role:'bot',text:'Hai mẫu Nike',sourceRefs:[`product:${products[0].id}`],
    shoppingContext:{query:'ao thun',productType:'ao thun',brand:'nike',maxPrice:250000}}];
  const result=await chat.answer('Có cái nào rẻ hơn?',null,{history});
  assert.deepEqual(result.products.map(product=>product.id),[products[2].id]);
  assert.equal(result.shoppingContext.maxPrice,199999);
  assert.equal(result.shoppingContext.brand,'nike');
  assert.ok(calls.filter(url=>url.pathname.endsWith('/products')||url.pathname.endsWith('/search')).every(url=>url.searchParams.get('maxPrice')==='199999'&&url.searchParams.get('brand')==='nike'));
  assert.equal(result.comparison,undefined);
});

test('cheaper follow-up can target the second result rather than an arbitrary prior product',async()=>{
  const {chat}=fixture(),first=await chat.answer('Cho xem quần áo',null,{});
  const result=await chat.answer('Có mẫu nào rẻ hơn cái thứ 2 không?',null,{history:[bot(first)]});
  assert.equal(result.shoppingContext.maxPrice,349999);
  assert.ok(result.products.every(product=>product.priceMinor<products[1].priceMinor));
});

test('an empty latest search must not make an ordinal refer back to an older category',async()=>{
  const {chat}=fixture(),first=await chat.answer('Cho xem quần áo',null,{});
  const result=await chat.answer('cái thứ 2',null,{history:[bot(first),{role:'bot',text:'Chưa tìm thấy',sourceRefs:[],shoppingContext:{productType:'laptop',query:'laptop'}}]});
  assert.deepEqual(result.sourceRefs,[]);assert.match(result.reply,/chưa có danh sách/);
});

test('a changed category, explicit filter removal and changed needs update conversation constraints',async()=>{
  const history=[{role:'bot',shoppingContext:{productType:'dien thoai',query:'dien thoai samsung',brand:'samsung',maxPrice:5000000,features:['pin tốt'],needs:['chơi game']}}];
  const changed=await understandRequest({text:'Đổi sang quần áo dưới 500k',history,enabled:false});
  assert.equal(changed.productType,'thoi trang');assert.equal(changed.brand,undefined);assert.equal(changed.maxPrice,500000);
  assert.deepEqual(changed.features||[],[]);
  const clear=await understandRequest({text:'Bỏ thương hiệu, không giới hạn giá',history,enabled:false});
  assert.equal(clear.brand,undefined);assert.equal(clear.maxPrice,undefined);assert.equal(clear.query,'dien thoai');
  const needs=await understandRequest({text:'Không chơi game, chỉ cần học tập',history,enabled:false});
  assert.deepEqual(needs.needs,['học tập']);assert.equal(needs.maxPrice,5000000);assert.equal(needs.brand,'samsung');
});

test('failed keyword and category searches do not claim the shop is sold out or relax price constraints',async()=>{
  const {chat,calls}=fixture(),result=await chat.answer('Tìm quần dưới 50k',null,{});
  assert.deepEqual(result.products,[]);assert.match(result.reply,/chưa có nghĩa là hết hàng/);
  const searches=calls.filter(url=>url.pathname.includes('/products'));
  assert.ok(searches.length<=3);assert.ok(searches.every(url=>url.searchParams.get('maxPrice')==='50000'));
});

test('descriptive product names can insert words without losing actual Catalog food matches',async()=>{
  const catFood={id:'55555555-5555-4555-8555-555555555555',name:'Thức ăn khô cho mèo túi 1 kg',priceMinor:208000,stock:8,inStock:true};
  for(const keyword of ['thức ăn cho mèo','thuc an cho meo','thức ăn mèo']){
    const {chat}=fixture();chat.remote=async target=>new URL(target).pathname.endsWith('/categories')?{categories:[]}:{products:[catFood],total:1};
    const result=await chat.tools.execute('search_products',{keyword});
    assert.deepEqual(result.products.map(product=>product.id),[catFood.id],keyword);
  }
  assert.equal(sameProductType({name:'Thức ăn khô cho chó túi 1 kg'},'thuc an cho meo'),false);
  assert.equal(sameProductType({name:'Sách công thức bánh mì'},'banh mi'),false);
  assert.equal(sameProductType({name:'Ốp lưng điện thoại'},'dien thoai'),false);
});
