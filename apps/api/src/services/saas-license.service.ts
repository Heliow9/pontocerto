import {createHash} from 'node:crypto';
import {z} from 'zod';
import {pool} from '../db/pool.js';
import {BRASILIA_NOW_SQL} from '../utils/db-time.js';
import {getCommercialCustomer} from './commercial-customer.service.js';
import {provisionMovyoCustomer} from './movyo-client.service.js';
import {listPayhubCompanies,payhubRequest} from './payhub-client.service.js';


const credentials={
  email:z.string().trim().email().max(190).transform(v=>v.toLowerCase()),
  password:z.string().min(12).max(64).refine(v=>Buffer.byteLength(v)<=72,'Use até 72 bytes na senha.')
};
const date=z.string().date();
const paid={
  price:z.number().min(0.01).max(99999999.99).multipleOf(0.01),
  due:date, planId:z.number().int().positive().nullable()
};
export const licenseSchema=z.discriminatedUnion('mode',[
  z.object({mode:z.literal('TEST'),segment:z.enum(['restaurante','varejo']),...credentials}),
  z.object({mode:z.literal('PAYHUB'),slug:z.string().trim().regex(/^[a-z0-9-]{3,80}$/),sage:z.string().trim().min(1).max(64),master:z.string().trim().min(2).max(120),...credentials,...paid}),
  z.object({mode:z.literal('LINK'),companyId:z.string().regex(/^[1-9][0-9]*$/),...paid})
]);
type License=z.infer<typeof licenseSchema>;
const conflict=(message:string)=>Object.assign(new Error(message),{status:409});
export async function customerLicenses(id:number){
  const {subscriptions}=await getCommercialCustomer(id);
  const [contracts]=await pool.query<any[]>("SELECT id,contract_number,status,product_subscription_id FROM commercial_contracts WHERE commercial_customer_id=? ORDER BY id DESC",[id]);
  return {contracts,subscriptions:subscriptions.map((r:any)=>({
    id:r.id,product:r.product_code,status:r.status,end:r.current_period_end,externalId:r.external_account_id,
    amount:Number(r.monthly_price),segment:(typeof r.metadata_json==='string'?JSON.parse(r.metadata_json):r.metadata_json)?.segment
  }))};
}

export async function payhubOptions(){
  const {companies}=await listPayhubCompanies();
  const [mapped]=await pool.query<any[]>('SELECT payhub_company_id FROM payhub_integration_mappings');
  const unavailable=new Set(mapped.map(m=>String(m.payhub_company_id)));
  return companies.filter((c:any)=>!c.externalId&&!unavailable.has(String(c.id))).map((c:any)=>({id:String(c.id),name:c.displayName||c.legalName,slug:c.slug}));
}

