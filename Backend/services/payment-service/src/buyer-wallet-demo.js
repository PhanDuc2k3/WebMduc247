import {walletDemoEnabled} from '../../../packages/contracts/wallet-demo.js';

export class BuyerWalletDemoAdapter{
  constructor(wallet,env=process.env){
    if(!walletDemoEnabled(env))throw Error('Wallet demo mode is disabled');
    this.wallet=wallet;this.pool=wallet.pool;
  }
  async tick(){
    // Check the connected DB too, not just the configured URL.
    const database=(await this.pool.query('SELECT current_database() AS name')).rows[0]?.name;
    if(database!=='buyer_wallet_demo')throw Error('Refusing to simulate bank transfers outside buyer_wallet_demo');
    const topups=(await this.pool.query(`SELECT * FROM payment_service.buyer_topups WHERE status='PENDING' AND provider='BANK'
      AND created_at<now()-interval '3 seconds' ORDER BY created_at,id LIMIT 10`)).rows;
    for(const r of topups)await this.wallet.settleTopup(r.id,{amountMinor:Number(r.amount_minor),currency:'VND',reference:r.reference,
      bankCode:r.bank_code,accountNumber:r.account_number,bankReference:'DEMO:TOPUP:'+r.id,result:'SUCCEEDED'});
    const requested=this.wallet.withdrawalsPaused?[]:(await this.pool.query(`SELECT id FROM payment_service.buyer_withdrawals WHERE status='REQUESTED'
      AND created_at<now()-interval '3 seconds' ORDER BY created_at,id LIMIT 10`)).rows;
    for(const r of requested)try{await this.wallet.withdrawalAction(r.id,'process');}catch(e){if(e.code!=='WITHDRAWAL_STATE_CONFLICT')throw e;}
    const processing=(await this.pool.query(`SELECT * FROM payment_service.buyer_withdrawals WHERE status='PROCESSING'
      AND updated_at<now()-interval '3 seconds' ORDER BY created_at,id LIMIT 10`)).rows;
    for(const r of processing){
      const bank=this.wallet.vault.crypt(r.bank_ciphertext,'buyer:'+r.buyer_id,true);
      await this.wallet.withdrawalAction(r.id,'settle',{amountMinor:Number(r.amount_minor),currency:'VND',bankCode:bank.bankCode,
        accountNumber:bank.accountNumber,bankReference:'DEMO:WITHDRAW:'+r.id,result:'SUCCEEDED'});
    }
    return topups.length+requested.length+processing.length;
  }
}
