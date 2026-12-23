import { existsSync, readFileSync } from 'node:fs';

// Original, unmodified DCT stream from Invoice_1015.pdf, image X14.
const originalLogo = 'data:image/jpeg;base64,' +
  readFileSync(new URL('../public/original-jm.jpg', import.meta.url)).toString('base64');

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function amount(paise = 0) {
  const n = BigInt(paise ?? 0);
  const absolute = n < 0n ? -n : n;
  return (n < 0n ? '-' : '') + (absolute / 100n).toLocaleString('en-IN') + '.' +
    String(absolute % 100n).padStart(2, '0');
}

function invoiceDate(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric'
  }).format(new Date(date));
}

function taxInfo(invoice, settings) {
  const mode = String(invoice.taxMode ?? '').toLowerCase();
  const taxable = Boolean(settings.gstin && mode && mode !== 'none');
  if (!taxable) return { title: 'INVOICE', column: 'TAX', components: [] };
  const tax = BigInt(invoice.tax || 0);
  if (mode === 'igst' || mode === 'interstate') {
    return { title: 'TAX INVOICE', column: 'IGST', components: [['IGST', tax]] };
  }
  const cgst = BigInt(invoice.cgst ?? tax / 2n);
  return { title: 'TAX INVOICE', column: 'GST', components: [['CGST', cgst], ['SGST', invoice.sgst ?? tax - cgst]] };
}

function safeLogo(value) {
  // Only inline raster images reach Chromium. Never resolve owner input as a URL or file.
  return typeof value === 'string' && value.length < 4_200_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i.test(value) ? value : originalLogo;
}

function itemTable(items, tax) {
  const body = items.map(item => `<tr>
    <td class="description"><strong>${escape(item.description)}</strong>${item.details ? `<small>${escape(item.details)}</small>` : ''}</td>
    <td>${amount(item.unitPrice)}</td><td>${escape(item.quantity)}</td>
    <td>${amount(item.discount)}</td><td>${amount(item.tax)}</td><td>${amount(item.total)}</td></tr>`).join('');
  return `<table class="items"><colgroup><col class="desc"><col class="price"><col class="qty"><col class="discount"><col class="tax"><col class="total"></colgroup>
    <thead><tr><th>DESCRIPTION</th><th>PRICE</th><th>QTY</th><th>DISCOUNT</th><th>${tax.column}</th><th>AMOUNT</th></tr></thead>
    <tbody>${body}</tbody></table>`;
}

function receiptItems(items) {
  return `<section class="receipt-items">${items.map(item => `<div class="receipt-row">
    <strong>${escape(item.description)}</strong>${item.details ? `<small>${escape(item.details)}</small>` : ''}
    <div class="pair"><span>${escape(item.quantity)} × ${amount(item.unitPrice)}</span><b>${amount(item.total)}</b></div>
    ${item.discount ? `<small>Discount ₹${amount(item.discount)}</small>` : ''}
    ${item.tax ? `<small>Tax ₹${amount(item.tax)}</small>` : ''}</div>`).join('')}</section>`;
}

