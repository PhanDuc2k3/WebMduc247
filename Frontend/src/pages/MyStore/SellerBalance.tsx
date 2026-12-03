import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Link,useParams} from 'react-router-dom';
import ContentBreadcrumb from '../../components/ui/ContentBreadcrumb';
import {sellerBalanceApi,type SellerBalance as Balance,type SellerPayout,type SellerJournal,type PayoutInput} from '../../api/sellerBalanceApi';
import {vnd} from '../../api/orderV2Api';
import './SellerBalance.css';

const states:Record<string,string>={REQUESTED:'Chờ xử lý',PROCESSING:'Ngân hàng đang xử lý',PAID:'Đã thanh toán',FAILED:'Ngân hàng xác nhận thất bại',REJECTED:'Đã từ chối',CANCELLED:'Đã hủy'};
const kinds:Record<string,string>={CAPTURE:'Ghi nhận tiền hàng',REFUND:'Khấu trừ hoàn tiền',RELEASE:'Đối soát sang khả dụng',PAYOUT_REQUEST:'Giữ tiền theo yêu cầu',PAYOUT_CANCEL:'Trả lại tiền đã giữ',PAYOUT_REJECT:'Trả lại tiền đã giữ',PAYOUT_PAID:'Ngân hàng đã thanh toán',PAYOUT_FAIL:'Trả lại tiền do ngân hàng xác nhận thất bại'};
const accounts:Record<string,string>={CLEARING:'Đối ứng thanh toán',PENDING:'Chờ đối soát',AVAILABLE:'Khả dụng',PAYOUT:'Chờ thanh toán ngân hàng',PAID:'Đã thanh toán ngân hàng'};
const date=(value:string)=>new Date(value).toLocaleString('vi-VN');

