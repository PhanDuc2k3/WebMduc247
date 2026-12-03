import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {Wallet,ArrowDownLeft,ArrowUpRight,RefreshCw} from 'lucide-react';
import ContentBreadcrumb from '../../components/ui/ContentBreadcrumb';
import {buyerWalletApi,type BuyerWallet as Balance,type WalletEntry,type WalletTopup,type WalletWithdrawal,type WalletInput} from '../../api/buyerWalletApi';
import {vnd} from '../../api/orderV2Api';
import WalletTopupDialog from './WalletTopupDialog';
import './BuyerWallet.css';
const labels:Record<string,string>={TOPUP:'Nạp tiền đã xác minh',PAYMENT:'Thanh toán đơn hàng',REFUND:'Hoàn tiền về ví',WITHDRAW_REQUEST:'Giữ tiền chờ rút',WITHDRAW_CANCEL:'Trả lại tiền đã giữ',WITHDRAW_PAID:'Rút tiền thành công',WITHDRAW_FAILED:'Trả lại tiền do rút thất bại'};
const statuses:Record<string,string>={INITIATED:'Đang khởi tạo',PENDING:'Chờ xác minh thanh toán',REQUESTED:'Chờ xử lý',PROCESSING:'Ngân hàng đang xử lý',SUCCEEDED:'Thành công',FAILED:'Thất bại',CANCELLED:'Đã hủy',REJECTED:'Đã từ chối'};
const date=(value:string)=>new Date(value).toLocaleString('vi-VN');
type Tab='ledger'|'topups'|'withdrawals';
export default function BuyerWallet(){
  const [balance,setBalance]=useState<Balance|null>(null),[ledger,setLedger]=useState<WalletEntry[]>([]),[topups,setTopups]=useState<WalletTopup[]>([]),[withdrawals,setWithdrawals]=useState<WalletWithdrawal[]>([]);
  const [totals,setTotals]=useState({ledger:0,topups:0,withdrawals:0}),[tab,setTab]=useState<Tab>('ledger'),[page,setPage]=useState(1);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [action,setAction]=useState<'topup'|'withdraw'|null>(null),[amount,setAmount]=useState(''),[bankCode,setBankCode]=useState(''),[accountNumber,setAccountNumber]=useState(''),[accountName,setAccountName]=useState('');
  const [instructions,setInstructions]=useState<WalletTopup|null>(null);
  const [topupOpen,setTopupOpen]=useState(false),[popupTopup,setPopupTopup]=useState<WalletTopup|null>(null);
  const pending=useRef<{action:'topup'|'withdraw';input:WalletInput}|null>(null),working=useRef(false);
  useEffect(()=>{let active=true;setLoading(true);setError('');setBalance(null);setLedger([]);setTopups([]);setWithdrawals([]);
    Promise.all([buyerWalletApi.summary(),buyerWalletApi.ledger(page),buyerWalletApi.topups(page),buyerWalletApi.withdrawals(page)])
      .then(([summary,history,deposits,payouts])=>{if(!active)return;setBalance(summary);setLedger(history.items);setTopups(deposits.items);setWithdrawals(payouts.items);setTotals({ledger:history.total,topups:deposits.total,withdrawals:payouts.total});
        setInstructions(old=>old?deposits.items.find(t=>t.id===old.id)||old:null);setPopupTopup(old=>old?deposits.items.find(t=>t.id===old.id)||old:null);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'Không thể tải ví.');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[page,retry]);
  useEffect(()=>{
    if(!balance?.demoMode&&!balance?.vnpaySandboxMode)return;
    let active=true;
    const timer=window.setInterval(()=>{Promise.all([buyerWalletApi.summary(),buyerWalletApi.ledger(page),buyerWalletApi.topups(page),buyerWalletApi.withdrawals(page)])
      .then(([summary,history,deposits,payouts])=>{if(!active)return;setBalance(summary);setLedger(history.items);setTopups(deposits.items);setWithdrawals(payouts.items);
        setTotals({ledger:history.total,topups:deposits.total,withdrawals:payouts.total});setInstructions(old=>old?deposits.items.find(t=>t.id===old.id)||old:null);setPopupTopup(old=>old?deposits.items.find(t=>t.id===old.id)||old:null);})
      .catch(()=>{if(active)setError('Không thể tự cập nhật kết quả. Bấm Làm mới để thử lại.');});},3000);
    return()=>{active=false;window.clearInterval(timer);};
  },[balance?.demoMode,balance?.vnpaySandboxMode,page]);
  function open(value:'topup'|'withdraw'){if(pending.current||busy)return;if(value==='topup'){setPopupTopup(null);setTopupOpen(true);}setAction(value);setAmount('');setError('');setNotice('');
    if(value==='withdraw'&&balance?.demoMode){setBankCode('000000');setAccountNumber('0000000000');setAccountName('NGUOI NHAN DEMO');}
  }
  async function submit(event:FormEvent){
    event.preventDefault();if(!action||!balance||working.current||loading)return;
    const amountMinor=Number(amount);
    if(!Number.isSafeInteger(amountMinor)||amountMinor<1000||amountMinor>50000000||action==='withdraw'&&!pending.current&&amountMinor>balance.availableMinor){setError('Nhập số tiền từ 1.000 đến 50.000.000 VND; rút tiền trong số dư khả dụng.');return;}
    const input:WalletInput=pending.current?.input||{requestId:crypto.randomUUID(),amountMinor,...(action==='withdraw'?{bankCode,accountNumber,accountName:accountName.trim()}:{})};
    pending.current={action,input};working.current=true;setBusy(true);setError('');setNotice('');
    try{
      if(action==='topup'){const result=await (balance.vnpaySandboxEnabled?buyerWalletApi.vnpayTopup(input):buyerWalletApi.topup(input));setInstructions(result.topup);setPopupTopup(result.topup);setTab('topups');setNotice(balance.instantTopupsEnabled?`Đã cộng ${vnd(result.topup.amountMinor)} vào ví.`:balance.vnpaySandboxEnabled?'Đã tạo yêu cầu nạp. Mở VNPay Sandbox bên dưới để thanh toán; tạo yêu cầu chưa làm tăng số dư.':balance.demoMode?'Đã tạo yêu cầu nạp. Số dư sẽ được cập nhật sau khi thanh toán thành công.':'Đã tạo yêu cầu nạp. Chuyển đúng số tiền và nội dung bên dưới; số dư chỉ tăng sau khi ngân hàng được xác minh.');}
      else{await buyerWalletApi.withdraw(input);setTab('withdrawals');setNotice(balance.demoMode?'Đã tiếp nhận yêu cầu rút. Kết quả sẽ được cập nhật tự động.':'Đã tiếp nhận yêu cầu rút và giữ tiền chờ ngân hàng xử lý.');}
      pending.current=null;setAction(null);setAmount('');setAccountNumber('');setAccountName('');setPage(1);setRetry(v=>v+1);
    }catch(e){const {status,code}=e as {status?:number;code?:string};if(status&&status>=400&&status<500||['TOPUP_UNAVAILABLE','WITHDRAWAL_UNAVAILABLE','VNPAY_TOPUP_UNAVAILABLE'].includes(code||''))pending.current=null;setError(e instanceof Error?e.message:'Chưa xác định kết quả. Thử lại cùng yêu cầu.');}
    finally{working.current=false;setBusy(false);}
  }
  async function cancel(id:string){if(working.current)return;working.current=true;setBusy(true);setError('');
    try{await buyerWalletApi.cancel(id);setNotice('Đã hủy yêu cầu rút. Đang tải lại số dư từ hệ thống.');setRetry(v=>v+1);}
    catch(e){setError(e instanceof Error?e.message:'Không thể hủy yêu cầu.');}finally{working.current=false;setBusy(false);}
  }
  async function checkVnpay(id:string,resume=false){if(working.current)return;working.current=true;setBusy(true);setError('');
    try{const result=await (resume?buyerWalletApi.vnpayResume(id):buyerWalletApi.vnpayRecheck(id));setInstructions(result.topup);setRetry(v=>v+1);}
    catch(e){setError(e instanceof Error?e.message:'Chưa thể kiểm tra VNPay.');}finally{working.current=false;setBusy(false);}
  }
  const locked=busy||!!pending.current;
  return <div className="buyer-wallet-page">
    <ContentBreadcrumb items={[{label:'Ví của tôi'}]}/>
    <header><div><h1>Ví của tôi</h1><p>Nạp tiền, mua sắm và theo dõi giao dịch ví.</p></div><button type="button" disabled={busy||loading} onClick={()=>setRetry(v=>v+1)}><RefreshCw size={16}/> Làm mới</button></header>
    {error&&!topupOpen&&<div role="alert" className="buyer-wallet-alert">{error}<button type="button" disabled={busy||loading} onClick={()=>setRetry(v=>v+1)}>Tải lại</button><Link to="/login">Đăng nhập</Link></div>}
    {notice&&!topupOpen&&<p role="status" className="buyer-wallet-notice">{notice}</p>}
    {balance?.vnpaySandboxMode&&<div className="buyer-wallet-demo" role="note"><strong>VNPAY SANDBOX — TIỀN THỬ</strong><p>Thanh toán bằng VNPay Test. Số dư chỉ tăng sau khi backend xác minh kết quả từ VNPay; không tự cộng tiền demo, không rút tiền.</p></div>}
    {loading?<p role="status">Đang tải ví từ hệ thống...</p>:balance&&<>
      <div className="buyer-wallet-overview"><section className="buyer-wallet-balance"><Wallet size={27}/><h2>Số dư khả dụng</h2><strong>{vnd(balance.availableMinor)}</strong><p>Đang giữ để rút: {vnd(balance.withdrawalPendingMinor)}</p>
        <div className="buyer-wallet-actions">{balance.topupsEnabled&&<button type="button" disabled={locked} onClick={()=>open('topup')}><ArrowDownLeft size={17}/> Nạp tiền</button>}{balance.withdrawalsEnabled&&<button type="button" disabled={locked||balance.availableMinor<1000} onClick={()=>open('withdraw')}><ArrowUpRight size={17}/> Rút tiền</button>}</div>
      </section><section className="buyer-wallet-card"><h2>Thanh toán bằng ví</h2><p>Chọn “Ví MDUC247” khi đặt hàng. Số tiền được trừ và khoản hoàn được ghi nhận từ hệ thống.</p><Link to="/products">Mua sắm →</Link><Link to="/payments/history">Thanh toán & hoàn tiền theo đơn →</Link>
        {!balance.topupsEnabled&&<p className="buyer-wallet-muted">{balance.vnpaySandboxMode?'Nạp VNPay Sandbox đang chờ cấu hình khóa test và kết nối xác minh.':'Nạp tiền sẽ mở khi hệ thống kết nối ngân hàng xác minh.'}</p>}{!balance.withdrawalsEnabled&&<p className="buyer-wallet-muted">Rút tiền đang tạm khóa. Bạn có thể dùng số dư để thanh toán mua hàng.</p>}
      </section></div>
      {action==='withdraw'&&<section className="buyer-wallet-card"><h2>Rút về tài khoản ngân hàng</h2><form onSubmit={submit}>
        <label>Số tiền (VND)<input required type="number" min={1000} max={50000000} step={1} placeholder="Nhập số tiền" autoFocus value={amount} disabled={locked} onChange={e=>setAmount(e.target.value)}/></label>
        {action==='withdraw'&&<><label>Mã BIN ngân hàng (6 số)<input required pattern="[0-9]{6}" inputMode="numeric" value={bankCode} disabled={locked} onChange={e=>setBankCode(e.target.value)}/></label><label>Số tài khoản<input required pattern="[0-9]{6,34}" inputMode="numeric" autoComplete="off" value={accountNumber} disabled={locked} onChange={e=>setAccountNumber(e.target.value)}/></label><label>Tên chủ tài khoản<input required minLength={2} maxLength={120} autoComplete="off" value={accountName} disabled={locked} onChange={e=>setAccountName(e.target.value)}/></label></>}
        {pending.current&&!busy&&<p>Chưa xác định kết quả lần gửi trước. Thử lại đúng yêu cầu để tránh tạo trùng.</p>}
        <div><button type="submit" disabled={busy}>{busy?'Đang gửi...':pending.current?'Thử lại yêu cầu':'Gửi yêu cầu rút'}</button><button type="button" disabled={locked} onClick={()=>setAction(null)}>Đóng</button></div>
      </form></section>}
      {instructions&&!balance.instantTopupsEnabled&&!topupOpen&&<section className="buyer-wallet-card buyer-wallet-instructions"><h2>Yêu cầu nạp · {statuses[instructions.status]}</h2>{!balance.demoMode&&!balance.instantTopupsEnabled&&instructions.provider!=='VNPAY_SANDBOX'&&<dl><div><dt>Số tiền</dt><dd>{vnd(instructions.amountMinor)}</dd></div><div><dt>Ngân hàng (BIN)</dt><dd>{instructions.bankCode}</dd></div><div><dt>Tài khoản nhận</dt><dd>{instructions.accountNumber}</dd></div><div><dt>Tên người nhận</dt><dd>{instructions.accountName}</dd></div><div><dt>Nội dung chuyển khoản</dt><dd>{instructions.reference}</dd></div></dl>}{instructions.provider==='VNPAY_SANDBOX'&&<div><p>{vnd(instructions.amountMinor)} · {instructions.reference}</p>{instructions.checkoutUrl&&['INITIATED','PENDING'].includes(instructions.status)&&<p><a href={instructions.checkoutUrl}>Thanh toán tại VNPay Sandbox →</a></p>}{!instructions.checkoutUrl&&instructions.status==='INITIATED'&&<button type="button" disabled={busy} onClick={()=>void checkVnpay(instructions.id,true)}>Mở lại yêu cầu VNPay</button>}<button type="button" disabled={busy} onClick={()=>void checkVnpay(instructions.id)}>Kiểm tra VNPay</button></div>}<p>{balance.instantTopupsEnabled?'Tiền đã được cộng vào ví và ghi nhận trong lịch sử giao dịch.':instructions.provider==='VNPAY_SANDBOX'?'Chỉ kết quả xác minh từ VNPay mới ghi nhận tiền thử vào ví.':balance.demoMode?'Trạng thái thanh toán và số dư sẽ được cập nhật tự động.':instructions.status==='SUCCEEDED'?'Khoản nạp đã được xác minh và ghi vào ví.':'Sử dụng đúng thông tin trên cho một lần chuyển. Bấm làm mới để xem kết quả xác minh từ hệ thống.'}</p><button type="button" onClick={()=>setInstructions(null)}>Ẩn hướng dẫn</button></section>}
      <section className="buyer-wallet-card"><h2>Lịch sử ví</h2><div className="buyer-wallet-tabs" role="group" aria-label="Loại lịch sử">{(['ledger','topups','withdrawals'] as Tab[]).map(t=><button type="button" key={t} aria-pressed={tab===t} disabled={busy} onClick={()=>{setTab(t);setPage(1);}}>{t==='ledger'?'Giao dịch':t==='topups'?'Yêu cầu nạp':'Yêu cầu rút'}</button>)}</div>
        {tab==='ledger'&&(ledger.length?ledger.map(entry=><article className="buyer-wallet-entry" key={entry.id}><div><strong>{entry.kind==='TOPUP'&&balance.instantTopupsEnabled?'Cộng tiền vào ví':labels[entry.kind]||entry.kind}</strong><small>{date(entry.createdAt)} · Chứng từ #{entry.id}</small></div><b className={entry.to==='AVAILABLE'?'is-credit':''}>{entry.to==='AVAILABLE'?'+':entry.from==='AVAILABLE'?'−':''}{vnd(entry.amountMinor)}</b></article>):<p>Chưa có giao dịch ví.</p>)}
        {tab==='topups'&&(topups.length?topups.map(t=><article className="buyer-wallet-entry" key={t.id}><div><strong>{vnd(t.amountMinor)} · {statuses[t.status]}</strong><small>{date(t.createdAt)} · {t.reference}</small></div><button type="button" onClick={()=>{if(balance.instantTopupsEnabled){setPopupTopup(t);setTopupOpen(true);}else setInstructions(t);}}>Chi tiết</button></article>):<p>Chưa có yêu cầu nạp.</p>)}
        {tab==='withdrawals'&&(withdrawals.length?withdrawals.map(w=><article className="buyer-wallet-entry" key={w.id}><div><strong>{vnd(w.amountMinor)} · {statuses[w.status]||w.status}</strong><small>{date(w.createdAt)} · {w.bankCode} · {w.accountMask}</small>{w.bankReference&&<p>Mã ngân hàng: {w.bankReference}</p>}{w.reason&&<p>{w.reason}</p>}</div>{w.status==='REQUESTED'&&<button type="button" disabled={busy} onClick={()=>void cancel(w.id)}>Hủy yêu cầu</button>}</article>):<p>Chưa có yêu cầu rút.</p>)}
        <nav aria-label="Trang lịch sử ví"><button disabled={busy||page<=1} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page}/{Math.max(1,Math.ceil(totals[tab]/20))}</span><button disabled={busy||page*20>=totals[tab]} onClick={()=>setPage(p=>p+1)}>Sau</button></nav>
      </section>
    </>}
    {topupOpen&&<WalletTopupDialog amount={amount} setAmount={setAmount} topup={popupTopup} busy={busy} locked={locked} retrying={!!pending.current} error={error} onSubmit={submit} onClose={()=>{if(locked)return;setTopupOpen(false);setAction(null);setError('');setNotice('');}}/>}
  </div>;
}
