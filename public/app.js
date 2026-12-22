let latestInvoiceHTML = "";
let products = [];
let customers = [];
let customerLoadError = false;
let activeCustomerSuggestion = -1;

let invoicePrefix = "INV";

document.addEventListener("DOMContentLoaded", ()=>{
loadProducts();
loadSettings();
loadStaff();
loadCustomers();

const customerInput = document.getElementById("customer");
const customerSearch = document.getElementById("customerSearch");
const customerSuggestions = document.getElementById("customerSuggestions");

customerInput.addEventListener("input", searchCustomers);
customerInput.addEventListener("keydown", handleCustomerKeydown);
customerSearch.addEventListener("mousedown", event=>{
if(event.target.closest(".customer-suggestion")){
event.preventDefault();
}
});
customerSuggestions.addEventListener("click", event=>{
const suggestion = event.target.closest(".customer-suggestion");
if(suggestion){
selectCustomer(Number(suggestion.dataset.index));
}
});
document.addEventListener("click", event=>{
if(!customerSearch.contains(event.target)){
closeCustomerSuggestions();
}
});
document.addEventListener("input", event=>{
if(event.target.matches(
"#customer, #phone, #email, #address, #staff, #paidAmount, #paymentMethod, .productSearch, .price, .qty, .gst, .discount"
)){
clearInvoiceMessage();
}
});
});

async function loadCustomers(){
try{
const response = await fetch("/customers");
if(!response.ok){
throw new Error("Customer list request failed");
}
customers = await response.json();
if(document.getElementById("customer").value.trim()){
searchCustomers();
}
}
catch(error){
customerLoadError = true;
console.error("Customer list could not be loaded:", error);
}
}

function searchCustomers(){
const query = document.getElementById("customer").value.trim().toLocaleLowerCase();
const suggestions = document.getElementById("customerSuggestions");
const input = document.getElementById("customer");

document.getElementById("phone").value = "";
document.getElementById("email").value = "";
document.getElementById("address").value = "";
activeCustomerSuggestion = -1;
suggestions.replaceChildren();

if(!query){
closeCustomerSuggestions();
return;
}

if(customerLoadError){
showCustomerSuggestionMessage("Customer records could not be loaded.");
return;
}

const matches = customers
.map((customer, index)=>({customer, index}))
.filter(({customer})=>String(customer.name || "").toLocaleLowerCase().includes(query))
.sort((first, second)=>{
const firstStarts = String(first.customer.name || "").toLocaleLowerCase().startsWith(query);
const secondStarts = String(second.customer.name || "").toLocaleLowerCase().startsWith(query);
return Number(secondStarts) - Number(firstStarts);
});

if(matches.length === 0){
showCustomerSuggestionMessage("No matching customers found.");
return;
}

matches.forEach(({customer, index})=>{
const option = document.createElement("div");
option.className = "suggestion-item customer-suggestion";
option.setAttribute("role", "option");
option.setAttribute("aria-selected", "false");
option.dataset.index = String(index);
option.textContent = customer.name || "";
suggestions.appendChild(option);
});

openCustomerSuggestions();
}

function showCustomerSuggestionMessage(message){
const messageElement = document.createElement("div");
messageElement.className = "customer-suggestion-message";
messageElement.textContent = message;
document.getElementById("customerSuggestions").appendChild(messageElement);
openCustomerSuggestions();
}

function handleCustomerKeydown(event){
const suggestions = document.getElementById("customerSuggestions");
const options = Array.from(suggestions.querySelectorAll(".customer-suggestion"));

if(event.key === "Escape"){
closeCustomerSuggestions();
return;
}

if(!options.length){
return;
}

if(event.key === "ArrowDown" || event.key === "ArrowUp"){
event.preventDefault();
const step = event.key === "ArrowDown" ? 1 : -1;
activeCustomerSuggestion = activeCustomerSuggestion < 0
? (step > 0 ? 0 : options.length - 1)
: (activeCustomerSuggestion + step + options.length) % options.length;
options.forEach((option, index)=>{
const selected = index === activeCustomerSuggestion;
option.classList.toggle("active", selected);
option.setAttribute("aria-selected", String(selected));
});
options[activeCustomerSuggestion].scrollIntoView({block:"nearest"});
}
else if(event.key === "Enter" && activeCustomerSuggestion >= 0){
event.preventDefault();
selectCustomer(Number(options[activeCustomerSuggestion].dataset.index));
}
}

