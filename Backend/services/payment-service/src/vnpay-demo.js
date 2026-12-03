export class VnpayDemoProvider {
  constructor(frontendOrigin){this.frontendOrigin=frontendOrigin;}
  configured(){return true;}
  async create(intent){
    const url=new URL('/payments/demo',this.frontendOrigin);url.searchParams.set('id',intent.id);
    return {checkoutUrl:url.href,qrData:null};
  }
  verifyIpn(){return false;}
}