export default function SellerBalance(){
  const {storeId=''}=useParams();
  const [balance,setBalance]=useState<Balance|null>(null);
  const [payouts,setPayouts]=useState<SellerPayout[]>([]),[ledger,setLedger]=useState<SellerJournal[]>([]);
  const [payoutPage,setPayoutPage]=useState(1),[ledgerPage,setLedgerPage]=useState(1);
  const [payoutTotal,setPayoutTotal]=useState(0),[ledgerTotal,setLedgerTotal]=useState(0);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[retry,setRetry]=useState(0);
  const [amount,setAmount]=useState(''),[bankCode,setBankCode]=useState(''),[accountNumber,setAccountNumber]=useState(''),[accountName,setAccountName]=useState('');
  const submission=useRef<{storeId:string;input:PayoutInput}|null>(null);
  const submitting=useRef(false);
  useEffect(()=>{submission.current=null;setAmount('');setBankCode('');setAccountNumber('');setAccountName('');setNotice('');setPayoutPage(1);setLedgerPage(1);},[storeId]);
  useEffect(()=>{let active=true;setLoading(true);setError('');setBalance(null);setPayouts([]);setLedger([]);
    Promise.all([sellerBalanceApi.summary(storeId),sellerBalanceApi.payouts(storeId,payoutPage),sellerBalanceApi.ledger(storeId,ledgerPage)])
      .then(([summary,payouts,history])=>{if(active){setBalance(summary);setPayouts(payouts.items);setPayoutTotal(payouts.total);setLedger(history.items);setLedgerTotal(history.total);}})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'Không thể tải số dư người bán.');})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[storeId,payoutPage,ledgerPage,retry]);
  async function send(event:FormEvent){
    event.preventDefault();if(submitting.current||!balance||balance.storeId!==storeId||loading)return;
    const value=Number(amount);
    const prior=submission.current;
    if(!Number.isSafeInteger(value)||value<=0||(!prior&&value>balance.availableMinor)){setError('Nhập số tiền nguyên VND trong số dư khả dụng.');return;}
    const input={amountMinor:value,bankCode,accountNumber,accountName:accountName.trim(),requestId:''};
    if(prior&&prior.storeId===storeId&&JSON.stringify({...prior.input,requestId:''})===JSON.stringify(input))input.requestId=prior.input.requestId;
    else input.requestId=crypto.randomUUID();
    submission.current={storeId,input};submitting.current=true;setBusy(true);setError('');setNotice('');
    try{await sellerBalanceApi.create(storeId,input);submission.current=null;setAmount('');setAccountNumber('');setAccountName('');setNotice('Đã gửi yêu cầu. Tiền được giữ riêng để chờ thanh toán ngân hàng.');setRetry(v=>v+1);}
    catch(e){
      const status=(e as {status?:number})?.status;
      if(status&&status>=400&&status<500)submission.current=null;
      setError(e instanceof Error?e.message:'Không thể gửi yêu cầu. Thử lại sẽ dùng lại mã yêu cầu.');
    }
    finally{submitting.current=false;setBusy(false);}
  }
  async function cancel(id:string){if(submitting.current)return;submitting.current=true;setBusy(true);setError('');setNotice('');
    try{await sellerBalanceApi.cancel(id);setNotice('Đã hủy yêu cầu. Số dư sẽ được tải lại từ hệ thống.');setRetry(v=>v+1);}
    catch(e){setError(e instanceof Error?e.message:'Không thể hủy yêu cầu.');}finally{submitting.current=false;setBusy(false);}
  }
  const retrying=submission.current?.storeId===storeId;
  const canRequest=!!balance&&balance.storeId===storeId&&balance.payoutsEnabled&&(retrying||!balance.blocked&&balance.availableMinor>0)&&!busy&&!loading;
  const fieldsLocked=busy||!!submission.current;
  return <main className="seller-balance-page">
    <ContentBreadcrumb items={[{label:'Cửa hàng của tôi',to:'/mystore'},{label:'Số dư người bán'}]}/>
    <header><div><h1>Số dư người bán</h1><p>Theo dõi tiền hàng và yêu cầu thanh toán về ngân hàng.</p></div><button type="button" disabled={loading||busy} onClick={()=>setRetry(v=>v+1)}>Làm mới</button></header>
    <Link to="/mystore">← Quay lại cửa hàng</Link>
    {error&&<div role="alert" className="seller-balance-error">{error}<button type="button" disabled={loading||busy} onClick={()=>setRetry(v=>v+1)}>Tải lại</button></div>}
    {notice&&<p role="status" className="seller-balance-notice">{notice}</p>}
    {loading?<p role="status">Đang tải số dư và lịch sử...</p>:balance&&<>
      <section className="seller-balance-cards" aria-label="Số dư từ hệ thống">
        {([['Chờ đối soát',balance.pendingMinor],['Khả dụng',balance.availableMinor],['Chờ thanh toán ngân hàng',balance.payoutPendingMinor],['Đã thanh toán ngân hàng',balance.paidOutMinor]] as const).map(([label,value])=><article key={label}><h2>{label}</h2><strong>{vnd(value)}</strong></article>)}
      </section>
      <p className="seller-balance-policy">{balance.policyDescription} {balance.lastReconciledAt?`Đối soát gần nhất: ${date(balance.lastReconciledAt)}.`:'Chưa có khoản tiền hàng được ghi nhận.'}</p>
      {balance.debtMinor>0&&<p role="alert" className="seller-balance-error">Công nợ cần bù trừ: {vnd(balance.debtMinor)}. Yêu cầu thanh toán mới đang tạm khóa.</p>}
      {balance.blocked&&<p role="alert">Thanh toán tạm khóa do có hoàn tiền, hồ sơ đang xử lý, trạng thái cửa hàng hoặc công nợ cần đối soát.</p>}
      <section className="seller-balance-section"><h2>Yêu cầu thanh toán về ngân hàng</h2>
        {!balance.payoutsEnabled?<p>Thanh toán ngân hàng chưa được cấu hình. Bạn vẫn có thể theo dõi số dư và lịch sử.</p>:<form onSubmit={send}>
          <label>Số tiền (VND)<input required type="number" min="1" step="1" max={balance.availableMinor} value={amount} onChange={e=>setAmount(e.target.value)} disabled={fieldsLocked}/></label>
          <label>Mã BIN ngân hàng (6 số)<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={bankCode} onChange={e=>setBankCode(e.target.value)} disabled={fieldsLocked} placeholder="Ví dụ: 970436"/></label>
          <label>Số tài khoản<input required inputMode="numeric" pattern="[0-9]{6,34}" maxLength={34} value={accountNumber} onChange={e=>setAccountNumber(e.target.value)} disabled={fieldsLocked} autoComplete="off"/></label>
          <label>Tên chủ tài khoản<input required minLength={2} maxLength={120} value={accountName} onChange={e=>setAccountName(e.target.value)} disabled={fieldsLocked} autoComplete="off"/></label>
          <p>Kiểm tra đúng tài khoản trước khi gửi. Tiền được giữ ngay khi yêu cầu được tiếp nhận. Bạn có thể hủy khi yêu cầu còn chờ xử lý.</p>
          {submission.current&&!busy&&<p role="status">Chưa xác định được kết quả lần gửi trước. Thử lại để kiểm tra cùng yêu cầu, không tạo thêm yêu cầu mới.</p>}
          <button type="submit" disabled={!canRequest}>{busy?'Đang xử lý...':submission.current?'Thử lại yêu cầu':'Gửi yêu cầu thanh toán'}</button>
        </form>}
      </section>
      <section className="seller-balance-section"><h2>Lịch sử yêu cầu thanh toán</h2>
        {payouts.length?payouts.map(p=><article className="seller-balance-row" key={p.id}><div><strong>{vnd(p.amountMinor)} · {states[p.status]}</strong><p>Ngân hàng {p.bankCode} · {p.accountMask}</p><small>{date(p.createdAt)} · {p.id}</small>{p.bankReference&&<p>Mã ngân hàng: {p.bankReference}</p>}{p.reason&&<p>{p.reason}</p>}</div>{p.status==='REQUESTED'&&<button type="button" disabled={busy} onClick={()=>void cancel(p.id)}>Hủy yêu cầu</button>}</article>):<p>Chưa có yêu cầu thanh toán.</p>}
        <nav aria-label="Trang yêu cầu thanh toán"><button disabled={busy||payoutPage<=1} onClick={()=>setPayoutPage(v=>v-1)}>Trước</button><span>Trang {payoutPage}/{Math.max(1,Math.ceil(payoutTotal/20))}</span><button disabled={busy||payoutPage*20>=payoutTotal} onClick={()=>setPayoutPage(v=>v+1)}>Sau</button></nav>
      </section>
      <section className="seller-balance-section"><h2>Sổ giao dịch</h2>
        {ledger.length?ledger.map(entry=><article className="seller-balance-row" key={entry.id}><div><strong>{kinds[entry.kind]||entry.kind}</strong><p>{accounts[entry.from]} → {accounts[entry.to]}</p><small>{date(entry.createdAt)} · Chứng từ #{entry.id}</small>{entry.shopOrderId&&<p><Link to={`/mystore/orders/${entry.shopOrderId}`}>Xem đơn hàng</Link></p>}</div><strong>{vnd(entry.amountMinor)}</strong></article>):<p>Chưa có bút toán.</p>}
        <nav aria-label="Trang sổ giao dịch"><button disabled={busy||ledgerPage<=1} onClick={()=>setLedgerPage(v=>v-1)}>Trước</button><span>Trang {ledgerPage}/{Math.max(1,Math.ceil(ledgerTotal/20))}</span><button disabled={busy||ledgerPage*20>=ledgerTotal} onClick={()=>setLedgerPage(v=>v+1)}>Sau</button></nav>
      </section>
    </>}
  </main>;
}