function summary(invoice, tax, thermal) {
  const total = BigInt(invoice.total || 0);
  const taxable = total - BigInt(invoice.tax || 0);
  let basis = '';
  if (!thermal && tax.components.length) {
    const bands = new Map();
    for (const item of invoice.items || []) {
      const rate = Number.isInteger(item.rateBps) ? amount(item.rateBps).replace(/\.00$/, '') + '%' : '—';
      const band = bands.get(rate) || {base:0n, tax:0n};
      const lineTax = BigInt(item.tax || 0);
      band.base += BigInt(item.total || 0) - lineTax;
      band.tax += lineTax;
      bands.set(rate, band);
    }
    basis = `<table class="basis"><thead><tr><th>${tax.column} rate</th><th>Basis</th><th>${tax.column}</th></tr></thead>
      <tbody>${[...bands].map(([rate, band]) => `<tr><td>${rate}</td><td>${amount(band.base)}</td><td>${amount(band.tax)}</td></tr>`).join('')}</tbody></table>`;
  }
  const rows = [['Subtotal', invoice.subtotal], ['Discount', invoice.discount], ['Net amount', taxable], ...tax.components];
  return `<section class="summary">${basis}<dl class="totals">${rows.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${amount(value)}</dd></div>`).join('')}
    <div class="grand"><dt>TOTAL DUE (INR)</dt><dd>${amount(total)}</dd></div></dl></section>`;
}

const baseStyles = `
  *,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0;color:#000;background:white}
  body{font:8pt/1.35 Tahoma,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  h1,h2,h3,p,dl,dd,table{margin:0}p,small,.description,.shop,.payment,footer{overflow-wrap:anywhere}
  h1{font-size:16pt;line-height:1.18;border-bottom:1px solid #9199ab}
  h2{font-size:14pt;line-height:1.2;margin:2pt 0}h3{font-size:9.5pt}
  header{display:grid;grid-template-columns:1fr 33%;min-height:48mm;align-items:start}
  .logo{width:56.9mm;height:56.9mm;object-fit:contain;margin-top:-6.3mm}
  .shop p,.customer p{white-space:pre-line}.shop p{margin:2pt 0 4pt}
  .date{border-top:1px solid #9199ab;padding-top:2pt}
  .customer{min-height:51mm;padding:0 0 4mm}.customer h2{margin:0 0 4mm}
  .items,.basis{width:100%;border-collapse:collapse;table-layout:fixed}
  td,th{text-align:right;vertical-align:top;overflow-wrap:anywhere}
  .items th{font-size:8pt;vertical-align:bottom;border-bottom:1px solid #9199ab;padding:0 1mm 1mm}
  .items th:first-child,.items td:first-child{text-align:left;padding-left:0}
  .items td{padding:1mm;line-height:1.4}.items th:last-child,.items td:last-child{padding-right:0}
  .items tbody tr:last-child td{border-bottom:1px solid black}.items thead{display:table-header-group}
  .desc{width:47%}.price{width:13%}.qty{width:5%}.discount{width:12%}.tax{width:10%}.total{width:13%}
  .description strong{font-weight:normal}.description strong,.receipt-row>strong{white-space:pre-line}
  small{display:block;white-space:pre-line;font-size:7.8pt;line-height:1.35}
  tr,.summary,.payment,.receipt-row,.shop{break-inside:avoid}
  .summary{display:flex;align-items:flex-start;justify-content:space-between;gap:4%;padding-top:1mm}
  .basis{width:44%}.totals{width:49%;margin-left:auto}.totals div,.pair{display:flex;justify-content:space-between;gap:2mm}
  .totals dd{text-align:right}.grand{border-top:1px solid #9199ab;font-weight:bold;padding-top:1pt}
  .payment{width:65%;margin:3mm 1.5% 0 auto;padding:4mm 0 0;border-top:1.8mm solid #fff2a8}
  .payment h3{padding-left:2mm;margin-bottom:3mm}.payment p{white-space:pre-line}
  .status{font-weight:bold;text-transform:uppercase}
  footer{display:flex;justify-content:space-between;gap:4mm;color:#8991a0;margin:12mm 3mm 0 0;font-weight:bold}
  .paper{width:210mm;margin:auto;padding:4.5mm 2mm 10mm 5.6mm}.body-block{min-height:211mm}
  @media print{.paper{width:auto;padding:0}.body-block{min-height:211mm}}
`;

const receiptStyles = `
  body{font-size:10pt}.paper{width:80mm;padding:3mm}.body-block{min-height:0}
  header{display:block;text-align:center;min-height:0}.logo{width:26mm;height:26mm;margin:0}
  h1{font-size:13pt}h2{font-size:12pt}.date{margin-top:2mm}.customer{min-height:0;padding:3mm 0}
  .customer h2{margin:0}.receipt-row{border-top:1px dashed #666;padding:2mm 0}.receipt-row small{font-size:9pt}
  .summary{border-top:1px dashed #333;padding-top:3mm}.totals{width:100%}
  .payment{width:100%;margin:4mm 0 0;padding:2mm 0;border-top:1px solid black}.payment h3{padding:0;margin:0 0 2mm}
  footer{margin:4mm 0 0;color:black}.grand{margin-top:1mm}.pair{margin-top:1mm}
  @media print{.paper{width:auto;padding:0}.body-block{min-height:0}}
`;

export function invoiceHtml(invoice, settings, format = 'a4') {
  const thermal = ['80mm', 'thermal'].includes(String(format).toLowerCase());
  const tax = taxInfo(invoice, settings);
  const phone = [settings.phone, settings.phone2].filter(Boolean).join('/');
  const customer = invoice.customer || {};
  const status = String(invoice.status || '').toLowerCase();
  const pageStyle = thermal ? '@page{size:80mm 297mm;margin:3mm}' :
    '@page{size:A4 portrait;margin:4.5mm 2mm 10mm 5.6mm;@top-right{content:"Page " counter(page) " of " counter(pages);width:33%;text-align:left;vertical-align:bottom;font:7pt Tahoma,Arial,sans-serif}}';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>${escape(invoice.number || 'Invoice preview')}</title><style>${baseStyles}${thermal ? receiptStyles : ''}${pageStyle}</style></head>
    <body><main class="paper"><div class="body-block"><header><img class="logo" src="${safeLogo(settings.logo)}" alt="Shop logo">
    <div class="shop"><h1>${tax.title}</h1><h2>${escape(settings.name)}</h2><p>${escape(settings.address)}</p><p>${escape(phone)}</p>
    ${settings.gstin ? `<p>GSTIN ${escape(settings.gstin)}</p>` : ''}<div class="date">Invoice date<br>${escape(invoiceDate(invoice.date))}</div>
    ${['cancelled','canceled','draft'].includes(status) ? `<p class="status">${escape(status)}</p>` : ''}</div></header>
    <section class="customer"><h2>${escape(customer.name || 'Walk-in customer')}</h2><p>${escape(customer.address)}</p><p>${escape(customer.phone)}</p></section>
    ${thermal ? receiptItems(invoice.items || []) : itemTable(invoice.items || [],tax)}
    ${summary(invoice,tax,thermal)}</div>
    <section class="payment"><h3>PAYMENT INFORMATION</h3>
    <p>Invoice number &nbsp; ${escape(invoice.number || 'Draft')}</p>
    <p>Amount received (INR) &nbsp; ${amount(invoice.paid)}</p><p>Balance due (INR) &nbsp; ${amount(invoice.balance)}</p>
    ${[settings.paymentInfo,settings.upi && 'UPI ' + settings.upi,settings.bank].filter(Boolean).map(s => `<p>${escape(s)}</p>`).join('')}</section>
    <footer><span>${escape(settings.footer || 'JM MOBILE')}</span><span>${escape(settings.phone2 || settings.phone)}</span></footer></main></body></html>`;
}

export async function invoicePdf(invoice, settings, format = 'a4') {
  if (process.env.JM_HOSTED === '1') return hostedPdf(invoice, settings, format);
  const { chromium } = await import('playwright');
  const windowsChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' && existsSync(windowsChrome) ? windowsChrome : undefined);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    // The document CSP denies scripts. Keep Chromium's execution context available
    // for Playwright's own DOM measurements (including short thermal receipts).
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.setContent(invoiceHtml(invoice, settings, format), { waitUntil: 'load' });
    if (['80mm','thermal'].includes(String(format).toLowerCase())) {
      // Size a short roll to its content. Longer receipts continue onto 297 mm segments.
      await page.emulateMedia({ media: 'screen' });
      const height = await page.evaluate(() => Math.ceil(document.querySelector('main').getBoundingClientRect().height * 25.4 / 96));
      await page.addStyleTag({ content: `@page{size:80mm ${Math.min(297, Math.max(30, height + 2))}mm;margin:3mm}` });
    }
    await page.emulateMedia({ media: 'print' });
    return await page.pdf({ printBackground: true, preferCSSPageSize: true, tagged: true });
  } finally { await browser.close(); }
}

// Keep PDF rendering in the app process on memory-limited hosts.
async function hostedPdf(invoice, settings, format) {
  const {default:PDFDocument} = await import('pdfkit');
  const {once} = await import('node:events');
  const thermal = ['80mm','thermal'].includes(format);
  const page = thermal ? [226.77, 650] : 'A4';
  const margin = thermal ? 12 : 20;
  const doc = new PDFDocument({size:page, margin, bufferPages:true, info:{Title:String(invoice.number || 'Invoice')}});
  const buffers = [];
  doc.on('data', chunk => buffers.push(chunk));
  const complete = once(doc, 'end');
  const right = doc.page.width - margin;
  const width = right - margin;
  const tax = taxInfo(invoice,settings);
  const client = invoice.customer || {};
  const font = (size,bold=false) => doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor('#151515');
  const text = (value,x,y,space,opts={}) => doc.text(String(value??''),x,y,{width:space,...opts});
  const rule = (y,x=margin,colour='#929aaa') => doc.lineWidth(.55).strokeColor(colour).moveTo(x,y).lineTo(right,y).stroke();
  const room = (y,need) => y+need <= doc.page.height-margin-22;
  const cols = [0,.44,.575,.645,.76,.865,1].map(r=>margin+width*r);
  const header = () => {
    font(8,true);
    ['DESCRIPTION','PRICE','QTY','DISCOUNT',tax.column,'AMOUNT'].forEach((label,i)=>
      text(label,cols[i],y,cols[i+1]-cols[i]-3,{align:i?'right':'left'}));
    rule(y+12); y+=19;
  };
  const logo = Buffer.from(safeLogo(settings.logo).split(',')[1],'base64');
  const shopX = thermal ? margin : margin + Math.round(width*.66);
  const shopWidth = right - shopX;
  let y = margin;
  try {doc.image(logo,thermal?right-53:margin,y,{fit:thermal?[53,53]:[138,138]});}
  catch {doc.image(Buffer.from(originalLogo.split(',')[1],'base64'),margin,y,{width:65});}
  if(thermal)y+=60;
  font(thermal?14:16,true);text(tax.title,shopX,y,shopWidth);y=doc.y+2;rule(y,shopX);
  font(thermal?11:13,true);text(settings.name,shopX,y+4,shopWidth);
  font(8);text([settings.address,[settings.phone,settings.phone2].filter(Boolean).join(' / '),settings.gstin&&'GSTIN '+settings.gstin,
    'Invoice date '+invoiceDate(invoice.date),invoice.status==='cancelled'?'CANCELLED':''].filter(Boolean).join('\n'),shopX,doc.y+4,shopWidth);
  y=thermal?doc.y+12:Math.max(doc.y+14,148);
  font(11,true);text(client.name||'Walk-in customer',margin,y,width);
  font(8);text([client.address,client.phone].filter(Boolean).join('\n'),margin,doc.y+3,width);
  y=thermal?doc.y+12:Math.max(doc.y+20,272);
  if(!thermal)header();
  for(const item of invoice.items||[]){
    const description=[item.description,item.details].filter(Boolean).join('\n');
    const available = thermal?width:cols[1]-margin-5;
    font(8);
    const height=doc.heightOfString(description,{width:available})+ (thermal?23:8);
    if(!room(y,height)){doc.addPage();y=margin;if(!thermal)header();}
    text(description,margin,y,available);
    if(thermal)text(item.quantity+' × '+amount(item.unitPrice)+'   Total '+amount(item.total),margin,doc.y+2,width);
    else [amount(item.unitPrice),item.quantity,amount(item.discount),amount(item.tax),amount(item.total)].forEach((value,i)=>
      text(value,cols[i+1],y,cols[i+2]-cols[i+1]-3,{align:'right'}));
    y+=height;
    if(thermal)rule(y-2);
  }
  const rows=[['Subtotal',invoice.subtotal],['Discount',invoice.discount],['Net amount',BigInt(invoice.total||0)-BigInt(invoice.tax||0)],
    ...tax.components,['TOTAL DUE (INR)',invoice.total]];
  const paymentLines = ['Invoice number   '+String(invoice.number||'Draft'),'Amount received (INR)   '+amount(invoice.paid),
    'Balance due (INR)   '+amount(invoice.balance),settings.paymentInfo,settings.upi&&'UPI '+settings.upi,settings.bank].filter(Boolean).join('\n');
  font(8);
  const totalX=thermal?margin:margin+width*.52;
  const paymentX=thermal?margin:margin+width*.34;
  const paymentNeed=doc.heightOfString(paymentLines,{width:right-paymentX})+36;
  if(!room(y,rows.length*13+8)){doc.addPage();y=margin;}
  rule(y);y+=7;
  for(const [label,value] of rows){
    font(8,label.startsWith('TOTAL'));
    text(label,totalX,y,(right-totalX)*.58);
    text(amount(value),totalX+(right-totalX)*.58,y,(right-totalX)*.42,{align:'right'});y+=13;
  }
  if(!room(y,paymentNeed)){doc.addPage();y=margin;}
  if(!thermal&&doc.bufferedPageRange().count===1&&room(628,paymentNeed))y=Math.max(y,628);
  doc.rect(paymentX,y,right-paymentX,thermal?1:4).fill('#fff2a8');
  font(9,true);text('PAYMENT INFORMATION',paymentX,y+13,right-paymentX);
  font(8);text(paymentLines,paymentX,doc.y+6,right-paymentX);
  const range=doc.bufferedPageRange();
  for(let index=range.start;index<range.start+range.count;index++){
    doc.switchToPage(index);
    font(7,true);
    const footer=(settings.footer||'JM MOBILE')+'    '+(settings.phone2||settings.phone||'');
    text(footer,margin,doc.page.height-margin-13,width*.74,{lineBreak:false});
    text((index+1)+' / '+range.count,right-45,doc.page.height-margin-13,45,{align:'right',lineBreak:false});
  }
  doc.end();
  await complete;
  return Buffer.concat(buffers);
}
