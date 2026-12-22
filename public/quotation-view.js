(async function(){
    const id=new URLSearchParams(location.search).get("id");
    if(!id)return;
    const [quotationResponse,settingsResponse]=await Promise.all([fetch(`/quotations/${id}`),fetch("/settings")]);
    const data=await quotationResponse.json();
    const settings=await settingsResponse.json();
    if(!quotationResponse.ok){document.body.textContent=data.message||"Quotation not found";return;}
    document.getElementById("quotationCompanyName").textContent=settings.company_name||"Billing Pro";
    document.getElementById("quotationCompanyAddress").textContent=settings.address||"";
    document.getElementById("quotationCompanyPhone").textContent=settings.phone?"Phone : "+settings.phone:"";
    document.getElementById("quotationCompanyEmail").textContent=settings.email?"Email : "+settings.email:"";
    document.getElementById("quotationBillFromCompany").textContent=settings.company_name||"Billing Pro";
    document.getElementById("quotationBillFromEmail").textContent=settings.email||"";
    document.getElementById("quotationBillFromAddress").textContent=settings.address||"";
    document.getElementById("quotationFooterCompany").textContent=(settings.company_name||"Billing Pro")+" | Phone : "+(settings.phone||"");
    document.getElementById("quotationFooterEmail").textContent=settings.email?"Email : "+settings.email:"";
    document.getElementById("quotationFooterAddress").textContent=settings.address||"";
    if(settings.logo){
        const logo=document.getElementById("quotationCompanyLogo");
        logo.src="/uploads/"+settings.logo;
        logo.style.display="block";
    }
    document.getElementById("quotationNumber").textContent=`Quotation No : ${data.quotation.quotation_no}`;
    document.getElementById("quotationDate").textContent=`Date: ${data.quotation.quotation_date}`;
    document.getElementById("quotationCustomer").textContent=data.quotation.customer_name||"";
    document.getElementById("quotationCustomerPhone").textContent=data.quotation.phone||"";
    document.getElementById("quotationCustomerEmail").textContent="";
    document.getElementById("quotationCustomerAddress").textContent=data.quotation.address||"";
    const body=document.getElementById("quotationDocumentItems");
    data.items.forEach((item,index)=>{
        const row=document.createElement("tr");
        row.innerHTML=`<td>${index+1}</td><td>${escapeHtml(item.product_name)}</td><td>${Number(item.quantity)}</td><td>₹${Number(item.unit_price).toFixed(2)}</td><td>₹${Number(item.discount||0).toFixed(2)}</td><td>₹${Number(item.total).toFixed(2)}</td>`;
        body.appendChild(row);
    });
    document.getElementById("quotationDocumentSubtotal").textContent=`₹${Number(data.quotation.subtotal||0).toFixed(2)}`;
    document.getElementById("quotationDocumentDiscount").textContent=`₹${Number(data.quotation.discount||0).toFixed(2)}`;
    document.getElementById("quotationDocumentTotal").textContent=`₹${Number(data.quotation.total||0).toFixed(2)}`;
    function escapeHtml(value){return String(value==null?"":value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
})();
function downloadQuotationPdf(){
    html2pdf().set({
        margin:0,
        filename:"Quotation-"+(document.getElementById("quotationNumber").textContent.replace(/[^A-Za-z0-9-]/g,"")||"Record")+".pdf",
        html2canvas:{scale:2,useCORS:true},
        jsPDF:{unit:"mm",format:"a4",orientation:"portrait"}
    }).from(document.getElementById("quotationDocument")).save();
}
