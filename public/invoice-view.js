loadCompanySettings();

async function loadCompanySettings(){

const response =
await fetch("/settings");

const settings =
await response.json();

if(settings.invoice_background){

document.getElementById(
"invoiceBackground"
).src =
"/uploads/" +
settings.invoice_background;

}

document.getElementById(
"companyName"
).innerHTML =
settings.company_name;

document.getElementById(
"watermarkText"
).innerHTML =
settings.company_name;

document.getElementById(
"companyGST"
).innerHTML =
"GSTIN : " +
settings.gst_number;

document.getElementById(
"companyPhone"
).innerHTML =
"Phone : " +
settings.phone;

if(document.getElementById("companyEmail")){

document.getElementById(
"companyEmail"
).innerHTML =
"Email : " +
settings.email;

}

if(document.getElementById("companyAddress")){

document.getElementById(
"companyAddress"
).innerHTML =
"Address : " +
settings.address;

}

document.getElementById(
"billFromEmail"
).innerHTML =
settings.email;

document.getElementById(
"billFromAddress"
).innerHTML =
settings.address;

document.getElementById(
"footerCompany"
).innerHTML =
settings.company_name +
" | Phone : " +
settings.phone;

document.getElementById(
"footerEmail"
).innerHTML =
"Email : " +
settings.email;

document.getElementById(
"footerAddress"
).innerHTML =
settings.address;

if(settings.logo){

document.getElementById(
"companyLogo"
).src =
"/uploads/" + settings.logo;

document.getElementById(
"companyLogo"
).style.display =
"block";

}

document.getElementById(
"billFromCompany"
).innerHTML =
settings.company_name;

}

const params =
new URLSearchParams(
window.location.search
);

const invoiceNo =
params.get("invoice");

const currencySymbol = "\u20B9";

let currentInvoiceData = null;
let editProducts = [];
let invoiceEditSavePending = false;

loadInvoice();

function goBack(){
const referrer = document.referrer;
const safeReferrer = referrer.startsWith(`${window.location.origin}/`)
? referrer
: "";

if(window.opener && !window.opener.closed && safeReferrer){
window.close();
return;
}

if(window.history.length > 1){
window.history.back();
return;
}

window.location.replace(safeReferrer || "/invoices.html");
}

function openReturnReceipt(returnNo){
window.open("/return-receipt.html?return=" + encodeURIComponent(returnNo), "_blank");
}

