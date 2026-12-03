import { normalize, productType, categoryType, sameProductType, flattenCategories, matchingCategory, searchAliases } from './product-relevance.js';
import { redactPrivateData } from './claude-proxy.js';
import {validateToolInput} from './tool-schema.js';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codePattern = /^[A-Z0-9_-]{4,32}$/;
const fail = (code, message) => Object.assign(new Error(message), { status: 400, code });
const object = (value, keys) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).some(key => !keys.includes(key))) throw fail('INVALID_TOOL_INPUT', 'Tham số công cụ không hợp lệ.');
  return value;
};
const string = (value, min, max) => {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw fail('INVALID_TOOL_INPUT', 'Tham số văn bản không hợp lệ.');
  return value.trim();
};
const id = value => { if (!uuid.test(String(value))) throw fail('INVALID_TOOL_INPUT', 'ID không hợp lệ.'); return value; };
const money = (value, fallback = null) => {
  if (value == null) return fallback;
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000)
    throw fail('INVALID_TOOL_INPUT', 'Khoảng giá không hợp lệ.');
  return value;
};
const amount = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const vnd = value => `${amount(value).toLocaleString('vi-VN')}₫`;
const invalidResult = () => Object.assign(new Error('Dữ liệu sản phẩm tạm thời chưa hợp lệ.'), { status: 503, code: 'INVALID_TOOL_RESPONSE' });
const compact = item => {
  if (!item || !uuid.test(item.id) || typeof (item.name || item.title) !== 'string' || !(item.name || item.title).trim() ||
    !Number.isSafeInteger(item.priceMinor) || item.priceMinor < 0 ||
    !Number.isSafeInteger(item.stock) || item.stock < 0 || typeof item.inStock !== 'boolean' || item.inStock !== (item.stock > 0) ||
    item.rating != null && (!Number.isFinite(item.rating) || item.rating < 0 || item.rating > 5) ||
    item.reviewCount != null && (!Number.isSafeInteger(item.reviewCount) || item.reviewCount < 0)) throw invalidResult();
  return { id: item.id, name: (item.name || item.title).slice(0, 300), brand: item.brand || null, categoryId: item.categoryId || null,
  priceMinor: item.priceMinor, storeName: item.store?.name || '',
  imageUrl: item.imageUrl || null, rating: item.rating ?? null,
  reviewCount: item.reviewCount ?? null, inStock: item.inStock, stock: item.stock };
};
const modelProduct = item => ({ id: item.id, name: redactPrivateData(item.name), brand: item.brand ? redactPrivateData(item.brand) : null,
  priceMinor: item.priceMinor, storeName: redactPrivateData(item.storeName), rating: item.rating,
  inStock: item.inStock, stock: item.stock });
const attributes = (value, singleValues = false) => {
  if (value == null) return {};
  if (singleValues && typeof value === 'object' && !Array.isArray(value))
    value = Object.fromEntries(Object.entries(value).map(([key, options])=>[key,typeof options==='string'?[options]:options]));
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 100 ||
    Object.values(value).some(options => !Array.isArray(options) || options.some(option => typeof option !== 'string'))) throw invalidResult();
  return Object.fromEntries(Object.entries(value).slice(0, 20).map(([key, options]) =>
    [redactPrivateData(key).slice(0, 80), options.slice(0, 12).map(option => redactPrivateData(option).slice(0, 200))]));
};

