let selectedCustomer = "";
const pendingPayments = new Set();

const balanceTable = document.getElementById("balanceTable");
balanceTable.addEventListener("click", event=>{
const customerLink = event.target.closest("[data-customer]");
if(customerLink){
event.preventDefault();
loadInvoices(customerLink.dataset.customer).catch(error=>{
console.error("Customer invoice balances could not be loaded:", error);
showBalanceNotification("Customer invoice balances could not be loaded.","error");
});
}
});

document.getElementById("invoiceDetails").addEventListener("click", event=>{
const paymentButton = event.target.closest("[data-invoice]");
if(paymentButton){
updatePayment(paymentButton.dataset.invoice, paymentButton);
}
});

loadBalances().catch(error=>{
console.error("Customer balances could not be loaded:", error);
balanceTable.innerHTML =
'<tr><td colspan="2" class="text-danger">Customer balances could not be loaded.</td></tr>';
});

function escapeHtml(value){
return String(value == null ? "" : value)
.replace(/&/g,"&amp;")
.replace(/</g,"&lt;")
.replace(/>/g,"&gt;")
.replace(/"/g,"&quot;")
.replace(/'/g,"&#039;");
}

function formatCurrency(value){
return `₹${Number(value || 0).toFixed(2)}`;
}

function showBalanceNotification(message,type){
window.BillingNotifications.notify(type === "danger" ? "error" : type,message);
}

async function loadBalances(){
const response = await fetch("/invoices/customer-balances");
if(!response.ok){
throw new Error("Customer balances could not be loaded.");
}

const data = await response.json();
const totalOutstanding = data.reduce((total, customer)=>
total + Number(customer.total_balance || 0), 0);

document.getElementById("overallOutstanding").textContent =
formatCurrency(totalOutstanding);

if(data.length === 0){
balanceTable.innerHTML =
'<tr><td colspan="2" class="text-muted">No customers have an outstanding balance.</td></tr>';
return;
}

balanceTable.innerHTML = data.map(customer=>`
<tr>
<td>
<a href="#" class="text-primary fw-bold" data-customer="${escapeHtml(customer.customer_name)}">
${escapeHtml(customer.customer_name)}
</a>
</td>
<td>${formatCurrency(customer.total_balance)}</td>
</tr>
`).join("");
}

async function loadInvoices(customer){
selectedCustomer = customer;
const response = await fetch(
"/invoices/customer-balances/" + encodeURIComponent(customer)
);
if(!response.ok){
throw new Error("Customer invoice balances could not be loaded.");
}

const invoices = await response.json();
const customerTotal = invoices.reduce((total, invoice)=>
total + Number(invoice.balance_amount || 0), 0);

let rows = "";
if(invoices.length === 0){
rows = '<tr><td colspan="4" class="text-muted">No outstanding invoices.</td></tr>';
}
else{
rows = invoices.map(invoice=>`
<tr>
<td>${escapeHtml(invoice.invoice_no)}</td>
<td>${formatCurrency(invoice.balance_amount)}</td>
<td>
<input type="number" min="0.01" step="0.01" max="${Number(invoice.balance_amount)}"
id="pay_${escapeHtml(invoice.invoice_no)}" class="form-control mb-2" aria-label="Payment amount for ${escapeHtml(invoice.invoice_no)}">
<select id="method_${escapeHtml(invoice.invoice_no)}" class="form-select" aria-label="Payment method for ${escapeHtml(invoice.invoice_no)}">
<option value="Cash">Cash</option><option value="UPI">UPI</option><option value="Card">Card</option>
<option value="Bank Transfer">Bank Transfer</option><option value="Other">Other</option>
</select>
</td>
<td><button class="btn btn-success" data-invoice="${escapeHtml(invoice.invoice_no)}">Record Payment</button></td>
</tr>
`).join("");
}

document.getElementById("invoiceDetails").innerHTML = `
<div class="alert alert-primary">
<h4>Customer: ${escapeHtml(customer)}</h4>
</div>
<div class="card mb-3">
<div class="card-body">
<h5>Total Outstanding</h5>
<h2 id="totalOutstanding">${formatCurrency(customerTotal)}</h2>
</div>
</div>
<table class="table table-bordered">
<thead class="table-dark">
<tr><th>Invoice No</th><th>Balance</th><th>Pay Now</th><th>Action</th></tr>
</thead>
<tbody>${rows}</tbody>
</table>
`;
}

async function updatePayment(invoiceNo, button){
if(pendingPayments.has(invoiceNo)){
return;
}

const paymentInput = document.getElementById("pay_" + invoiceNo);
const paymentMethod = document.getElementById("method_" + invoiceNo).value;
const payment = Number(paymentInput.value);
const balance = Number(paymentInput.max);

if(!Number.isFinite(payment) || payment <= 0){
showBalanceNotification("Enter a valid payment amount.","error");
return;
}
if(payment > balance){
showBalanceNotification("Payment cannot be greater than balance amount.","error");
return;
}

pendingPayments.add(invoiceNo);
const originalButtonText = button && button.textContent;
if(button){
button.disabled = true;
button.textContent = "Recording...";
}
try{
const response = await fetch("/invoices/update-payment",{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({invoice_no:invoiceNo,payment,payment_method:paymentMethod})
});
let result;
try{
result = await response.json();
}
catch(error){
throw new Error("The server returned an unreadable response.");
}

if(!response.ok){
showBalanceNotification(result.message || "Payment could not be recorded.","error");
return;
}

showBalanceNotification("Payment recorded successfully.","success");
try{
await loadBalances();
await loadInvoices(selectedCustomer);
}
catch(error){
console.error("Payment was recorded, but balances could not be refreshed:", error);
showBalanceNotification(
"The payment may have been recorded, but balances could not be refreshed. Select the customer again to verify.",
"warning"
);
}
}
catch(error){
console.error("Payment could not be recorded:", error);
showBalanceNotification(error && error.message === "The server returned an unreadable response."
? error.message
: "The payment could not be recorded. Your entered amount is still here; please try again.","error");
}
finally{
pendingPayments.delete(invoiceNo);
if(button){
button.disabled = false;
button.textContent = originalButtonText;
}
}
}

function searchCustomer(){
const input = document.getElementById("searchCustomer").value.toLocaleLowerCase();
document.querySelectorAll("#balanceTable tr").forEach(row=>{
row.style.display = row.innerText.toLocaleLowerCase().includes(input) ? "" : "none";
});
}