function selectCustomer(index){
const customer = customers[index];
if(!customer){
return;
}

document.getElementById("customer").value = customer.name || "";
document.getElementById("phone").value = customer.phone || "";
document.getElementById("email").value = customer.email || "";
document.getElementById("address").value = customer.address || "";
closeCustomerSuggestions();
clearInvoiceMessage();
}

function openCustomerSuggestions(){
const suggestions = document.getElementById("customerSuggestions");
suggestions.style.display = "block";
document.getElementById("customer").setAttribute("aria-expanded", "true");
}

function closeCustomerSuggestions(){
const suggestions = document.getElementById("customerSuggestions");
if(suggestions){
suggestions.style.display = "none";
document.getElementById("customer").setAttribute("aria-expanded", "false");
}
}

async function loadProducts(){

const response =
await fetch("/products");

products =
await response.json();

addRow();

}

async function loadSettings(){

const response =
await fetch("/settings");

const data =
await response.json();

invoicePrefix =
data.invoice_prefix || "INV";

}

function addRow(){

let row = `
<tr>

<td>

<input
type="text"
class="form-control productSearch"
placeholder="Search Product"
oninput="searchProducts(this)">

<input
type="hidden"
class="productId">
<input type="hidden" class="priceIncludesGst" value="1">
<input type="hidden" class="inclusivePrice" value="0">

<div class="suggestions"></div>

</td>

<td>

<input
class="form-control price"
readonly>

</td>

<td>

<input
type="number"
class="form-control qty"
value="1"
oninput="updateTotals()">

</td>

<td>

<input
type="number"
class="form-control gst"
value="18"
oninput="updateTotals()">

</td>

<td class="gstAmount">0.00</td>

<td>

<input
type="number"
class="form-control discount"
value="0"
oninput="updateTotals()">

</td>

<td class="rowTotal">
0
</td>

<td>
<button
class="btn btn-danger"
onclick="this.closest('tr').remove(); updateTotals();">
Remove
</button>
</td>

</tr>
`;

document
.getElementById("tbody")
.insertAdjacentHTML(
"beforeend",
row
);

}

function updateTotals(){

let grandTotal = 0;

document
.querySelectorAll("tbody tr")
.forEach(row=>{

let price =
Number(
row.querySelector(".price").value
) || 0;

let qty =
Number(
row.querySelector(".qty").value
) || 0;

let gst =
Number(
row.querySelector(".gst").value
) || 0;

let discount =
Number(
row.querySelector(".discount").value
) || 0;
const inclusivePriceElement=row.querySelector(".inclusivePrice");
const inclusivePrice=inclusivePriceElement ? Number(inclusivePriceElement.value) : price;
const modeElement=row.querySelector(".priceIncludesGst");
const priceIncludesGst=modeElement ? modeElement.value==="1" : false;
let gstAmount=0;
let rowTotal=0;
if(priceIncludesGst){
const lineInclusive=(Number.isFinite(inclusivePrice)&&inclusivePrice>0?inclusivePrice:price)*qty;
const taxable=gst===0?lineInclusive:Number((lineInclusive/(1+gst/100)).toFixed(2));
gstAmount=Number((lineInclusive-taxable).toFixed(2));
rowTotal=Number((lineInclusive-discount).toFixed(2));
row.querySelector(".price").value=taxable.toFixed(2);
}
else{
const subtotal=price*qty;
gstAmount=Number((subtotal*gst/100).toFixed(2));
rowTotal=Number((subtotal+gstAmount-discount).toFixed(2));
}
row.querySelector(".gstAmount").textContent=gstAmount.toFixed(2);

row.querySelector(".rowTotal")
.innerHTML =
rowTotal.toFixed(2);

grandTotal += rowTotal;

});

let paid =
Number(
document.getElementById("paidAmount").value
) || 0;

document.getElementById("balanceAmount").value =
(grandTotal - paid).toFixed(2);

}