const searchSchema={type:'object',additionalProperties:false,properties:{
  query:{type:'string',maxLength:100},keyword:{type:'string',maxLength:100,description:'Short search terms; omit to browse/rank all public products.'},
  productType:{type:'string',maxLength:80},category:{type:'string',maxLength:80,description:'A real category name, slug or UUID; get_categories lists them.'},
  categoryId:{type:'string',format:'uuid'},shopId:{type:'string',format:'uuid'},brand:{type:'string',maxLength:80},
  minPrice:{type:'integer',minimum:0,maximum:1e12},maxPrice:{type:'integer',minimum:0,maximum:1e12},
  min_price:{type:'integer',minimum:0,maximum:1e12},max_price:{type:'integer',minimum:0,maximum:1e12},
  limit:{type:'integer',minimum:1,maximum:20},sort:{type:'string',enum:['relevance','price_asc','price_desc','newest','rating_desc']},
  sort_by:{type:'string',enum:['relevance','price','created_at','rating','sold']},sort_order:{type:'string',enum:['asc','desc']},
  filters:{type:'object',additionalProperties:false,properties:{inStock:{type:'boolean'},minRating:{type:'number',minimum:0,maximum:5},
    attributes:{type:'object',maxProperties:6,additionalProperties:{type:'array',minItems:1,maxItems:6,items:{type:'string',minLength:1,maxLength:80}}}}},
}};
const definitions = [
  {name:'get_categories',description:'Read the live category tree, including real IDs, names and parent categories. Use this to discover what the shop sells or resolve broad needs to a category. Names and slugs come from Catalog; do not invent IDs.',input_schema:{type:'object',additionalProperties:false,properties:{}}},
  { name: 'get_product_categories', description: 'Read the current active public category tree. Use real category IDs only.',
    input_schema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'get_applicable_vouchers', description: 'Read public voucher conditions, or validate a supplied code against the authenticated customer cart. A public listing does not establish eligibility.',
    input_schema: { type: 'object', additionalProperties: false, properties: { code: { type: 'string', minLength: 4, maxLength: 32 }, storeId: { type: 'string', format: 'uuid' } } } },
  { name: 'search_products', description: 'Search or browse real public products. Omit keyword/category for whole-shop ranking; price asc/desc and newest/rating are sorted in the database BEFORE limit. Use category and filters for broad needs, short keywords for specific products, and actual attribute keys/values from product details. Results include scope, total and ordered product IDs; a filtered result is not a whole-shop ranking. Sales statistics are unavailable: sort_by sold returns UNSUPPORTED_SORT; never substitute another ranking without explaining. All prices are integer VND. Return cards from tool output, never fabricate items.',input_schema:searchSchema},
  {name:'check_inventory',description:'Check current public stock for a real product and optionally one variant. Resolve productId from a previous search or conversation memory. This does not reserve stock or buy anything.',input_schema:{type:'object',additionalProperties:false,properties:{productId:{type:'string',format:'uuid'},variantId:{type:'string',format:'uuid'}},required:['productId']}},
  {name:'get_cart',description:'Read the authenticated customer cart using their verified session. Guests must sign in. This tool does not change the cart or place an order.',input_schema:{type:'object',additionalProperties:false,properties:{}}},
  { name: 'get_product_details', description: 'Get the current public details of one product by UUID. Use this before stating specs, variants or stock.',
    input_schema: { type: 'object', additionalProperties: false, properties: { productId: { type: 'string' } }, required: ['productId'] } },
  { name: 'compare_products', description: 'Compare 2 to 4 real public product UUIDs using verified details. Missing specs remain unknown.',
    input_schema: { type: 'object', additionalProperties: false, properties: { productIds: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 } }, required: ['productIds'] } },
  { name: 'get_order_status', description: 'Read an order status owned by the authenticated customer. Never accept userId as an argument.',
    input_schema: { type: 'object', additionalProperties: false, properties: { orderGroupId: { type: 'string' } }, required: ['orderGroupId'] } },
  { name: 'get_voucher_information', description: 'Read active platform/shop voucher conditions or validate a code against the authenticated customer cart. Never calculate final checkout totals.',
    input_schema: { type: 'object', additionalProperties: false, properties: { code: { type: 'string' }, storeId: { type: 'string' } } } },
  { name: 'get_platform_policy', description: 'Find the published policy page for shipping, payment, returns, warranty or privacy. If no verified policy content exists, say so.',
    input_schema: { type: 'object', additionalProperties: false, properties: { topic: { type: 'string', enum: ['shipping','payment','returns','warranty','privacy','terms'] } }, required: ['topic'] } },
];

