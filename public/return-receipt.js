const currencySymbol="₹";
const params=new URLSearchParams(window.location.search);
const returnNo=params.get("return");

function escapeReceiptHtml(value){
return String(value == null ? "" : value)
.replace(/&/g,"&amp;")
.replace(/</g,"&lt;")
.replace(/>/g,"&gt;")
.replace(/"/g,"&quot;");
}

async function loadReturnReceipt(){
if(!returnNo){
showReceiptMessage("Return reference is missing.","danger");
return;
}
try{
const [billResponse,settingsResponse] = await Promise.all([
fetch("/invoices/return-bill/" + encodeURIComponent(returnNo)),
fetch("/settings")
]);
if(!billResponse.ok){
const error = await billResponse.json().catch(()=>({message:"Return bill could not be loaded"}));
throw new Error(error.message);
}
const bill=await billResponse.json();
const settings=settingsResponse.ok ? await settingsResponse.json() : {};

const receipt=bill.return_receipt;
document.getElementById("returnCompanyName").textContent=settings.company_name || "Billing Pro";
document.getElementById("returnCompanyAddress").textContent=settings.address || "";
document.getElementById("returnCompanyContact").textContent=
(settings.phone ? "Phone: "+settings.phone : "") +
(settings.email ? "  |  Email: "+settings.email : "");
document.getElementById("returnCompanyGST").textContent=settings.gst_number ? "GSTIN: "+settings.gst_number : "";

document.getElementById("returnReference").textContent=receipt.return_no;
document.getElementById("originalInvoice").textContent=receipt.invoice_no;
document.getElementById("returnCustomerName").textContent=receipt.customer_name || "";
document.getElementById("returnCustomerPhone").textContent=receipt.phone || "";
document.getElementById("returnCustomerEmail").textContent=receipt.email || "";
document.getElementById("returnCustomerAddress").textContent=receipt.address || "";
document.getElementById("returnDate").textContent=new Date(receipt.returned_at).toLocaleString();
document.getElementById("returnStaff").textContent=receipt.staff || receipt.created_by || "";
document.getElementById("returnReason").textContent=receipt.reason || "-";
document.getElementById("returnDocumentStatus").textContent="Separate Return Document";

let subtotal=0;
let gstAdjustment=0;
let discountAdjustment=0;
document.getElementById("returnProducts").innerHTML=bill.items.map(item=>{
const originalQuantity=Number(item.original_quantity || 0);
const quantity=Number(item.quantity || 0);
const unitPrice=Number(item.unit_price || item.price || 0);
const gstRate=Number(item.gst || 0);
const discount=Number(item.discount || 0);
const lineSubtotal=unitPrice*quantity;
const lineGST=lineSubtotal*gstRate/100;
subtotal+=lineSubtotal;
gstAdjustment+=lineGST;
discountAdjustment+=discount;
return `<tr>
<td>${escapeReceiptHtml(item.original_product_name || item.product_name)}</td>
<td>${originalQuantity}</td>
<td>${quantity}</td>
<td>${currencySymbol}${unitPrice.toFixed(2)}</td>
<td>${currencySymbol}${Number(item.return_amount || lineSubtotal+lineGST-discount).toFixed(2)}</td>
</tr>`;
}).join("");

const total=Number(receipt.return_amount || 0);
document.getElementById("returnSubtotal").textContent=currencySymbol+subtotal.toFixed(2);
document.getElementById("returnGST").textContent=currencySymbol+gstAdjustment.toFixed(2);
document.getElementById("returnDiscount").textContent=currencySymbol+discountAdjustment.toFixed(2);
document.getElementById("returnTotal").textContent=currencySymbol+total.toFixed(2);

const methodBox=document.getElementById("returnMethodBox");
const methodTitle=document.getElementById("returnMethodTitle");
const methodText=document.getElementById("returnMethodText");
if(receipt.refund_method==="Cash"){
methodTitle.textContent="Cash Refund";
methodText.textContent=`Cash refund of ${currencySymbol}${total.toFixed(2)} was recorded as a refund.`;
methodBox.classList.remove("pending-box");
}
else if(receipt.refund_method==="Customer Balance"){
methodTitle.textContent="Adjusted Against Customer Balance";
methodText.textContent=`Customer credit of ${currencySymbol}${total.toFixed(2)} was created and applied to outstanding invoices where available.`;
methodBox.classList.remove("pending-box");
}
else{
methodTitle.textContent="Pending / Credit Note";
methodText.textContent=`Pending credit note amount: ${currencySymbol}${total.toFixed(2)}. Refund is pending and not marked as completed.`;
methodBox.classList.add("pending-box");
}
}
catch(error){
showReceiptMessage(error.message || "Return bill could not be loaded.","danger");
}
}

function showReceiptMessage(message,type){
const element=document.getElementById("returnMessage");
element.className=`alert alert-${type}`;
element.textContent=message;
}

function goBackToHistory(){
if(window.history.length>1){
window.location.href="/invoices.html";
}
else{
window.location.replace("/invoices.html");
}
}

function printReturnBill(){
window.print();
}

function downloadReturnBillPDF(){
const element=document.getElementById("returnBillArea");
const reference=document.getElementById("returnReference").textContent || "Return-Bill";
html2pdf()
.set({
margin:0,
filename:reference+".pdf",
image:{type:"jpeg",quality:.98},
html2canvas:{scale:2,useCORS:true},
jsPDF:{unit:"mm",format:"a4",orientation:"portrait"}
})
.from(element)
.save();
}

loadReturnReceipt();
