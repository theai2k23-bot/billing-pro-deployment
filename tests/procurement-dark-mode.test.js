const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const test=require("node:test");

const root=path.join(__dirname,"..");

test("procurement pages use the shared dark theme and printable documents stay readable",()=>{
    const css=fs.readFileSync(path.join(root,"public","procurement.css"),"utf8");
    const purchasing=fs.readFileSync(path.join(root,"public","purchasing.html"),"utf8");
    const quotation=fs.readFileSync(path.join(root,"public","quotation-billing.html"),"utf8");
    const purchaseView=fs.readFileSync(path.join(root,"public","purchase-view.html"),"utf8");
    const quotationView=fs.readFileSync(path.join(root,"public","quotation-view.html"),"utf8");

    assert.match(purchasing,/procurement\.css/);
    assert.match(quotation,/procurement\.css/);
    assert.match(purchaseView,/dark-mode\.js/);
    assert.match(quotationView,/dark-mode\.js/);
    assert.match(css,/body\.dark-mode \.bp-module-card/);
    assert.match(css,/body\.dark-mode \.bp-summary-card/);
    assert.match(css,/body\.dark-mode \.bp-table-wrap table/);
    assert.match(css,/body\.dark-mode \.bp-status-paid/);
    assert.match(css,/body\.dark-mode \.bp-field input/);
    assert.match(css,/body\.dark-mode \.bp-history-toolbar select option/);
    assert.match(css,/body\.dark-mode input\[type="date"\]/);
    assert.match(css,/body\.dark-mode \.modal-content/);
    assert.match(css,/body\.dark-mode \.bp-table-wrap table tbody tr:hover/);
    assert.match(css,/body\.dark-mode \.bp-document/);
    assert.match(css,/@media print/);
    assert.match(quotationView,/body\.dark-mode \.invoice \.billfrom-table/);
    assert.match(quotationView,/body\.dark-mode \.invoice \.invoice-table th/);
    assert.match(quotationView,/body\.dark-mode \.invoice \.total-table \.grand-row/);
});

test("quotation view reuses the invoice document structure without GST",()=>{
    const invoice=fs.readFileSync(path.join(root,"public","invoice-view.html"),"utf8");
    const quotation=fs.readFileSync(path.join(root,"public","quotation-view.html"),"utf8");
    const script=fs.readFileSync(path.join(root,"public","quotation-view.js"),"utf8");

    assert.match(invoice,/class="invoice"/);
    assert.match(invoice,/class="invoice-table"/);
    assert.match(invoice,/total-table/);
    assert.match(invoice,/class="footer"/);

    assert.match(quotation,/class="invoice"/);
    assert.match(quotation,/class="invoice-table"/);
    assert.match(quotation,/total-table/);
    assert.match(quotation,/class="footer"/);
    assert.match(quotation,/QUOTATION/);
    assert.match(script,/Quotation No/);
    assert.doesNotMatch(quotation,/GST %|GST Amount|CGST|SGST/);
    assert.doesNotMatch(script,/GST|CGST|SGST/);
    assert.match(quotation,/@page\{size:A4;margin:0\}/);
});
