import {assignLicense,customerLicenses,licenseSchema,payhubOptions} from '../services/saas-license.service.js';
import {Router} from 'express';import {z} from 'zod';import {safe} from './saas-commercial.routes.js';import {createCommercialCustomer,getCommercialCustomer,listCommercialCustomers,updateCommercialCustomer} from '../services/commercial-customer.service.js';import {writeAudit} from '../utils/audit.js';
export const commercialCustomersRouter=Router();const id=(v:unknown)=>z.coerce.number().int().positive().parse(v);
const schema=z.object({legalName:z.string().trim().min(2).max(190),tradeName:z.string().trim().max(190).optional().nullable(),personType:z.enum(['PF','PJ']).optional(),document:z.string().max(30).optional().nullable(),email:z.string().email().optional().nullable().or(z.literal('')),phone:z.string().max(30).optional().nullable(),financialContactName:z.string().max(190).optional().nullable(),financialContactDocument:z.string().max(30).optional().nullable(),financialContactEmail:z.string().email().optional().nullable().or(z.literal('')),financialContactPhone:z.string().max(30).optional().nullable(),zipCode:z.string().max(12).optional().nullable(),street:z.string().max(190).optional().nullable(),number:z.string().max(30).optional().nullable(),complement:z.string().max(120).optional().nullable(),district:z.string().max(120).optional().nullable(),city:z.string().max(120).optional().nullable(),state:z.string().max(2).optional().nullable(),status:z.enum(['ACTIVE','INACTIVE']).optional()});
commercialCustomersRouter.get('/',safe(async(req,res)=>res.json(await listCommercialCustomers({q:String(req.query.q||'').trim()||undefined,status:String(req.query.status||'').trim()||undefined,productCode:String(req.query.productCode||'').trim()||undefined}))));
commercialCustomersRouter.get('/:id(\\d+)',safe(async(req,res)=>res.json(await getCommercialCustomer(id(req.params.id)))));
commercialCustomersRouter.post('/',safe(async(req,res)=>{const d=schema.parse(req.body);const out=await createCommercialCustomer(d as any);await writeAudit(req,'CREATE','commercial_customer',out.id,undefined,out);res.status(201).json(out);}));
commercialCustomersRouter.put('/:id(\\d+)',safe(async(req,res)=>{const key=id(req.params.id);const before=await getCommercialCustomer(key);const out=await updateCommercialCustomer(key,schema.parse(req.body) as any);await writeAudit(req,'UPDATE','commercial_customer',key,before,out);res.json(out);}));

commercialCustomersRouter.get('/payhub-companies',safe(async(_req,res)=>res.json(await payhubOptions())));
commercialCustomersRouter.get('/:id/licenses',safe(async(req,res)=>res.json(await customerLicenses(id(req.params.id)))));
commercialCustomersRouter.post('/:id/licenses',safe(async(req,res)=>{
  const data=licenseSchema.parse(req.body);
  const result=await assignLicense(id(req.params.id),data);
  await writeAudit(req,'CREATE','product_subscription',result.id,undefined,result);
  res.status(201).json(result);
}));
