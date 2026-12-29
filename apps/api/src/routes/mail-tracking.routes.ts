import { Router } from "express";
import { pool } from "../db/pool.js";
import { trackingHash } from "../services/commercial-email.service.js";

export const mailTrackingRouter=Router();
const pixel=Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==","base64");

mailTrackingRouter.get("/open/:token.gif",async(req,res)=>{
  res.setHeader("Content-Type","image/gif");
  res.setHeader("Cache-Control","private, no-cache, no-store, must-revalidate, max-age=0");
  res.setHeader("Pragma","no-cache");
  try{
    const token=String(req.params.token||"");
    if(/^[a-f0-9]{64}$/i.test(token))await pool.query("UPDATE commercial_email_deliveries SET first_opened_at=COALESCE(first_opened_at,NOW()),last_opened_at=NOW(),open_count=open_count+1 WHERE tracking_token_hash=? AND sent_at IS NOT NULL",[trackingHash(token)]);
  }catch(error){console.warn("Falha ao registrar abertura de e-mail",error instanceof Error?error.message:"erro desconhecido");}
  res.status(200).send(pixel);
});

import {BRASILIA_NOW_SQL} from '../utils/db-time.js';

mailTrackingRouter.get('/cobranca/:token/abertura.gif',async(req,res)=>{
  const token=req.params.token;
  res.set('Cache-Control','private, no-store').type('gif');
  try{
    if(req.method==='GET'&&/^[a-f0-9]{64}$/.test(token)){
      await pool.query(`UPDATE financial_charge_deliveries SET opened_at=COALESCE(opened_at,${BRASILIA_NOW_SQL})
        WHERE receipt_hash=? AND status IN ('SENT','PENDING') AND opened_at IS NULL`,[trackingHash(token)]);
    }
  }catch{console.warn('Falha ao registrar abertura de cobrança.');}
  res.send(pixel);
});

mailTrackingRouter.all('/cobranca/:token/confirmar',async(req,res,next)=>{
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"});
  if(!/^[a-f0-9]{64}$/.test(req.params.token)||!['GET','POST'].includes(req.method))return res.sendStatus(404);
  const hash=trackingHash(req.params.token);
  try{
    const [rows]=await pool.query<any[]>("SELECT id,confirmed_at FROM financial_charge_deliveries WHERE receipt_hash=? AND status='SENT'",[hash]);
    if(!rows.length)return res.status(404).send('Confirmação indisponível.');
    if(req.method==='POST'){
      await pool.query(`UPDATE financial_charge_deliveries SET confirmed_at=${BRASILIA_NOW_SQL} WHERE receipt_hash=? AND confirmed_at IS NULL AND status='SENT'`,[hash]);
    }
    const confirmed=rows[0].confirmed_at||req.method==='POST';
    res.type('html').send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Leitura da cobrança</title><main style="font:17px system-ui;color:#15314a;max-width:440px;margin:12vh auto;padding:24px"><h1>${confirmed?'Leitura confirmada':'Recebeu a cobrança?'}</h1><p>Esta confirmação registra somente a leitura da mensagem. O pagamento é feito separadamente.</p>${confirmed?'Obrigado. Você pode fechar esta página.':'<form method="post"><button style="border:0;border-radius:9px;padding:14px 20px;color:white;background:#086e78;font:inherit">Confirmar leitura</button></form>'}</main></html>`);
  }catch(e){next(e);}
});