function showInvoiceMessage(message, type="danger"){
const result = document.getElementById("result");
const alertBox = document.createElement("div");
alertBox.className = `alert alert-${type} d-flex align-items-center justify-content-between`;
alertBox.setAttribute("role", type === "danger" ? "alert" : "status");

const messageText = document.createElement("span");
messageText.textContent = message;

const dismissButton = document.createElement("button");
dismissButton.type = "button";
dismissButton.className = "btn-close ms-3";
dismissButton.setAttribute("aria-label", "Dismiss message");
dismissButton.addEventListener("click", clearInvoiceMessage);

alertBox.appendChild(messageText);
alertBox.appendChild(dismissButton);
result.replaceChildren(alertBox);
}

function clearInvoiceMessage(){
const result = document.getElementById("result");
if(result){
result.replaceChildren();
}
}

function getInvoiceErrorMessage(message){
const messages = {
"Customer name is required": "Enter a customer name before generating an invoice.",
"Add at least one product": "Add at least one product to the invoice.",
"Please Select Product": "Choose a product for every invoice row.",
"Invalid quantity": "Enter a whole quantity greater than zero.",
"Invalid product price": "The selected product has an invalid price. Choose another product or correct its price.",
"Invalid discount": "Check the discount amount for each product.",
"Invalid paid amount": "Enter a valid paid amount of zero or more.",
"Paid amount cannot exceed invoice total": "The paid amount cannot exceed the invoice total.",
"Invoice Save Failed": "The invoice could not be saved because of a database error. Your entries are still here; please try again.",
"Invoice could not be saved due to stock or concurrent update": "Stock changed while saving. Review the invoice and try again."
};

if(message && message.startsWith("Not Enough Stock")){
return message;
}

return messages[message] || message || "The invoice could not be saved. Your entries are still here; please try again.";
}

async function generateBill(){
clearInvoiceMessage();

const customer = document.getElementById("customer").value.trim();
const phone = document.getElementById("phone").value;
const email = document.getElementById("email").value;
const address = document.getElementById("address").value;
const staff = document.getElementById("staff").value;
const paymentMethod = document.getElementById("paymentMethod").value;
const rows = Array.from(document.querySelectorAll("#tbody tr"));

if(!customer){
showInvoiceMessage("Enter a customer name before generating an invoice.");
return;
}
if(rows.length === 0){
showInvoiceMessage("Add at least one product to the invoice.");
return;
}

let total = 0;
let totalGST = 0;
let totalDiscount = 0;
const items = [];

for(let index = 0; index < rows.length; index += 1){
const row = rows[index];
const productId = Number(row.querySelector(".productId").value);
const productName = row.querySelector(".productSearch").value.trim();
const priceText = row.querySelector(".price").value.trim();
const quantityText = row.querySelector(".qty").value.trim();
const gstText = row.querySelector(".gst").value.trim();
const discountText = row.querySelector(".discount").value.trim();
const modeElement=row.querySelector(".priceIncludesGst");
const priceIncludesGst=modeElement ? modeElement.value==="1" : false;
const price = Number(priceText);
const quantity = Number(quantityText);
const gst = gstText ? Number(gstText) : 0;
const discount = discountText ? Number(discountText) : 0;

if(!Number.isInteger(productId) || productId <= 0 || !productName){
showInvoiceMessage(`Choose a product for invoice row ${index + 1}.`);
return;
}
if(!priceText || !Number.isFinite(price) || price < 0){
showInvoiceMessage(`Enter a valid price for invoice row ${index + 1}.`);
return;
}
if(!quantityText || !Number.isInteger(quantity) || quantity <= 0){
showInvoiceMessage(`Enter a whole quantity greater than zero for invoice row ${index + 1}.`);
return;
}
if((gstText && !Number.isFinite(gst)) || gst < 0){
showInvoiceMessage(`Enter a valid GST rate for invoice row ${index + 1}.`);
return;
}
if((discountText && !Number.isFinite(discount)) || discount < 0){
showInvoiceMessage(`Enter a valid discount for invoice row ${index + 1}.`);
return;
}

let taxableValue;
let gstAmount;
let lineTotalBeforeDiscount;
if(priceIncludesGst){
const inclusivePrice=Number(row.querySelector(".inclusivePrice")?.value);
lineTotalBeforeDiscount=(Number.isFinite(inclusivePrice)&&inclusivePrice>0?inclusivePrice:price)*quantity;
taxableValue=gst===0?lineTotalBeforeDiscount:Number((lineTotalBeforeDiscount/(1+gst/100)).toFixed(2));
gstAmount=Number((lineTotalBeforeDiscount-taxableValue).toFixed(2));
}
else{
taxableValue=price*quantity;
gstAmount=Number((taxableValue*gst/100).toFixed(2));
lineTotalBeforeDiscount=Number((taxableValue+gstAmount).toFixed(2));
}
if(discount > lineTotalBeforeDiscount){
showInvoiceMessage(`The discount for invoice row ${index + 1} exceeds its total.`);
return;
}

const rowTotal = Number((lineTotalBeforeDiscount-discount).toFixed(2));
total = Number((total + rowTotal).toFixed(2));
totalGST += gstAmount;
totalDiscount += discount;
items.push({
product_id: productId,
product_name: productName,
price,
quantity,
gst,
discount,
total: rowTotal
});
}

const paidAmountText = document.getElementById("paidAmount").value.trim();
const paidAmount = Number(paidAmountText);
if(!paidAmountText || !Number.isFinite(paidAmount) || paidAmount < 0){
showInvoiceMessage("Enter a valid paid amount of zero or more.");
return;
}
if(paidAmount > total){
showInvoiceMessage("The paid amount cannot exceed the invoice total.");
return;
}

const balanceAmount = (total - paidAmount).toFixed(2);
document.getElementById("balanceAmount").value = balanceAmount;

const invoiceNo = invoicePrefix + Date.now();
const submitButton = document.getElementById("generateInvoiceButton");
const originalButtonText = submitButton.textContent;
submitButton.disabled = true;
submitButton.textContent = "Saving...";

try{
const response = await fetch("/invoices",{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({
invoice_no:invoiceNo,
customer_name:customer,
phone,
email,
address,
staff,
paid_amount:paidAmount,
payment_method:paymentMethod,
balance_amount:balanceAmount,
gst:totalGST,
discount:totalDiscount,
total,
items
})
});

let data;
try{
data = await response.json();
}
catch(error){
throw new Error("The server returned an unreadable response. Your entries are still here; please try again.");
}

if(!response.ok){
throw new Error(getInvoiceErrorMessage(data && data.message));
}
if(!data || data.message !== "Invoice Saved"){
throw new Error(getInvoiceErrorMessage(data && data.message));
}

showInvoiceMessage("Invoice saved successfully.", "success");
window.open("/invoice-view.html?invoice=" + encodeURIComponent(invoiceNo), "_blank");
}
catch(error){
console.error("Invoice generation failed:", error);
const message = error && error.name === "TypeError"
? "Could not reach the Billing Pro server. Your entries are still here; check the connection and try again."
: getInvoiceErrorMessage(error && error.message);
showInvoiceMessage(message);
}
finally{
submitButton.disabled = false;
submitButton.textContent = originalButtonText;
}
}