async function loadInvoice(allowAutoEdit=true){
const response =
await fetch(
"/invoices/full/" +
invoiceNo
);

const data =
await response.json();
if(!response.ok){
document.getElementById("invoiceArea").innerHTML =
"<div class='alert alert-danger'>Invoice could not be loaded.</div>";
return false;
}
currentInvoiceData = data;
if(localStorage.getItem("role") === "admin"){
document.getElementById("editInvoiceButton").classList.remove("d-none");
document.getElementById("returnInvoiceButton").classList.remove("d-none");
}
if(allowAutoEdit && new URLSearchParams(window.location.search).get("edit") === "1"){
openInvoiceEdit();
}

console.log(data);
console.log(data.items);

document.getElementById(
"paidAmount"
).innerHTML =
currencySymbol +
Number(
data.invoice.paid_amount || 0
).toFixed(2);

document.getElementById(
"invoiceNo"
).innerHTML =
"Invoice No : " +
data.invoice.invoice_no;

document.getElementById(
"invoiceDate"
).innerHTML =
"Date : " +
new Date(
data.invoice.created_at
).toLocaleDateString();

document.getElementById("customer").innerHTML =
data.invoice.customer_name;

document.getElementById("phone").innerHTML =
data.invoice.phone;

document.getElementById("email").innerHTML =
data.invoice.email;

document.getElementById("address").innerHTML =
data.invoice.address;

document.getElementById(
"staffName"
).innerHTML =
data.invoice.staff;

let html = "";

let subtotal = 0;

data.items.forEach((item,index)=>{
const quantity=Number(item.quantity||0);
const price=Number(item.price||0);
const gst=Number(item.gst||0);
const mode=Number(item.price_includes_gst||0)===1;
const lineTotal=mode
? price*quantity
: price*quantity*(1+gst/100);
const discount=Number(item.discount||0);
const taxable=mode&&gst>0
? Number((lineTotal/(1+gst/100)).toFixed(2))
: Number((price*quantity).toFixed(2));
const gstAmount=mode
? Number((lineTotal-taxable).toFixed(2))
: Number((taxable*gst/100).toFixed(2));
subtotal+=taxable;

html += `
<tr>
<td>${index + 1}</td>
<td>${item.product_name}</td>
<td>${item.quantity}</td>
<td>${currencySymbol}${(taxable/quantity).toFixed(2)}</td>
<td>${gst.toFixed(2)}%</td>
<td>${currencySymbol}${gstAmount.toFixed(2)}</td>
<td>${currencySymbol}${discount.toFixed(2)}</td>
<td>${currencySymbol}${Number(item.total).toFixed(2)}</td>
</tr>
`;

});

document.getElementById(
"productTable"
).innerHTML = html;

let gst =
Number(data.invoice.gst || 0);

let discount =
Number(data.invoice.discount || 0);

let grandTotal =
Number(data.invoice.total || 0);

let paidAmount =
Number(data.invoice.paid_amount || 0);

let balanceAmount =
Number(data.invoice.calculated_balance_amount || 0);

grandTotal =
Number(grandTotal.toFixed(2));

balanceAmount =
Number(balanceAmount.toFixed(2));

console.log("Paid:", paidAmount);
console.log("Balance:", balanceAmount);

document.getElementById(
"subtotal"
).innerHTML =
currencySymbol + subtotal.toFixed(2);

document.getElementById(
"gst"
).innerHTML =
currencySymbol + gst.toFixed(2);

document.getElementById(
"discount"
).innerHTML =
currencySymbol + discount.toFixed(2);

document.getElementById(
"grandTotal"
).innerHTML =
currencySymbol + grandTotal.toFixed(2);

document.getElementById(
"paidAmount"
).innerHTML =
currencySymbol + paidAmount.toFixed(2);

document.getElementById(
"balanceAmount"
).innerHTML =
currencySymbol + balanceAmount.toFixed(2);

const returns = Array.isArray(data.returns) ? data.returns : [];
const returnsSection = document.getElementById("invoiceReturnsSection");
if(returns.length>0){
returnsSection.classList.remove("d-none");
document.getElementById("invoiceReturnsTable").innerHTML =
returns.map(returnReceipt=>`
<tr>
<td>${escapeInvoiceEditHtml(returnReceipt.return_no)}</td>
<td>${new Date(returnReceipt.returned_at).toLocaleString()}</td>
<td>${escapeInvoiceEditHtml(returnReceipt.reason || "")}</td>
<td>${escapeInvoiceEditHtml(returnReceipt.refund_method)}</td>
<td>${currencySymbol}${Number(returnReceipt.return_amount || 0).toFixed(2)}</td>
<td><button type="button" class="btn btn-outline-primary btn-sm" onclick="openReturnReceipt('${escapeInvoiceEditHtml(returnReceipt.return_no)}')">View Receipt</button></td>
</tr>`).join("");
}

return true;
}

