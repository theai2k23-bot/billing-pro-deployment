(function(){
    const notifications=window.BillingNotifications;
    let products=[];
    let editingId=null;

    const form=document.getElementById("purchaseForm");
    const rows=document.getElementById("purchaseRows");

    function notify(type,message){
        if(notifications) notifications.notify(type,message);
        else alert(message);
    }

    async function readJson(response,fallback){
        let data;
        try{ data=await response.json(); }catch(error){ throw new Error(fallback); }
        if(!response.ok||data.success===false) throw new Error(data.message||fallback);
        return data;
    }

    async function loadProducts(){
        const response=await fetch("/products");
        products=await readJson(response,"Products could not be loaded");
    }

    async function nextNumber(){
        const response=await fetch("/purchases/next-number");
        const data=await readJson(response,"Purchase number could not be generated");
        document.getElementById("purchaseNo").value=data.purchase_no;
    }

    function productOptions(selectedId){
        return products.map(product=>{
            const selected=Number(product.id)===Number(selectedId)? "selected":"";
            return `<option value="${product.id}" ${selected}>${escapeHtml(product.product_name)}</option>`;
        }).join("");
    }

    function escapeHtml(value){
        return String(value==null?"":value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function addRow(item){
        const row=document.createElement("div");
        row.className="bp-product-row";
        row.innerHTML=`
            <div class="bp-field"><label>Product</label><select class="form-select purchase-product">${item&&item.product_id?productOptions(item.product_id):`<option value="">Select product</option>${productOptions("")}`}</select></div>
            <div class="bp-field"><label>Description</label><input class="form-control purchase-description" value="${item?escapeHtml(item.description||""): ""}"></div>
            <div class="bp-field"><label>Quantity</label><input class="form-control purchase-quantity" type="number" min="1" step="1" value="${item?item.quantity:1}"></div>
            <div class="bp-field"><label>Purchase Price</label><input class="form-control purchase-price" type="number" min="0" step="0.01" value="${item?Number(item.unit_price).toFixed(2):"0.00"}"></div>
            <div class="bp-field"><label>Line Total</label><input class="form-control purchase-line-total" readonly value="${item?Number(item.total).toFixed(2):"0.00"}"></div>
            <button class="btn btn-danger bp-remove-row" type="button" aria-label="Remove product"><i class="bx bx-trash"></i></button>`;
        row.querySelector(".purchase-product").addEventListener("change",()=>{
            const product=products.find(value=>Number(value.id)===Number(row.querySelector(".purchase-product").value));
            if(product&&(!item||!item.id)){
                row.querySelector(".purchase-price").value=Number(row.querySelector(".purchase-price").value||0).toFixed(2);
            }
        });
        row.querySelectorAll("input").forEach(input=>input.addEventListener("input",updateSummary));
        row.querySelector(".bp-remove-row").addEventListener("click",()=>{row.remove();updateSummary();});
        rows.appendChild(row);
        updateSummary();
    }

    function updateSummary(){
        let quantity=0,total=0,productCount=0;
        rows.querySelectorAll(".bp-product-row").forEach(row=>{
            const qty=Number(row.querySelector(".purchase-quantity").value||0);
            const price=Number(row.querySelector(".purchase-price").value||0);
            const line=Number.isFinite(qty)&&Number.isFinite(price)?qty*price:0;
            row.querySelector(".purchase-line-total").value=Number(line).toFixed(2);
            quantity+=Number.isFinite(qty)?qty:0;
            total+=Number.isFinite(line)?line:0;
            if(row.querySelector(".purchase-product").value) productCount++;
        });
        document.getElementById("purchaseQuantitySummary").textContent=String(quantity);
        document.getElementById("purchaseProductSummary").textContent=String(productCount);
        document.getElementById("purchaseGrandSummary").textContent=`₹${Number(total).toFixed(2)}`;
    }

    async function savePurchase(event){
        event.preventDefault();
        const items=Array.from(rows.querySelectorAll(".bp-product-row")).map(row=>{
            const productId=Number(row.querySelector(".purchase-product").value);
            const product=products.find(value=>Number(value.id)===productId);
            return {
                product_id:productId,
                product_name:product?product.product_name:"",
                quantity:Number(row.querySelector(".purchase-quantity").value),
                unit_price:Number(row.querySelector(".purchase-price").value),
                description:row.querySelector(".purchase-description").value
            };
        });
        if(items.length===0||items.some(item=>!item.product_name)){notify("error","Select a product for every purchase row.");return;}
        const payload={
            purchase_no:document.getElementById("purchaseNo").value,
            purchase_date:document.getElementById("purchaseDate").value,
            supplier_name:document.getElementById("supplierName").value,
            supplier_phone:document.getElementById("supplierPhone").value,
            supplier_address:document.getElementById("supplierAddress").value,
            payment_status:document.getElementById("paymentStatus").value,
            payment_method:document.getElementById("paymentMethod").value,
            reference_no:document.getElementById("purchaseReference").value,
            notes:document.getElementById("purchaseNotes").value,
            items
        };
        try{
            const response=await fetch(editingId?`/purchases/${editingId}`:"/purchases",{
                method:editingId?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
            });
            const data=await readJson(response,"Purchase could not be saved");
            notify("success",data.message||"Purchase saved");
            resetForm();
            await loadHistory();
        }catch(error){
            notify("error",error.message);
        }
    }

    async function resetForm(){
        editingId=null;
        form.reset();
        document.getElementById("editPurchaseId").value="";
        document.getElementById("cancelPurchaseEdit").style.display="none";
        document.getElementById("savePurchase").textContent="Save Purchase";
        document.getElementById("purchaseDate").value=new Date().toISOString().slice(0,10);
        rows.replaceChildren();
        addRow();
        await nextNumber();
        updateSummary();
    }

    async function loadHistory(){
        const params=new URLSearchParams({
            search:document.getElementById("purchaseSearch").value,
            purchase_no:document.getElementById("purchaseNoFilter").value,
            from:document.getElementById("purchaseFrom").value,
            to:document.getElementById("purchaseTo").value,
            status:document.getElementById("purchaseStatusFilter").value
        });
        const response=await fetch("/purchases?"+params);
        const purchases=await readJson(response,"Purchase history could not be loaded");
        const body=document.getElementById("purchaseHistory");
        body.replaceChildren();
        if(purchases.length===0){
            body.innerHTML=`<tr><td colspan="8" class="text-muted">No purchase records found.</td></tr>`;
            return;
        }
        purchases.forEach(purchase=>{
            const status=String(purchase.payment_status||"Pending").toLowerCase();
            const row=document.createElement("tr");
            row.innerHTML=`
                <td>${escapeHtml(purchase.purchase_no)}</td>
                <td>${escapeHtml(purchase.purchase_date)}</td>
                <td>${escapeHtml(purchase.supplier_name)}</td>
                <td>${Number(purchase.product_count||0)}</td>
                <td>${Number(purchase.total_quantity||0)}</td>
                <td class="bp-money">₹${Number(purchase.total_amount||0).toFixed(2)}</td>
                <td><span class="bp-status bp-status-${status}">${escapeHtml(purchase.payment_status)}</span></td>
                <td>
                    <button class="btn btn-info btn-sm purchase-view" type="button">View</button>
                    <button class="btn btn-warning btn-sm purchase-edit" type="button">Edit</button>
                    <button class="btn btn-danger btn-sm purchase-delete" type="button">Delete</button>
                </td>`;
            row.querySelector(".purchase-view").addEventListener("click",()=>window.open(`/purchase-view.html?id=${purchase.id}`,"_blank"));
            row.querySelector(".purchase-edit").addEventListener("click",()=>editPurchase(purchase.id));
            row.querySelector(".purchase-delete").addEventListener("click",()=>deletePurchase(purchase.id));
            body.appendChild(row);
        });
    }

    async function editPurchase(id){
        const response=await fetch(`/purchases/${id}`);
        const data=await readJson(response,"Purchase could not be loaded");
        editingId=id;
        document.getElementById("editPurchaseId").value=id;
        document.getElementById("purchaseNo").value=data.purchase.purchase_no;
        document.getElementById("purchaseDate").value=data.purchase.purchase_date;
        document.getElementById("supplierName").value=data.purchase.supplier_name||"";
        document.getElementById("supplierPhone").value=data.purchase.supplier_phone||"";
        document.getElementById("supplierAddress").value=data.purchase.supplier_address||"";
        document.getElementById("paymentStatus").value=data.purchase.payment_status||"Pending";
        document.getElementById("paymentMethod").value=data.purchase.payment_method||"";
        document.getElementById("purchaseReference").value=data.purchase.reference_no||"";
        document.getElementById("purchaseNotes").value=data.purchase.notes||"";
        rows.replaceChildren();
        data.items.forEach(item=>addRow(item));
        document.getElementById("cancelPurchaseEdit").style.display="inline-block";
        document.getElementById("savePurchase").textContent="Save Changes";
        document.querySelector(".bp-module-card").scrollIntoView({block:"start"});
    }

    async function deletePurchase(id){
        let confirmed=false;
        if(notifications){
            confirmed=await notifications.confirm("Delete this purchase? Stock quantities will be adjusted safely.",{confirmText:"Delete"});
        }else{
            confirmed=window.confirm("Delete this purchase?");
        }
        if(!confirmed) return;
        try{
            const response=await fetch(`/purchases/${id}`,{method:"DELETE"});
            const data=await readJson(response,"Purchase could not be deleted");
            notify("success",data.message||"Purchase deleted");
            await loadHistory();
        }catch(error){notify("error",error.message);}
    }

    document.getElementById("addPurchaseRow").addEventListener("click",()=>addRow());
    document.getElementById("cancelPurchaseEdit").addEventListener("click",resetForm);
    document.getElementById("newPurchaseButton").addEventListener("click",resetForm);
    form.addEventListener("submit",savePurchase);
    ["purchaseSearch","purchaseNoFilter","purchaseFrom","purchaseTo","purchaseStatusFilter"].forEach(id=>{
        document.getElementById(id).addEventListener(id==="purchaseSearch"||id==="purchaseNoFilter"?"input":"change",loadHistory);
    });

    (async()=>{
        await loadProducts();
        document.getElementById("purchaseDate").value=new Date().toISOString().slice(0,10);
        await resetForm();
        await loadHistory();
    })().catch(error=>notify("error",error.message));
})();