export async function assignLicense(id:number,d:License){
  const customer=await getCommercialCustomer(id);
  if(customer.status!=='ACTIVE')throw conflict('Ative o cadastro comercial antes de liberar uma licença.');
  const trial=d.mode==='TEST',mv=trial;
  const code=mv?'MOVYO':'PAYHUB';
  const conn=await pool.getConnection();
  const lock='pc:license:'+(d.mode==='LINK'?'payhub:'+d.companyId:id+':'+code);
  let locked=false;
  try{
    const query=async(sql:string,args:any[]=[])=>(await conn.query<any>(sql,args))[0];
    locked=Boolean((await query('SELECT GET_LOCK(?,3) ok',[lock]))[0].ok);
    if(!locked)throw conflict('Já existe um cadastro em andamento.');
    const [product]=await query('SELECT id FROM commercial_products WHERE code=? AND active=1',[code]);
    if(!product)throw conflict('Produto indisponível.');
    if(d.mode==='LINK'&&(await query("SELECT id FROM payhub_integration_mappings WHERE payhub_company_id=?",[d.companyId])).length)
      throw conflict('Empresa PayHub já vinculada. Consulte a assinatura existente.');
    const [prior]=await query("SELECT id,status FROM product_subscriptions WHERE commercial_customer_id=? AND product_id=? AND status NOT IN ('CANCELED','CANCELLED') LIMIT 1",[id,product.id]);
    if(prior)throw conflict('Este cliente já possui uma licença ou teste. Consulte Assinaturas por Produto.');
    if(!trial){
      if(!customer.document||!(customer.financial_contact_email||customer.email)||!customer.zip_code||!customer.street||!customer.number||!customer.district||!customer.city||!customer.state)
        throw conflict('Preencha documento, e-mail financeiro e endereço completo do responsável pela cobrança.');
      if(!(await query("SELECT ? > DATE("+BRASILIA_NOW_SQL+") valid",[d.due]))[0].valid)throw conflict('Escolha um vencimento futuro.');
      if(d.planId && !(await query("SELECT id FROM commercial_product_plans WHERE id=? AND product_id=? AND active=1",[d.planId,product.id])).length)throw conflict('Plano inválido.');
    }
    const name=customer.trade_name||customer.legal_name;
    const metadata={segment:mv?d.segment:undefined,trial,source:'customer-panel'};
    let externalId:string;
    let end:string|null=null;
    const key='license-'+createHash('sha256').update(JSON.stringify([id,code,d.mode,mv?d.segment:null,d.mode==='LINK'?d.companyId:d.email])).digest('hex').slice(0,40);
    if(mv){
      const result=await provisionMovyoCustomer({
        nome:name,email:d.email,temporaryPassword:d.password,segmento:d.segment,trial,
        cnpj:customer.document||'',telefone:customer.phone||'',emailCobranca:customer.financial_contact_email||customer.email,
        slug:'mv-'+id+'-'+key.slice(-8),pontoCertoCustomerId:String(id),pontoCertoSubscriptionId:key,
        billingSource:'PONTO_CERTO',planCode:'free',monthlyPrice:0
      },key);
      const remote=result.customer;
      if(!remote?.id||remote.email!==d.email||remote.segmento!==d.segment||remote.billingStatus!=='TRIAL'||!remote.dataFimPlano)
        throw conflict('O MV não confirmou o segmento e o prazo de teste. Confira a integração.');
      externalId=String(remote.id);
      const expires=Date.parse(remote.dataFimPlano);
      if(!(expires>Date.now()&&expires<=Date.now()+7*86400000+60000))throw conflict('Prazo de teste inválido ou expirado.');
      end=new Date(expires-3*3600000).toISOString().slice(0,19).replace('T',' ');
    }else if(d.mode==='LINK'){
      const remote=await payhubRequest<any>({path:'/api/internal/ponto-certo/companies/'+d.companyId});
      const account=remote.company??remote;
      if(String(account.id)!==d.companyId||account.externalId)throw conflict('Conta indisponível ou já vinculada.');
      externalId=d.companyId;
    }else{
      const result=await payhubRequest<any>({method:'POST',path:'/api/internal/ponto-certo/companies',idempotencyKey:key,
        body:{legalName:customer.legal_name,displayName:name,slug:d.slug,sageCompanyCode:d.sage,master:{name:d.master,email:d.email,password:d.password},externalSubscriptionId:key}});
      if(!result.company?.id)throw conflict('PayHub não confirmou o cadastro.');
      externalId=String(result.company.id);
    }
    if(!externalId||externalId.length>190)throw conflict('Identificação externa inválida.');
    await conn.beginTransaction();
    const [duplicate]=await query("SELECT id FROM product_subscriptions WHERE product_id=? AND external_source=? AND external_account_id=? FOR UPDATE",[product.id,code,externalId]);
    if(duplicate)throw conflict('Conta vinculada à assinatura #'+duplicate.id);
    const now=BRASILIA_NOW_SQL;
    const result=await query(`INSERT INTO product_subscriptions
      (commercial_customer_id,product_id,product_plan_id,external_source,external_account_id,billing_source,status,monthly_price,starts_at,current_period_start,current_period_end,next_due_date,auto_block,first_cycle_prorata_enabled,metadata_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,${now},${now},?,?,0,0,?,${now},${now})`,
      [id,product.id,trial?null:d.planId,code,externalId,trial?'TRIAL':'PONTO_CERTO',trial?'TRIAL':'ACTIVE',trial?0:d.price,
       trial?end:d.due+' 23:59:59',trial?null:d.due,JSON.stringify(metadata)]);
    const subscriptionId=Number(result.insertId);
    if(!mv)await query(`INSERT INTO payhub_integration_mappings(payhub_company_id,commercial_customer_id,product_subscription_id,migration_status,created_at,updated_at) VALUES(?,?,?,'LINKED',${now},${now})`,[externalId,id,subscriptionId]);
    await conn.commit();
    return {id:subscriptionId,product:code,externalId,end,trial};
  }catch(e){await conn.rollback();throw e;}
  finally{try{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[lock]);}finally{conn.release();}}
}