function searchProducts(input){

let value =
input.value.toLowerCase();

let matches =
products.filter(p=>

p.product_name
.toLowerCase()
.includes(value)

);

let html = "";

matches.forEach(p=>{

html += `
<div
class="suggestion-item"
onclick="selectProduct(
this,
${p.id},
'${p.product_name}',
${p.price},
${p.gst || 0},
${p.price_includes_gst || 0}
)">

${p.product_name}

</div>
`;

});

input
.parentElement
.querySelector(".suggestions")
.innerHTML =
html;

}

function selectProduct(
element,
id,
name,
price,
gst,
priceIncludesGst
){

let row =
element.closest("tr");

row.querySelector(".productSearch").value =
name;

row.querySelector(".productId").value =
id;

row.querySelector(".inclusivePrice").value =
String(price);

const normalizedMode=priceIncludesGst ? "1" : "0";
row.querySelector(".priceIncludesGst").value=normalizedMode;
const actualPrice=normalizedMode==="1"&&gst>0
? Number((price/(1+gst/100)).toFixed(2))
: Number(price);
row.querySelector(".price").value=actualPrice.toFixed(2);

row.querySelector(".gst").value =
gst;

row.querySelector(".suggestions").innerHTML =
"";

clearInvoiceMessage();
updateTotals();

}

async function loadStaff(){

const response =
await fetch("/login/staff-users");

const users =
await response.json();

let html = "";

users.forEach(user=>{

html += `
<option value="${user.username}">
${user.username}
</option>
`;

});

document.getElementById("staff").innerHTML =
html;

}
