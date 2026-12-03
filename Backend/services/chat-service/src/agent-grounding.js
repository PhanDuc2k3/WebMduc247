// This validates factual claims, not customer intents. Claude still chooses tools and wording.
export function groundedReply(reply,{products=[],facts=[],scopes=[]}={}){
  if(/https?:\/\/|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/i.test(reply))return false;
  if(/(?:^|[.!?]\s*)(?:(?:mình|tôi|hệ thống)\s+)?đã\s+(?:thêm.{0,40}giỏ|đặt.{0,30}đơn|thanh toán|hủy đơn|hoàn tiền)/i.test(reply))return false;
  const prices=new Set(products.map(item=>item.priceMinor));
  const variants=facts.flatMap(fact=>Array.isArray(fact.variants)?fact.variants:[]);
  for(const variant of variants)if(Number.isSafeInteger(variant.priceMinor))prices.add(variant.priceMinor);
  for(const scope of scopes)for(const key of ['minPrice','maxPrice'])if(Number.isSafeInteger(scope[key]))prices.add(scope[key]);
  for(const fact of facts)if(Number.isSafeInteger(fact.amountMinor))prices.add(fact.amountMinor);
  for(const match of reply.matchAll(/(\d+(?:[.,]\d+)*)\s*(₫|đồng|vnd|triệu|trieu|nghìn|ngàn|nghin|ngan|k\b|đ\b)/gi)){
    const unit=match[2].toLowerCase(),raw=match[1];
    const number=/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)?Number(raw.replace(/[.,]/g,'')):Number(raw.replace(',','.'));
    const value=Math.round(number*(/^(triệu|trieu)$/.test(unit)?1e6:/^(nghìn|ngàn|nghin|ngan|k)$/.test(unit)?1000:1));
    if(!prices.has(value))return false;
  }
  const stocks=new Set([...products.map(item=>item.stock),...facts.filter(item=>Number.isSafeInteger(item.stock)).map(item=>item.stock),...variants.map(item=>item.stock)]);
  for(const match of reply.matchAll(/(?:còn|tồn kho|có sẵn)\s*(\d+)\s*(?:sản phẩm|chiếc|cái|món)/gi))if(!stocks.has(Number(match[1])))return false;
  if(/(?:rẻ nhất|đắt nhất|cao nhất|thấp nhất).{0,35}(?:toàn shop|toàn cửa hàng|toàn bộ|cả shop)/i.test(reply)&&
    !scopes.some(scope=>scope.wholeShop&&['price_asc','price_desc'].includes(scope.sort)))return false;
  if(/bán chạy nhất|ban chay nhat/i.test(reply)&&!/(chưa|không|chẳng).{0,100}(dữ liệu|thống kê|xác định|xếp hạng)|chưa thể|không thể/i.test(reply))return false;
  return true;
}
