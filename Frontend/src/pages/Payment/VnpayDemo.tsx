import {useEffect,useRef,useState} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {CreditCard,CheckCircle2,XCircle,ArrowLeft} from 'lucide-react';
import {paymentV2Api,type PaymentIntent} from '../../api/paymentV2Api';
import {vnd} from '../../api/orderV2Api';

export default function VnpayDemo(){
  const [params]=useSearchParams(),navigate=useNavigate(),id=params.get('id')||'';
  const [intent,setIntent]=useState<PaymentIntent|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const working=useRef(false);
  useEffect(()=>{let active=true;setLoading(true);setError('');setIntent(null);
    paymentV2Api.intent(id).then(data=>{if(!active)return;if(data.intent.provider!=='VNPAY_DEMO')throw Error('Giao dịch này không thuộc chế độ demo.');setIntent(data.intent);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'Không tải được giao dịch.');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[id]);
  async function complete(outcome:'success'|'cancel'){
    if(working.current)return;working.current=true;setBusy(true);setError('');
    try{const data=await paymentV2Api.completeDemo(id,outcome);sessionStorage.setItem('pendingPaymentIntentId',data.intent.id);navigate('/payments/return?vnp_TxnRef='+encodeURIComponent(data.intent.id),{replace:true});}
    catch(e){setError(e instanceof Error?e.message:'Chưa xác định kết quả. Bạn có thể thử lại an toàn.');}
    finally{working.current=false;setBusy(false);}
  }
  const pending=intent&&['INITIATED','PENDING'].includes(intent.status),expired=!!intent?.expiresAt&&new Date(intent.expiresAt).getTime()<=Date.now();
  return <main className="mx-auto max-w-xl px-4 py-12">
    <Link to="/orders" className="mb-6 inline-flex items-center gap-2 text-sm text-slate-600"><ArrowLeft size={16}/> Quay lại đơn hàng</Link>
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg">
      <header className="bg-[#172a49] p-7 text-white"><span className="rounded-full bg-amber-300 px-3 py-1 text-xs font-bold text-slate-900">DEMO · TIỀN MÔ PHỎNG</span><h1 className="mt-5 flex items-center gap-3 text-2xl font-bold"><CreditCard/> Thanh toán VNPay</h1><p className="mt-2 text-sm text-slate-200">Mô phỏng luồng thanh toán trên MDUC247.</p></header>
      <div className="space-y-6 p-7">
        <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Không chuyển tiền thật. Trang này dùng để trình diễn, không kết nối hệ thống VNPay.</p>
        {loading&&<p role="status">Đang tải yêu cầu thanh toán...</p>}
        {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {intent&&<><dl className="space-y-4"><div><dt className="text-sm text-slate-500">Số tiền demo</dt><dd className="mt-1 text-3xl font-bold text-[#172a49]">{vnd(intent.amountMinor)}</dd></div><div><dt className="text-sm text-slate-500">Mã đơn hàng</dt><dd className="break-all text-sm">{intent.orderGroupId}</dd></div><div><dt className="text-sm text-slate-500">Trạng thái</dt><dd>{intent.status}</dd></div></dl>
          {pending&&!expired?<div className="grid gap-3"><button disabled={busy} onClick={()=>void complete('success')} className="flex items-center justify-center gap-2 rounded-xl bg-[#476de4] px-5 py-3 font-bold text-white disabled:opacity-50"><CheckCircle2 size={19}/>{busy?'Đang xử lý...':'Demo thanh toán thành công'}</button><button disabled={busy} onClick={()=>void complete('cancel')} className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-5 py-3 text-slate-700 disabled:opacity-50"><XCircle size={19}/> Hủy thanh toán demo</button></div>:<div><p>{expired&&pending?'Yêu cầu đã hết hạn.':'Giao dịch demo đã kết thúc.'}</p><Link className="mt-3 inline-block font-bold text-[#476de4]" to={'/payments/return?vnp_TxnRef='+encodeURIComponent(intent.id)}>Xem kết quả thanh toán →</Link></div>}
        </>}
      </div>
    </section>
  </main>;
}