function escapeInvoiceEditHtml(value){
return String(value == null ? "" : value)
.replace(/&/g,"&amp;")
.replace(/</g,"&lt;")
.replace(/>/g,"&gt;")
.replace(/"/g,"&quot;");
}

function closeInvoiceEdit(){
const modal = document.getElementById("invoiceEditModal");
modal.classList.remove("show");
modal.setAttribute("aria-hidden","true");
document.body.style.overflow = "";
document.body.classList.remove("modal-open");
document.querySelectorAll(".modal-backdrop").forEach(backdrop=>backdrop.remove());
document.getElementById("saveInvoiceEditButton").disabled = false;
document.getElementById("saveInvoiceEditButton").textContent = "Save Changes";
document.getElementById("editInvoiceButton").focus();
if(typeof window.recoverBillingInputFocus === "function"){
window.recoverBillingInputFocus();
}
}

async function openInvoiceEdit(){
if(!currentInvoiceData || localStorage.getItem("role") !== "admin"){
return;
}

try{
const productsResponse = await fetch("/products");
if(!productsResponse.ok){
throw new Error("Products could not be loaded");
}
editProducts = await productsResponse.json();

document.getElementById("editCustomerName").value = currentInvoiceData.invoice.customer_name || "";
document.getElementById("editCustomerPhone").value = currentInvoiceData.invoice.phone || "";
document.getElementById("editCustomerEmail").value = currentInvoiceData.invoice.email || "";
document.getElementById("editCustomerAddress").value = currentInvoiceData.invoice.address || "";
document.getElementById("editStaff").value = currentInvoiceData.invoice.staff || "";
document.getElementById("editAdditionalPayment").value = "0";
document.getElementById("editAdditionalMethod").value = "Cash";

renderEditPaymentRows();
renderEditInvoiceItems();

const modal = document.getElementById("invoiceEditModal");
modal.classList.add("show");
modal.setAttribute("aria-hidden","false");
document.body.style.overflow = "hidden";
document.getElementById("editCustomerName").focus();
}
catch(error){
showInvoiceEditMessage(error.message || "The edit form could not be opened.", "error");
}
}

function renderEditPaymentRows(){
const rows = (currentInvoiceData.payments || []).map(payment=>{
const paymentDate = payment.paid_at
? new Date(payment.paid_at).toISOString().slice(0,16)
: "";
return `
<tr>
<td><input type="number" min="0" step="0.01" class="form-control edit-payment-amount"
data-payment-id="${payment.id}" value="${Number(payment.amount).toFixed(2)}"></td>
<td><select class="form-control edit-payment-method" data-payment-id="${payment.id}">
${["Legacy / Unspecified","Cash","UPI","Card","Bank Transfer","Cheque","Other"].map(method=>
`<option value="${method}" ${payment.method===method?"selected":""}>${method}</option>`).join("")}
</select></td>
<td><input type="datetime-local" class="form-control edit-payment-date"
data-payment-id="${payment.id}" value="${paymentDate}"></td>
</tr>`;
}).join("");
document.getElementById("editPaymentRows").innerHTML =
rows || '<tr><td colspan="3" class="text-muted">No legacy payment records.</td></tr>';
}

function productOptions(selectedId){
return editProducts.map(product=>{
const selected = Number(product.id) === Number(selectedId) ? "selected" : "";
return `<option value="${product.id}" ${selected}>${escapeInvoiceEditHtml(product.product_name)}</option>`;
}).join("");
}

function renderEditInvoiceItems(){
document.getElementById("editInvoiceItems").innerHTML =
currentInvoiceData.items.map((item,index)=>`
<tr data-edit-item="${index}">
<td><select class="form-control edit-item-product">${productOptions(item.product_id)}</select></td>
<td><input type="number" min="1" step="1" class="form-control edit-item-quantity" value="${Number(item.quantity)}"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-price" value="${Number(item.price_includes_gst||0)===1&&Number(item.gst||0)>0?Number((Number(item.price)/(1+Number(item.gst||0)/100)).toFixed(2)).toFixed(2):Number(item.price).toFixed(2)}"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-gst" value="${Number(item.gst || 0).toFixed(2)}"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-discount" value="${Number(item.discount || 0).toFixed(2)}"></td>
<input type="hidden" class="edit-item-price-mode" value="${Number(item.price_includes_gst||0)===1?"1":"0"}">
<td class="edit-item-total">₹0.00</td>
<td><button type="button" class="btn btn-danger btn-sm" onclick="this.closest('tr').remove()">Remove</button></td>
</tr>`).join("");

document.querySelectorAll("#editInvoiceItems tr").forEach(row=>{
row.querySelectorAll("input").forEach(input=>input.addEventListener("input",updateEditItemTotals));
row.querySelector(".edit-item-product").addEventListener("change",updateEditItemTotals);
});
updateEditItemTotals();
}

function addEditInvoiceItem(){
if(editProducts.length === 0){
showInvoiceEditMessage("No products are available.", "warning");
return;
}
const row = document.createElement("tr");
row.innerHTML = `
<td><select class="form-control edit-item-product">${productOptions(editProducts[0].id)}</select></td>
<td><input type="number" min="1" step="1" class="form-control edit-item-quantity" value="1"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-price" value="${Number(editProducts[0].price_includes_gst||0)===1&&Number(editProducts[0].gst||0)>0?Number((Number(editProducts[0].price||0)/(1+Number(editProducts[0].gst||0)/100)).toFixed(2)).toFixed(2):Number(editProducts[0].price||0).toFixed(2)}"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-gst" value="${Number(editProducts[0].gst || 0).toFixed(2)}"></td>
<td><input type="number" min="0" step="0.01" class="form-control edit-item-discount" value="0"></td>
<input type="hidden" class="edit-item-price-mode" value="${Number(editProducts[0].price_includes_gst||0)===1?"1":"0"}">
<td class="edit-item-total">₹0.00</td>
<td><button type="button" class="btn btn-danger btn-sm" onclick="this.closest('tr').remove()">Remove</button></td>`;
document.getElementById("editInvoiceItems").appendChild(row);
row.querySelectorAll("input").forEach(input=>input.addEventListener("input",updateEditItemTotals));
row.querySelector(".edit-item-product").addEventListener("change",()=>{
const product = editProducts.find(p=>Number(p.id)===Number(row.querySelector(".edit-item-product").value));
if(product){
row.querySelector(".edit-item-price").value = Number(product.price_includes_gst||0)===1&&Number(product.gst||0)>0
?Number((Number(product.price||0)/(1+Number(product.gst||0)/100)).toFixed(2)).toFixed(2)
:Number(product.price||0).toFixed(2);
row.querySelector(".edit-item-gst").value = Number(product.gst || 0).toFixed(2);
row.querySelector(".edit-item-price-mode").value = Number(product.price_includes_gst||0)===1?"1":"0";
row.querySelector(".edit-item-price-mode").value = Number(product.price_includes_gst||0)===1?"1":"0";
}
updateEditItemTotals();
});
updateEditItemTotals();
}

function updateEditItemTotals(){
let invoiceTotal = 0;
document.querySelectorAll("#editInvoiceItems tr").forEach(row=>{
const quantity = Number(row.querySelector(".edit-item-quantity").value);
const price = Number(row.querySelector(".edit-item-price").value);
const gst = Number(row.querySelector(".edit-item-gst").value);
const discount = Number(row.querySelector(".edit-item-discount").value);
const inclusive = row.querySelector(".edit-item-price-mode")?.value==="1";
const inclusivePrice=inclusive&&gst>0
?price*(1+gst/100)
:price;
const lineBeforeDiscount=inclusive
?inclusivePrice*quantity
:price*quantity*(1+gst/100);
const lineTotal = Number((lineBeforeDiscount-discount).toFixed(2));
row.querySelector(".edit-item-total").textContent = `₹${Number.isFinite(lineTotal)?lineTotal.toFixed(2):"0.00"}`;
if(Number.isFinite(lineTotal)) invoiceTotal += lineTotal;
});
}

function showInvoiceEditMessage(message,type){
const notificationType = type === "danger" ? "error" : type;
window.BillingNotifications.notify(notificationType,message);
}

async function saveInvoiceEdit(){
const button = document.getElementById("saveInvoiceEditButton");
if(button.disabled || invoiceEditSavePending){
return;
}

if(document.querySelectorAll("#editInvoiceItems tr").length===0){
showInvoiceEditMessage("Add at least one product.","error");
return;
}

const original = button.textContent;
invoiceEditSavePending=true;
button.textContent="Confirming...";
let saveSucceeded = false;
try{
const confirmed = await window.BillingNotifications.confirm(
`Save changes to invoice ${invoiceNo}? This preserves the invoice number and creation date.`,
{confirmText:"Save Changes"}
);
if(!confirmed){
return;
}

button.disabled=true;
button.textContent="Saving...";
const itemRows = Array.from(document.querySelectorAll("#editInvoiceItems tr"));
if(itemRows.length===0){
showInvoiceEditMessage("Add at least one product.","error");
return;
}

const items = itemRows.map(row=>({
product_id:Number(row.querySelector(".edit-item-product").value),
quantity:Number(row.querySelector(".edit-item-quantity").value),
price:(()=>{
 const actual=Number(row.querySelector(".edit-item-price").value);
 const gst=Number(row.querySelector(".edit-item-gst").value);
 const inclusive=row.querySelector(".edit-item-price-mode")?.value==="1";
 return inclusive&&gst>0?Number((actual*(1+gst/100)).toFixed(2)):actual;
})(),
gst:Number(row.querySelector(".edit-item-gst").value),
discount:Number(row.querySelector(".edit-item-discount").value),
price_includes_gst:row.querySelector(".edit-item-price-mode")?.value==="1"
}));

const payments = Array.from(document.querySelectorAll(".edit-payment-amount")).map(amountInput=>{
const id = amountInput.dataset.paymentId;
const methodInput = document.querySelector(`.edit-payment-method[data-payment-id="${id}"]`);
const dateInput = document.querySelector(`.edit-payment-date[data-payment-id="${id}"]`);
return {
id:Number(id),
amount:Number(amountInput.value),
method:methodInput.value,
paid_at:dateInput.value ? new Date(dateInput.value).toISOString() : null
};
});

const additional = Number(document.getElementById("editAdditionalPayment").value);
if(additional>0){
payments.push({
amount:additional,
method:document.getElementById("editAdditionalMethod").value,
paid_at:new Date().toISOString()
});
}

const response=await fetch(`/invoices/${encodeURIComponent(invoiceNo)}`,{
method:"PUT",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({
customer_name:document.getElementById("editCustomerName").value,
phone:document.getElementById("editCustomerPhone").value,
email:document.getElementById("editCustomerEmail").value,
address:document.getElementById("editCustomerAddress").value,
staff:document.getElementById("editStaff").value,
items,
payments
})
});
const result=await response.json();
if(!response.ok){
showInvoiceEditMessage(result.message || "Invoice could not be updated.","error");
return;
}
saveSucceeded = true;
document.getElementById("editAdditionalPayment").value = "0";
showInvoiceEditMessage("Invoice updated successfully.","success");
try{
const refreshed = await loadInvoice(false);
if(!refreshed){
throw new Error("Invoice saved, but updated details could not be loaded.");
}
closeInvoiceEdit();
}
catch(error){
showInvoiceEditMessage(
"Invoice was saved, but the updated details could not be refreshed. Close and reopen the invoice to review it.",
"warning"
);
}
}
catch(error){
console.error("Invoice update failed:",error);
showInvoiceEditMessage(
saveSucceeded
? "Invoice was saved, but the updated details could not be refreshed. Close and reopen the invoice to review it."
:"The invoice could not be updated. Your entered changes are still here.",
saveSucceeded ? "warning" : "error"
);
}
finally{
invoiceEditSavePending=false;
button.disabled=false;
button.textContent=original;
}
}

let returnFormData = null;

function closeReturnForm(){
const modal=document.getElementById("invoiceReturnModal");
modal.classList.remove("show");
modal.setAttribute("aria-hidden","true");
document.body.style.overflow="";
}

function showInvoiceReturnMessage(message,type){
const element=document.getElementById("invoiceReturnMessage");
element.className=`alert alert-${type}`;
element.textContent=message;
element.classList.remove("d-none");
}

async function openReturnForm(){
if(!currentInvoiceData || localStorage.getItem("role")!=="admin") return;
try{
const response=await fetch(`/invoices/${encodeURIComponent(invoiceNo)}/returns`);
const data=await response.json();
if(!response.ok) throw new Error(data.message || "Return data could not be loaded");
returnFormData=data;

document.getElementById("invoiceReturnReason").value="";
document.getElementById("invoiceReturnMethod").value="Cash";
document.getElementById("invoiceReturnItems").innerHTML=data.items.map(item=>{
const remaining=Number(item.quantity)-Number(item.returned_quantity||0);
return `<tr data-return-item="${item.id}">
<td>${escapeInvoiceEditHtml(item.product_name)}</td>
<td>${Number(item.quantity)}</td>
<td>${Number(item.returned_quantity||0)}</td>
<td>${remaining}</td>
<td><input type="number" min="0" max="${remaining}" step="1" value="0"
class="form-control return-quantity" data-item-id="${item.id}" ${remaining<=0?"disabled":""}></td>
</tr>`;
}).join("");

document.querySelectorAll(".return-quantity").forEach(input=>{
input.addEventListener("input",updateInvoiceReturnAmount);
});
updateInvoiceReturnAmount();
const modal=document.getElementById("invoiceReturnModal");
modal.classList.add("show");
modal.setAttribute("aria-hidden","false");
document.body.style.overflow="hidden";
}
catch(error){
showInvoiceReturnMessage(error.message,"danger");
}
}

function updateInvoiceReturnAmount(){
let amount=0;
document.querySelectorAll("#invoiceReturnItems tr").forEach(row=>{
const quantity=Number(row.querySelector(".return-quantity").value||0);
const itemId=Number(row.querySelector(".return-quantity").dataset.itemId);
const item=(returnFormData&&returnFormData.items||[]).find(value=>Number(value.id)==itemId);
if(item && quantity>0){
const gst=Number(item.gst||0);
const discount=Number(item.discount||0);
const lineDiscount=Number(item.quantity)>0 ? discount*quantity/Number(item.quantity) : 0;
const mode=Number(item.price_includes_gst||0)===1;
amount+=mode
?Number((Number(item.price)*quantity-lineDiscount).toFixed(2))
:Number((Number(item.price)*quantity*(1+gst/100)-lineDiscount).toFixed(2));
}
});
document.getElementById("invoiceReturnAmount").textContent=`₹${amount.toFixed(2)}`;
}

async function saveProductReturn(){
const items=Array.from(document.querySelectorAll(".return-quantity"))
.map(input=>({
invoice_item_id:Number(input.dataset.itemId),
quantity:Number(input.value||0)
}))
.filter(item=>item.quantity>0);
if(items.length===0){
showInvoiceReturnMessage("Enter at least one return quantity.","danger");
return;
}
const reason=document.getElementById("invoiceReturnReason").value.trim();
if(!reason){
showInvoiceReturnMessage("Enter a reason for the return.","danger");
return;
}
if(!confirm(`Process this product return for invoice ${invoiceNo}? The original invoice and creation date will remain unchanged.`)){
return;
}

const button=document.getElementById("saveInvoiceReturnButton");
const original=button.textContent;
button.disabled=true;
button.textContent="Processing...";
try{
const response=await fetch(`/invoices/${encodeURIComponent(invoiceNo)}/returns`,{
method:"POST",
headers:{ "Content-Type":"application/json"},
body:JSON.stringify({
items,
reason,
refund_method:document.getElementById("invoiceReturnMethod").value
})
});
const result=await response.json();
if(!response.ok){
showInvoiceReturnMessage(result.message||"Product return could not be processed.","danger");
return;
}
showInvoiceReturnMessage(`${result.message}. Return Receipt: ${result.return_no}. Amount: ₹${Number(result.return_amount).toFixed(2)}`,"success");
window.open("/return-receipt.html?return=" + encodeURIComponent(result.return_no), "_blank");
setTimeout(()=>window.location.reload(),900);
}
catch(error){
showInvoiceReturnMessage("The product return could not be saved. Your entries are still here.","danger");
}
finally{
button.disabled=false;
button.textContent=original;
}
}
function downloadPDF(){

const element =
document.getElementById("invoiceArea");

const options = {
margin: 0,
filename: "Invoice.pdf",
image: {
type: "jpeg",
quality: 0.98
},
html2canvas: {
scale: 2,
useCORS: true
},
jsPDF: {
unit: "mm",
format: "a4",
orientation: "portrait"
},
pagebreak: {
mode: ["avoid-all"]
}
};

html2pdf()
.set(options)
.from(element)
.save();

}

function printInvoice(){

window.print();

}

async function emailInvoice(){

const response =
await fetch(
"/invoices/email/" +
invoiceNo
);

const data =
await response.json();

alert(
data.message
);

}
