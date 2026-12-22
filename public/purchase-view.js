(async function(){
    const id=new URLSearchParams(location.search).get("id");
    if(!id) return;
    const [purchaseResponse,settingsResponse]=await Promise.all([fetch(`/purchases/${id}`),fetch("/settings")]);
    const data=await purchaseResponse.json();
    const settings=await settingsResponse.json();
    if(!purchaseResponse.ok){document.body.textContent=data.message||"Purchase not found";return;}
    document.getElementById("purchaseCompanyName").textContent=settings.company_name||"Billing Pro";
    document.getElementById("purchaseCompanyAddress").textContent=settings.address||"";
    document.getElementById("purchaseCompanyContact").textContent=[settings.phone,settings.email].filter(Boolean).join(" | ");
    if(settings.logo){
        const logo=document.getElementById("purchaseCompanyLogo");
        logo.src="/uploads/"+settings.logo;
        logo.style.display="block";
    }
    document.getElementById("purchaseNumber").textContent=`Purchase: ${data.purchase.purchase_no}`;
    document.getElementById("purchaseDate").textContent=`Date: ${data.purchase.purchase_date}`;
    document.getElementById("purchaseSupplier").textContent=`${data.purchase.supplier_name||""}${data.purchase.supplier_phone?" | "+data.purchase.supplier_phone:""}`;
    document.getElementById("purchaseSupplierAddress").textContent=data.purchase.supplier_address||"";
    const body=document.getElementById("purchaseDocumentItems");
    let quantity=0;
    data.items.forEach((item,index)=>{
        quantity+=Number(item.quantity||0);
        const row=document.createElement("tr");
        row.innerHTML=`<td>${index+1}</td><td>${escapeHtml(item.product_name)}</td><td>${escapeHtml(item.description||"")}</td><td>${Number(item.quantity)}</td><td>₹${Number(item.unit_price).toFixed(2)}</td><td>₹${Number(item.total).toFixed(2)}</td>`;
        body.appendChild(row);
    });
    document.getElementById("purchaseDocumentQuantity").textContent=quantity;
    document.getElementById("purchaseDocumentStatus").textContent=data.purchase.payment_status||"Pending";
    document.getElementById("purchaseDocumentTotal").textContent=`₹${Number(data.purchase.total_amount||0).toFixed(2)}`;
    document.getElementById("purchaseDocumentNotes").textContent=[data.purchase.reference_no?`Reference: ${data.purchase.reference_no}`:"",data.purchase.notes||""].filter(Boolean).join(" | ");

    function escapeHtml(value){
        return String(value==null?"":value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    }
})();

function downloadPurchasePdf(){
    html2pdf().set({
        margin:8,
        filename:"Purchase-"+(document.getElementById("purchaseNumber").textContent.replace(/[^A-Za-z0-9-]/g,"")||"Record")+".pdf",
        html2canvas:{scale:2,useCORS:true},
        jsPDF:{unit:"mm",format:"a4",orientation:"portrait"}
    }).from(document.getElementById("purchaseDocument")).save();
}
