type ChargesRow = {
  provider:string;
  status:string;
  requested_payment_method:string;
  due_date:string;
  amount:number;
  provider_payload_json:unknown;
};

function parseInvoice(raw:unknown) {
  try {
    const payload=typeof raw==='string'?JSON.parse(raw):raw as any;
    return payload?.data??payload;
  } catch { return null; }
}

function cents(value:unknown) {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
}

// O banco informa a multa em centavos e a taxa de juros em percentual mensal.
export function overdueBreakdown(row:ChargesRow, today:string) {
  if (!['OPEN','OVERDUE'].includes(row.status) || !['BOLETO','HYBRID'].includes(row.requested_payment_method)) return null;
  const due=String(row.due_date).slice(0,10);
  const days=(Date.parse(today)-Date.parse(due))/86400000;
  if (!Number.isInteger(days)||days<1) return null;
  const unavailable={days,estimatedTotal:null};
  if (row.provider!=='CORA') return unavailable;
  const invoice=parseInvoice(row.provider_payload_json);
  const terms=invoice?.payment_terms;
  const principal=Math.round(Number(row.amount)*100);
  if (!terms || typeof terms!=='object' || terms.due_date!==due || !cents(principal) || invoice.total_amount!==principal ||
      invoice.total_paid!==0 || !('interest' in terms) || !('fine' in terms)) return unavailable;
  const rate=terms.interest==null?0:terms.interest.rate;
  const fine=terms.fine;
  if (typeof rate!=='number'|| !Number.isFinite(rate) || rate<0 || rate>100 ||
      (fine!=null && (!/^\d{4}-\d{2}-\d{2}$/.test(fine.date) || !cents(fine.amount) || fine.rate))) return unavailable;
  const fineCents=fine && today>=fine.date ? fine.amount : 0;
  const interestCents=Math.round(principal*Math.round(rate*100)*days/300000);
  return {days,asOf:today,monthlyRate:rate,fine:fineCents/100,interest:interestCents/100,
    estimatedTotal:(principal+fineCents+interestCents)/100};
}