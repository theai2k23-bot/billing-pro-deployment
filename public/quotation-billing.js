(function(){
    const notifications=window.BillingNotifications;
    let products=[];
    let customers=[];
    let editingId=null;
    const form=document.getElementById("quotationForm");
    const rows=document.getElementById("quotationRows");

    function notify(type,message){
        if(notifications) notifications.notify(type,message); else alert(message);
    }
    async function readJson(response,fallback){
        let data;
        try{data=await response.json();}catch(error){throw new Error(fallback);}
        if(!response.ok||data.success===false) throw new Error(data.message||fallback);
        return data;
    }
    function escapeHtml(value){
        return String(value==null?"":value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }
    async function loadData(){
        const [productResponse,customerResponse]=await Promise.all([fetch("/products"),fetch("/customers")]);
        products=await readJson(productResponse,"Products could not be loaded");
        customers=await readJson(customerResponse,"Customers could not be loaded");
        document.getElementById("customerOptions").innerHTML=customers.map(customer=>`<option value="${escapeHtml(customer.name)}"></option>`).join("");
    }
    async function nextNumber(){
        const response=await fetch("/quotations/next-number");
        const data=await readJson(response,"Quotation number could not be generated");
        document.getElementById("quotationNo").value=data.quotation_no;
    }
    function productOptions(selectedId){
        return products.map(product=>{
            const selected=Number(product.id)===Number(selectedId)? "selected":"";
            return `<option value="${product.id}" ${selected}>${escapeHtml(product.product_name)}</option>`;
        }).join("");
    }
    function addRow(item){
        const row=document.createElement("div");
        row.className="bp-product-row";
        row.innerHTML=`
            <div class="bp-field"><label>Product</label><select class="form-select quotation-product"><option value="">Select product</option>${productOptions(item?item.product_id:"")}</select></div>
            <div class="bp-field"><label>Quantity</label><input class="form-control quotation-quantity" type="number" min="1" step="1" value="${item?item.quantity:1}"></div>
            <div class="bp-field"><label>Actual Price</label><input class="form-control quotation-price" type="number" min="0" step="0.01" value="${item?Number(item.unit_price).toFixed(2):"0.00"}"></div>
            <div class="bp-field"><label>Line Total</label><input class="form-control quotation-line-total" readonly value="${item?Number(item.total).toFixed(2):"0.00"}"></div>
            <button class="btn btn-danger bp-remove-row" type="button" aria-label="Remove product"><i class="bx bx-trash"></i></button>`;
        row.querySelector(".quotation-product").addEventListener("change",()=>{
            const product=products.find(value=>Number(value.id)===Number(row.querySelector(".quotation-product").value));
            if(product){
                row.querySelector(".quotation-price").value=Number(product.price||0).toFixed(2);
            }
            updateSummary();
        });
        row.querySelectorAll("input").forEach(input=>input.addEventListener("input",updateSummary));
        row.querySelector(".bp-remove-row").addEventListener("click",()=>{row.remove();updateSummary();});
        rows.appendChild(row);
        updateSummary();
    }
    function updateSummary(){
        let subtotal=0;
        rows.querySelectorAll(".bp-product-row").forEach(row=>{
            const quantity=Number(row.querySelector(".quotation-quantity").value||0);
            const price=Number(row.querySelector(".quotation-price").value||0);
            const line=Number.isFinite(quantity)&&Number.isFinite(price)?quantity*price:0;
            row.querySelector(".quotation-line-total").value=Number(line).toFixed(2);
            subtotal+=line;
        });
        subtotal=Number(subtotal.toFixed(2));
        let discount=Number(document.getElementById("quotationDiscount").value||0);
        if(!Number.isFinite(discount)||discount<0) discount=0;
        if(discount>subtotal) discount=subtotal;
        document.getElementById("quotationSubtotal").textContent=`₹${subtotal.toFixed(2)}`;
        document.getElementById("quotationGrandTotal").textContent=`₹${Number(subtotal-discount).toFixed(2)}`;
    }
    async function resetForm(){
        editingId=null;
        form.reset();
        document.getElementById("quotationDiscount").value="0";
        document.getElementById("cancelQuotationEdit").style.display="none";
        document.getElementById("saveQuotation").textContent="Save Quotation";
        document.getElementById("quotationDate").value=new Date().toISOString().slice(0,10);
        rows.replaceChildren();
        addRow();
        await nextNumber();
        updateSummary();
    }
    async function saveQuotation(event){
        event.preventDefault();
        const items=Array.from(rows.querySelectorAll(".bp-product-row")).map(row=>{
            const productId=Number(row.querySelector(".quotation-product").value);
            const product=products.find(value=>Number(value.id)===productId);
            return {
                product_id:productId,
                product_name:product?product.product_name:"",
                quantity:Number(row.querySelector(".quotation-quantity").value),
                unit_price:Number(row.querySelector(".quotation-price").value),
                discount:0
            };
        });
        if(items.length===0||items.some(item=>!item.product_name)){notify("error","Select a product for every quotation row.");return;}
        const payload={
            quotation_no:document.getElementById("quotationNo").value,
            quotation_date:document.getElementById("quotationDate").value,
            customer_name:document.getElementById("customerName").value,
            phone:document.getElementById("customerPhone").value,
            address:document.getElementById("customerAddress").value,
            discount:Number(document.getElementById("quotationDiscount").value||0),
            items
        };
        try{
            const response=await fetch(editingId?`/quotations/${editingId}`:"/quotations",{
                method:editingId?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
            });
            const data=await readJson(response,"Quotation could not be saved");
            notify("success",data.message||"Quotation saved");
            await resetForm();
            await loadHistory();
        }catch(error){notify("error",error.message);}
    }
    async function loadHistory(){
        const params=new URLSearchParams({
            search:document.getElementById("quotationSearch").value,
            quotation_no:document.getElementById("quotationNoFilter").value,
            from:document.getElementById("quotationFrom").value,
            to:document.getElementById("quotationTo").value
        });
        const response=await fetch("/quotations?"+params);
        const quotations=await readJson(response,"Quotation history could not be loaded");
        const body=document.getElementById("quotationHistory");
        body.replaceChildren();
        if(quotations.length===0){body.innerHTML='<tr><td colspan="6" class="text-muted">No quotations found.</td></tr>';return;}
        quotations.forEach(quotation=>{
            const row=document.createElement("tr");
            row.innerHTML=`
                <td>${escapeHtml(quotation.quotation_no)}</td><td>${escapeHtml(quotation.quotation_date)}</td>
                <td>${escapeHtml(quotation.customer_name||"")}</td><td>${escapeHtml(quotation.phone||"")}</td>
                <td class="bp-money">₹${Number(quotation.total||0).toFixed(2)}</td>
                <td>
                    <button class="btn btn-info btn-sm quotation-view" type="button">View</button>
                    <button class="btn btn-warning btn-sm quotation-edit" type="button">Edit</button>
                    <button class="btn btn-danger btn-sm quotation-delete" type="button">Delete</button>
                </td>`;
            row.querySelector(".quotation-view").addEventListener("click",()=>window.open(`/quotation-view.html?id=${quotation.id}`,"_blank"));
            row.querySelector(".quotation-edit").addEventListener("click",()=>editQuotation(quotation.id));
            row.querySelector(".quotation-delete").addEventListener("click",()=>deleteQuotation(quotation.id));
            body.appendChild(row);
        });
    }
    async function editQuotation(id){
        const response=await fetch(`/quotations/${id}`);
        const data=await readJson(response,"Quotation could not be loaded");
        editingId=id;
        document.getElementById("quotationNo").value=data.quotation.quotation_no;
        document.getElementById("quotationDate").value=data.quotation.quotation_date;
        document.getElementById("customerName").value=data.quotation.customer_name||"";
        document.getElementById("customerPhone").value=data.quotation.phone||"";
        document.getElementById("customerAddress").value=data.quotation.address||"";
        document.getElementById("quotationDiscount").value=Number(data.quotation.discount||0).toFixed(2);
        rows.replaceChildren();
        data.items.forEach(item=>addRow(item));
        document.getElementById("cancelQuotationEdit").style.display="inline-block";
        document.getElementById("saveQuotation").textContent="Save Changes";
    }
    async function deleteQuotation(id){
        let confirmed=false;
        if(notifications) confirmed=await notifications.confirm("Delete this quotation?",{confirmText:"Delete"});
        else confirmed=window.confirm("Delete this quotation?");
        if(!confirmed)return;
        try{
            const response=await fetch(`/quotations/${id}`,{method:"DELETE"});
            const data=await readJson(response,"Quotation could not be deleted");
            notify("success",data.message||"Quotation deleted");
            await loadHistory();
        }catch(error){notify("error",error.message);}
    }
    document.getElementById("customerName").addEventListener("change",()=>{
        const customer=customers.find(value=>value.name===document.getElementById("customerName").value);
        if(customer){
            document.getElementById("customerPhone").value=customer.phone||"";
            document.getElementById("customerAddress").value=customer.address||"";
        }
    });
    document.getElementById("addQuotationRow").addEventListener("click",()=>addRow());
    document.getElementById("cancelQuotationEdit").addEventListener("click",resetForm);
    document.getElementById("newQuotationButton").addEventListener("click",resetForm);
    document.getElementById("quotationDiscount").addEventListener("input",updateSummary);
    form.addEventListener("submit",saveQuotation);
    ["quotationSearch","quotationNoFilter","quotationFrom","quotationTo"].forEach(id=>{
        document.getElementById(id).addEventListener(id==="quotationSearch"||id==="quotationNoFilter"?"input":"change",loadHistory);
    });
    (async()=>{
        await loadData();
        await resetForm();
        await loadHistory();
    })().catch(error=>notify("error",error.message));
})();
