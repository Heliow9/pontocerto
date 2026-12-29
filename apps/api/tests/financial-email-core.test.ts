import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFinancialChargeEmailContent,resolveChargeRecipient} from '../src/services/financial-email-core.js';

const charge={payer_name:'Empresa <X>',payer_email:'financeiro@example.com',description:'Treinamento',amount:5,due_date:'2026-09-30',provider:'MERCADO_PAGO',requested_payment_method:'BOLETO',provider_payment_url:'https://pay.example/x',digitable_line:'123456',pix_copy_paste:null,pix_qr_code:null};

test('email financeiro inclui valor vencimento provider e artefatos sem HTML injetado',()=>{
  const out=buildFinancialChargeEmailContent(charge as any);
  assert.match(out.subject,/30\/09\/2026/);
  assert.match(out.text,/R\$\s*5,00/);
  assert.match(out.text,/Mercado Pago/);
  assert.match(out.text,/123456/);
  assert.doesNotMatch(out.html,/<X>/);
  assert.match(out.html,/Empresa &lt;X&gt;/);
});

test('destinatário padrão vem do snapshot e override manual prevalece',()=>{
  assert.equal(resolveChargeRecipient(charge as any),'financeiro@example.com');
  assert.equal(resolveChargeRecipient(charge as any,'cobranca@example.com'),'cobranca@example.com');
});

test('PayHub identifica o produto da licença e rastreia apenas envios novos',()=>{
 const link='https://example.org/api/mail/cobranca/'+'c'.repeat(64);
 const msg=buildFinancialChargeEmailContent({...charge,subscription_code:'PAYHUB',product_code:'PONTO_CERTO'},link);
 assert.match(msg.subject,/PayHub/);
 assert.match(msg.html,/>PayHub</);
 assert.doesNotMatch(msg.html+msg.text,/ponto certo|gestão de ponto/i);
 assert.ok(msg.html.includes(link+'/confirmar')&&msg.html.includes(link+'/abertura.gif'));
 assert.doesNotMatch(buildFinancialChargeEmailContent(charge).html,/abertura.gif/);
});
