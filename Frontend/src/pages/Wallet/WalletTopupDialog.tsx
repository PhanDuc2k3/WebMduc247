import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight,CheckCircle2,LoaderCircle,QrCode,Wallet,X} from 'lucide-react';
import QRCode from 'qrcode';
import type {WalletTopup} from '../../api/buyerWalletApi';
import {vnd} from '../../api/orderV2Api';

type Props={amount:string;setAmount:(value:string)=>void;topup:WalletTopup|null;
  busy:boolean;locked:boolean;retrying:boolean;error:string;onSubmit:(event:FormEvent)=>void;onClose:()=>void};

export default function WalletTopupDialog({amount,setAmount,topup,busy,locked,retrying,error,onSubmit,onClose}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const amountInput=useRef<HTMLInputElement>(null),cursorDigits=useRef<number|null>(null);
  const formattedAmount=amount.replace(/\B(?=(\d{3})+(?!\d))/g,'.');
  useLayoutEffect(()=>{
    const input=amountInput.current,count=cursorDigits.current;
    if(!input||count===null||document.activeElement!==input)return;
    let position=0,digits=0;
    while(position<formattedAmount.length&&digits<count){if(/\d/.test(formattedAmount[position]))digits++;position++;}
    input.setSelectionRange(position,position);cursorDigits.current=null;
  },[formattedAmount]);
  const [qr,setQr]=useState(''),[qrError,setQrError]=useState(false),[qrRetry,setQrRetry]=useState(0);
  useEffect(()=>{
    const element=dialog.current,previousOverflow=document.body.style.overflow;
    element?.showModal();element?.querySelector<HTMLInputElement>('input')?.focus();document.body.style.overflow='hidden';
    return()=>{element?.close();document.body.style.overflow=previousOverflow;};
  },[]);
  useEffect(()=>{
    let active=true;setQr('');setQrError(false);
    if(topup){
      // Local receipt QR: no real bank destination is used by instant topups.
      QRCode.toDataURL(JSON.stringify({recipient:'MDUC247',reference:topup.reference,amount:topup.amountMinor,currency:'VND'}),
        {width:280,margin:3,errorCorrectionLevel:'M',color:{dark:'#172b49',light:'#ffffff'}})
        .then((value:string)=>{if(active)setQr(value);}).catch(()=>{if(active)setQrError(true);});
    }
    return()=>{active=false;};
  },[topup,qrRetry]);
  const success=topup?.status==='SUCCEEDED';
  const qrSource=topup&&topup.provider==='BANK'&&topup.bankCode&&topup.bankCode!=='000000'
    ?`https://img.vietqr.io/image/${encodeURIComponent(topup.bankCode)}-${encodeURIComponent(topup.accountNumber||'')}-compact2.png?amount=${topup.amountMinor}&addInfo=${encodeURIComponent(topup.reference)}`:qr;
  return createPortal(<dialog ref={dialog} className="wallet-topup-dialog" aria-labelledby="wallet-topup-title"
    onCancel={event=>{event.preventDefault();if(!locked)onClose();}}
    onClick={event=>{if(event.target===event.currentTarget&&!locked){const bounds=event.currentTarget.getBoundingClientRect();if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)onClose();}}}>
    <header className="wallet-topup-heading"><span className="wallet-topup-symbol"><Wallet size={23}/></span><div><h2 id="wallet-topup-title">Nạp tiền vào ví</h2><p>{topup?'Thông tin giao dịch':'Chọn số tiền bạn muốn nạp'}</p></div><button type="button" className="wallet-topup-close" aria-label="Đóng cửa sổ nạp tiền" disabled={locked} onClick={onClose}><X size={20}/></button></header>
    {!topup?<form onSubmit={onSubmit} className="wallet-topup-form">
      <label htmlFor="wallet-topup-amount">Số tiền nạp</label>
      <div className="wallet-topup-amount"><input ref={amountInput} id="wallet-topup-amount" autoFocus required type="text" inputMode="numeric" pattern="[0-9]{1,3}([.][0-9]{3})*" placeholder="Nhập số tiền" value={formattedAmount} disabled={locked}
        onChange={event=>{const input=event.target;if(!/^[\d.,\s]*$/.test(input.value))return;cursorDigits.current=input.value.slice(0,input.selectionStart??input.value.length).replace(/\D/g,'').length;setAmount(input.value.replace(/\D/g,'').replace(/^0+(?=\d)/,''));}}
        onKeyDown={event=>{const input=event.currentTarget,start=input.selectionStart,end=input.selectionEnd;if(start===null||start!==end)return;if(event.key==='Backspace'&&input.value[start-1]==='.')input.setSelectionRange(start-1,start-1);if(event.key==='Delete'&&input.value[start]==='.')input.setSelectionRange(start+1,start+1);}}/><span>VND</span></div>
      <p className="wallet-topup-hint">Từ 1.000đ đến 50.000.000đ mỗi lần nạp</p>
      <div className="wallet-topup-presets">{[50000,100000,200000,500000].map(value=><button type="button" key={value} disabled={locked} aria-pressed={amount===String(value)} onClick={()=>setAmount(String(value))}>{vnd(value)}</button>)}</div>
      {error&&<p role="alert" className="wallet-topup-error">{error}</p>}
      {retrying&&!busy&&<p className="wallet-topup-hint">Gửi lại cùng yêu cầu để kiểm tra kết quả, tránh nạp trùng.</p>}
      <button className="wallet-topup-primary" type="submit" disabled={busy}>{busy?<><LoaderCircle className="wallet-topup-spin" size={18}/> Đang xử lý...</>:retrying?'Thử lại yêu cầu':<>Tiếp tục <ArrowRight size={18}/></>}</button>
    </form>:<div className="wallet-topup-result">
      <div className="wallet-topup-qr-title"><QrCode size={17}/><span>Mã QR chuyển khoản</span></div>
      <strong className="wallet-topup-total">{vnd(topup.amountMinor)}</strong>
      <div className="wallet-topup-qr">{qrError?<div><p>Không thể hiển thị mã QR.</p><button type="button" onClick={()=>setQrRetry(value=>value+1)}>Tải lại mã QR</button></div>:qrSource?<img src={qrSource} width={248} height={248} alt={`Mã QR nạp ${vnd(topup.amountMinor)}, nội dung ${topup.reference}`} onError={()=>setQrError(true)}/>:<LoaderCircle className="wallet-topup-spin" size={28} aria-label="Đang tạo mã QR"/>}</div>
      <div className={`wallet-topup-status ${success?'is-success':''}`} role="status">{success?<CheckCircle2 size={23}/>:<LoaderCircle size={22}/>}<div><strong>{success?'Thanh toán thành công':'Chờ thanh toán'}</strong><p>{success?'Tiền đã được cộng vào ví của bạn.':'Chuyển khoản theo mã QR để hoàn tất nạp tiền.'}</p></div></div>
      <dl className="wallet-topup-receipt"><div><dt>Số tiền</dt><dd>{vnd(topup.amountMinor)}</dd></div><div><dt>Nội dung chuyển khoản</dt><dd>{topup.reference}</dd></div></dl>
      {topup.checkoutUrl&&topup.status!=='SUCCEEDED'&&<a className="wallet-topup-primary" href={topup.checkoutUrl}>Tiếp tục thanh toán</a>}
      <button type="button" className="wallet-topup-primary" onClick={onClose}>Hoàn tất</button>
    </div>}
  </dialog>,document.body);
}
