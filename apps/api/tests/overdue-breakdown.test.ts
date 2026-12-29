import test from 'node:test';
import assert from 'node:assert/strict';
import {overdueBreakdown} from '../src/services/overdue-breakdown.js';

const row={status:'OVERDUE',provider:'CORA',requested_payment_method:'HYBRID',due_date:'2026-12-24',amount:400,
  provider_payload_json:{total_amount:40000,total_paid:0,payment_terms:{due_date:'2026-12-24',fine:{date:'2026-12-28',amount:2800},interest:{rate:18}}}};
test('usa a data da multa, juros proporcionais e juros acumulados em centavos',()=>{
  assert.equal(overdueBreakdown(row,'2026-12-24'),null);
  assert.equal(overdueBreakdown(row,'2026-12-27')?.estimatedTotal,407.20);
  assert.equal(overdueBreakdown(row,'2026-12-28')?.estimatedTotal,437.60);
  assert.equal(overdueBreakdown({...row,provider_payload_json:JSON.stringify(row.provider_payload_json)},'2027-01-01')?.estimatedTotal,447.2);
});
test('preserva o nominal em baixas e omite estimativas sem dados suficientes',()=>{
  for (const status of ['PAID','CANCELED','DRAFT']) assert.equal(overdueBreakdown({...row,status},'2026-12-30'),null);
  for (const provider_payload_json of [null,'{','{}',{...row.provider_payload_json,total_paid:2}])
    assert.equal(overdueBreakdown({...row,provider_payload_json} ,'2026-12-30')?.estimatedTotal,null);
});
test('repete os encargos de um pagamento conciliado com nove dias de atraso',()=>{
  const invoice={...row.provider_payload_json,payment_terms:{due_date:'2026-11-24',fine:{date:'2026-11-25',amount:300},interest:{rate:6}}};
  const result=overdueBreakdown({...row,due_date:'2026-11-24',provider_payload_json:invoice},'2026-12-03');
  assert.equal(result?.estimatedTotal,410.20);
});