export class ShoppingTools {
  constructor(chat) { this.chat = chat; }
  schemas() { return definitions; }
  async execute(name, input, context = {}) {
    const definition=definitions.find(tool=>tool.name===name);
    if (!definition) throw fail('UNKNOWN_TOOL', 'Công cụ không được phép.');
    validateToolInput(definition.input_schema,input);
    if (name === 'get_product_categories'||name==='get_categories') {
      object(input, []);
      const response = await this.chat.remote(new URL('/api/v2/categories', this.chat.config.catalogUrl));
      let categories;
      try { categories = flattenCategories(response.categories); } catch { throw invalidResult(); }
      if (categories.some(category => !uuid.test(category.id))) throw invalidResult();
      return { data: { categories }, sourceRefs: ['catalog:categories'] };
    }
    if (name === 'search_products') {
      // Server-owned conversation filters cannot be removed or widened by model tool arguments.
      const args = { ...input };
      args.query=input.keyword??input.query??'';
      args.minPrice=input.min_price??input.minPrice;args.maxPrice=input.max_price??input.maxPrice;
      if(input.sort_by==='sold')throw fail('UNSUPPORTED_SORT','Catalog chưa có thống kê số lượng bán thực tế; chưa thể xác định sản phẩm bán chạy nhất. Có thể tìm theo giá, mới nhất hoặc đánh giá.');
      if(input.sort_by){args.sort=input.sort_by==='price'?`price_${input.sort_order||'asc'}`:input.sort_by==='created_at'?'newest':input.sort_by==='rating'?'rating_desc':'relevance';
        if(input.sort_order==='asc'&&['created_at','rating'].includes(input.sort_by))throw fail('UNSUPPORTED_SORT','Hiện chỉ hỗ trợ mới nhất hoặc đánh giá cao nhất.');}
      for (const key of ['query','productType','brand','minPrice','maxPrice','categoryId','shopId'])
        if (context.search?.[key] != null && context.search[key] !== '') args[key] = context.search[key];
      const query = string(args.query, 0, 100), brand = args.brand == null ? '' : string(args.brand, 1, 80);
      if(query&&query.length<2)throw fail('INVALID_TOOL_INPUT','Từ khóa tìm kiếm cần ít nhất 2 ký tự.');
      const type = args.productType == null ? productType(query) || categoryType(query) || normalize(query) :
        productType(string(args.productType, 1, 80)) || categoryType(args.productType) || normalize(args.productType);
      if (args.categoryId != null) id(args.categoryId);
      if (args.shopId != null) id(args.shopId);
      const minPrice = money(args.minPrice), maxPrice = money(args.maxPrice);
      if (minPrice != null && maxPrice != null && minPrice > maxPrice) throw fail('INVALID_TOOL_INPUT','Khoảng giá không hợp lệ.');
      const limit = args.limit == null ? 5 : args.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw fail('INVALID_TOOL_INPUT','Giới hạn kết quả không hợp lệ.');
      if (args.sort != null && !['relevance','price_asc','price_desc','newest','rating_desc'].includes(args.sort))
        throw fail('INVALID_TOOL_INPUT','Sắp xếp không hợp lệ.');
      const categories = type||args.category ? (await this.execute('get_product_categories', {})).data.categories : [];
      const category = args.category?categories.find(item=>[item.id,normalize(item.name),normalize(item.slug)].includes(normalize(args.category))||item.id===args.category):matchingCategory(categories, type);
      if(args.category&&!category)throw fail('UNKNOWN_CATEGORY','Chưa xác định được danh mục này. Hãy dùng get_categories để lấy danh mục thực tế.');
      const scoped = args.categoryId || category?.id;
      const categoryIds = new Set(categories.filter(item => item.id === scoped || item.ancestors.includes(scoped)).map(item => item.id));
      if (scoped) categoryIds.add(scoped);
      // Browse the category when the query is only the product type: models named Galaxy/A-series
      // still qualify without requiring the literal words "điện thoại" in their title.
      const exactCategory = categories.find(item => item.id === scoped);
      const categoryMatchesType = exactCategory && (productType(exactCategory.name) === type || normalize(exactCategory.name) === type || categoryType(exactCategory.name) === type || categoryType(exactCategory.slug) === type);
      const categoryBrowse = !query || scoped && categoryMatchesType && normalize(query) === type;
      const url = new URL(categoryBrowse ? '/api/v2/products' : '/api/v2/products/search', this.chat.config.catalogUrl);
      if (!categoryBrowse) url.searchParams.set('q', query);
      url.searchParams.set('limit', String(limit));
      url.searchParams.set('inStock', String(args.filters?.inStock??true));
      if(args.filters?.minRating!=null)url.searchParams.set('minRating',String(args.filters.minRating));
      if(args.filters?.attributes)url.searchParams.set('attributes',JSON.stringify(args.filters.attributes));
      if (scoped) url.searchParams.set('categoryId', scoped);
      if (args.shopId) url.searchParams.set('shopId', args.shopId);
      if (minPrice != null) url.searchParams.set('minPrice', String(minPrice));
      if (maxPrice != null) url.searchParams.set('maxPrice', String(maxPrice));
      if (brand) url.searchParams.set('brand', brand);
      if (args.sort) url.searchParams.set('sort', args.sort);
      const filterProducts = found => {
        if (!Array.isArray(found.products)) throw invalidResult();
        return found.products.slice(0, 50).map(item => ({ card: compact(item), raw: item }))
        .filter(({ card, raw }) => sameProductType(card, type, categoryMatchesType && categoryIds.has(raw.categoryId)) && (!scoped || categoryIds.has(raw.categoryId)) &&
          (minPrice == null || card.priceMinor >= minPrice) && (maxPrice == null || card.priceMinor <= maxPrice) &&
          (!brand || normalize(card.brand) === normalize(brand)) && (args.filters?.inStock===false||card.inStock))
          .map(({ card }) => card);
      };
      let found=await this.chat.remote(url),products = filterProducts(found);
      let broadened = false;
      // Retry equivalent wording and the verified category, preserving all customer filters.
      // A failed keyword match is not evidence that the shop has no stock.
      if (!products.length && !categoryBrowse) {
        const alias = searchAliases(type).find(value => value !== query && normalize(value) === type) ||
          searchAliases(type).find(value => value !== query);
        const alternatives = [];
        if (alias) {const synonym = new URL(url);synonym.searchParams.set('q',alias);alternatives.push(synonym);}
        if (scoped) {const browse = new URL(url);browse.pathname='/api/v2/products';browse.searchParams.delete('q');browse.searchParams.set('limit','50');alternatives.push(browse);}
        for (const alternative of alternatives.slice(0,2)) {
          found=await this.chat.remote(alternative);products = filterProducts(found);
          if (products.length) {broadened=true;break;}
        }
      }
      if (args.sort === 'price_asc') products.sort((a, b) => a.priceMinor - b.priceMinor);
      products = products.slice(0, limit);
      const searchInput={keyword:query,...(scoped?{categoryId:scoped}:{}),...(brand?{brand}:{}),...(minPrice!=null?{minPrice}:{}),...(maxPrice!=null?{maxPrice}:{}),sort:args.sort||(query?'relevance':'newest'),limit,...(args.filters?{filters:args.filters}:{})};
      return { data: { query, matchedCount: products.length,total:Number.isSafeInteger(found.total)?found.total:products.length, broadened,
          ...(products.length?{}:{availability:'unverified',message:'Không có kết quả khớp truy vấn hiện tại; không đủ căn cứ kết luận shop không bán hoặc hết hàng. Có thể đổi cách tìm/danh mục và kiểm tra tiếp.'}),
          scope:{wholeShop:!query&&!type&&!scoped&&!brand&&minPrice==null&&maxPrice==null&&!args.filters,availableOnly:args.filters?.inStock!==false,...searchInput},products:products.map(modelProduct) },
        searchInput,products, sourceRefs: products.map(item => `product:${item.id}`) };
    }
    if(name==='check_inventory'){
      const result=await this.execute('get_product_details',{productId:input.productId},context);
      const variants=result.data.variants;
      const variant=input.variantId?variants.find(item=>item.id===input.variantId):null;
      if(input.variantId&&!variant)throw fail('VARIANT_NOT_FOUND','Không tìm thấy biến thể đang bán của sản phẩm này.');
      return {...result,data:{productId:input.productId,name:result.data.name,stock:variant?variant.stock:result.data.stock,inStock:variant?variant.stock>0:result.data.inStock,variants}};
    }
    if(name==='get_cart'){
      if(!context.user||!context.bearer)return {data:{loginRequired:true,message:'Vui lòng đăng nhập để xem giỏ hàng.'},sourceRefs:[]};
      const cart=await this.chat.remote(new URL('/api/v2/cart',this.chat.config.orderUrl),{headers:{Authorization:context.bearer}});
      return {data:{items:(cart.items||[]).slice(0,20).map(item=>({id:item.id,productId:item.productId,variantId:item.variantId,quantity:item.quantity})),message:'Giỏ hàng hiện tại; tổng tiền chính thức được tính tại checkout.'},sourceRefs:['cart:current']};
    }
    if (name === 'get_product_details') {
      const args = object(input, ['productId']); id(args.productId);
      const { product } = await this.chat.remote(new URL(`/api/v2/products/${args.productId}`, this.chat.config.catalogUrl));
      const card = compact(product);
      if (card.id !== args.productId) throw invalidResult();
      if (product.variants != null && !Array.isArray(product.variants)) throw invalidResult();
      const variants = (product.variants || []).filter(variant => variant?.status === 'active').slice(0, 8).map(variant => {
        if (!Number.isSafeInteger(variant.priceMinor) || variant.priceMinor < 0 || !Number.isSafeInteger(variant.stock) || variant.stock < 0) throw invalidResult();
        return { ...(variant.id?{id:variant.id}:{}),attributes: attributes(variant.attributes, true), priceMinor: variant.priceMinor, stock: variant.stock };
      });
      const details = { ...modelProduct(card), description: redactPrivateData(String(product.description || '')).slice(0, 400),
        attributes: attributes(product.attributes), variants };
      return { data: details, products: [card], sourceRefs: [`product:${card.id}`] };
    }
    if (name === 'compare_products') {
      const args = object(input, ['productIds']);
      if (!Array.isArray(args.productIds) || args.productIds.length < 2 || args.productIds.length > 4 ||
        new Set(args.productIds).size !== args.productIds.length) throw fail('INVALID_TOOL_INPUT','Cần 2–4 sản phẩm khác nhau.');
      args.productIds.forEach(id);
      const details = await Promise.all(args.productIds.map(productId => this.chat.remote(
        new URL(`/api/v2/products/${productId}`, this.chat.config.catalogUrl))));
      const products = details.map((result, index) => {
        const card = compact(result.product);
        if (card.id !== args.productIds[index]) throw invalidResult();
        return card;
      });
      const values = details.map(result => ({ ...result.product, attributes: attributes(result.product.attributes) }));
      const rating = item => item.rating == null ? 'Chưa có dữ liệu' : `${item.rating}/5 (${item.reviewCount || 0})`;
      const rows = [
        { label: 'Giá hiện tại', values: values.map(item => vnd(item.priceMinor)) },
        { label: 'Thương hiệu', values: values.map(item => item.brand || 'Chưa có dữ liệu') },
        { label: 'Cửa hàng', values: values.map(item => item.store?.name || 'Chưa có dữ liệu') },
        { label: 'Tồn kho', values: values.map(item => item.inStock ? `${item.stock} sản phẩm` : 'Hết hàng') },
        { label: 'Đánh giá', values: values.map(rating) },
        { label: 'Mô tả', values: values.map(item => String(item.description || 'Chưa có dữ liệu').slice(0, 150)) },
      ];
      const attributeKeys = [...new Set(values.flatMap(item => Object.keys(item.attributes || {})))].slice(0, 5);
      for (const key of attributeKeys) rows.push({ label: key, values: values.map(item =>
        Array.isArray(item.attributes?.[key]) ? item.attributes[key].join(', ') : 'Chưa có dữ liệu') });
      return { data: { products: products.map(modelProduct), rows },
        comparison: { products, rows }, products, sourceRefs: products.map(item => `product:${item.id}`) };
    }
    if (name === 'get_order_status') {
      const args = object(input, ['orderGroupId']); id(args.orderGroupId);
      if (!context.user) return { data: { loginRequired: true, message: 'Vui lòng đăng nhập để tra cứu đơn.' }, sourceRefs: [] };
      const url = new URL(`/api/v2/internal/chat/orders/${args.orderGroupId}`, this.chat.config.orderUrl);
      url.searchParams.set('buyerId', context.user.id);
      const result = await this.chat.remote(url, { headers: { 'X-Chat-Order-Token': this.chat.config.orderToken } });
      if (result.id !== args.orderGroupId || typeof result.status !== 'string') throw invalidResult();
      return { data: { id: result.id, status: result.status }, sourceRefs: [`order:${result.id}`] };
    }
    if (name === 'get_voucher_information' || name === 'get_applicable_vouchers') {
      const args = object(input, ['code','storeId']);
      const code = args.code == null ? '' : string(args.code, 4, 32).toUpperCase();
      if (code && !codePattern.test(code)) throw fail('INVALID_TOOL_INPUT','Mã voucher không hợp lệ.');
      if (args.storeId != null) id(args.storeId);
      if (code && context.user && context.bearer) {
        try {
          const verified = await this.chat.remote(new URL('/api/v2/promotions/vouchers/validate',this.chat.config.engagementUrl),
            { method:'POST',headers:{Authorization:context.bearer,'Content-Type':'application/json'},body:JSON.stringify({code}) });
          if (!verified.voucher || !Number.isSafeInteger(verified.voucher.discountMinor) || verified.voucher.discountMinor < 0) throw invalidResult();
          return { data: { code, valid: true, discountMinor: verified.voucher.discountMinor,
            message: 'Số tiền cuối cùng được kiểm tra lại tại checkout.' }, sourceRefs: [`voucher:${code}`] };
        } catch(error) {
          if(error.status < 500)return { data: { code, valid: false, reason: error.message }, sourceRefs: [] };
          throw error;
        }
      }
      const listing = await this.chat.remote(new URL('/api/v2/promotions/active',this.chat.config.engagementUrl));
      if (!Array.isArray(listing.promotions) || listing.promotions.some(entry => !entry?.campaign || !entry.voucher)) throw invalidResult();
      const vouchers = (listing.promotions || []).filter(entry => !args.storeId || entry.campaign.storeId === args.storeId)
        .filter(entry => !code || entry.voucher.code === code).slice(0, 5).map(entry => ({
          code: entry.voucher.code, kind: entry.campaign.storeId ? 'shop' : 'platform',
          storeId: entry.campaign.storeId || null, discountType: entry.voucher.discountType,
          discountValue: entry.voucher.discountValue, maxDiscountMinor: entry.voucher.maxDiscountMinor,
          minSpendMinor: entry.voucher.minSpendMinor, endsAt: entry.campaign.endsAt,
        }));
      return { data: { vouchers, eligibilityVerified: false, message: code && !vouchers.length ?
        'Mã không nằm trong danh sách đang hoạt động; checkout sẽ kiểm tra điều kiện chính xác.' :
        'Điều kiện và giá cuối cùng được xác nhận tại checkout.' },
      sourceRefs: vouchers.map(item => `voucher:${item.code}`) };
    }
    const args = object(input, ['topic']);
    if (!['shipping','payment','returns','warranty','privacy','terms'].includes(args.topic))
      throw fail('INVALID_TOOL_INPUT','Chủ đề chính sách không hợp lệ.');
    const routes = { shipping:'/terms', payment:'/terms', returns:'/terms', warranty:'/support',
      privacy:'/privacy', terms:'/terms' };
    return { data: { available: false, message: 'Chưa có bản tóm tắt chính sách được phê duyệt cho chatbot. Xem trang chính sách chính thức.',
      url: routes[args.topic] }, sourceRefs: [`policy:${args.topic}`] };
  }
}
