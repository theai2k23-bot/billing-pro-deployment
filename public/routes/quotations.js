const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");

function roundMoney(value){
    return Number((Number(value)||0).toFixed(2));
}

function generateQuotationNo(){
    const latest=db.prepare(`
        SELECT quotation_no FROM quotations
        WHERE quotation_no LIKE 'QT-%'
        ORDER BY id DESC LIMIT 1
    `).get();
    let next=1;
    if(latest){
        const match=String(latest.quotation_no).match(/(\d+)$/);
        if(match) next=Number(match[1])+1;
    }
    return `QT-${String(next).padStart(5,"0")}`;
}

router.get("/next-number",authSession.requireAuth,(req,res)=>{
    res.json({quotation_no:generateQuotationNo()});
});

router.get("/",authSession.requireAuth,(req,res)=>{
    try{
        const search=String(req.query.search||"").trim().toLowerCase();
        const from=String(req.query.from||"").trim();
        const to=String(req.query.to||"").trim();
        const quotationNo=String(req.query.quotation_no||"").trim();
        const rows=db.prepare(`
            SELECT q.*,
                   COUNT(qi.id) AS product_count
            FROM quotations q
            LEFT JOIN quotation_items qi ON qi.quotation_id=q.id
            GROUP BY q.id
            ORDER BY q.quotation_date DESC,q.id DESC
        `).all();
        const filtered=rows.filter(row=>{
            if(search){
                const customer=String(row.customer_name||"").toLowerCase();
                const phone=String(row.phone||"").toLowerCase();
                if(!customer.includes(search)&&!phone.includes(search)){
                    const product=db.prepare(`
                        SELECT 1 FROM quotation_items
                        WHERE quotation_id=? AND lower(product_name) LIKE ?
                        LIMIT 1
                    `).get(row.id,`%${search}%`);
                    if(!product) return false;
                }
            }
            if(from&&row.quotation_date<from) return false;
            if(to&&row.quotation_date>to) return false;
            if(quotationNo&&!String(row.quotation_no).toLowerCase().includes(quotationNo.toLowerCase())) return false;
            return true;
        });
        res.json(filtered);
    }
    catch(error){
        res.status(500).json({message:"Quotations could not be loaded"});
    }
});

router.get("/:id",authSession.requireAuth,(req,res)=>{
    try{
        const quotation=db.prepare("SELECT * FROM quotations WHERE id=?").get(req.params.id);
        if(!quotation) return res.status(404).json({message:"Quotation not found"});
        const items=db.prepare("SELECT * FROM quotation_items WHERE quotation_id=? ORDER BY id").all(quotation.id);
        res.json({quotation,items});
    }
    catch(error){
        res.status(500).json({message:"Quotation could not be loaded"});
    }
});

function validateQuotation(body){
    const date=typeof body.quotation_date==="string"?body.quotation_date.trim(): "";
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Quotation date is invalid");
    if(!Array.isArray(body.items)||body.items.length===0) throw new Error("Add at least one product");
    const items=[];
    for(const item of body.items){
        const quantity=Number(item.quantity);
        const unitPrice=roundMoney(item.unit_price);
        const discount=roundMoney(item.discount||0);
        const productName=typeof item.product_name==="string"?item.product_name.trim(): "";
        if(!productName) throw new Error("Product name is required");
        if(!Number.isInteger(quantity)||quantity<=0) throw new Error("Quantity must be a positive whole number");
        if(!Number.isFinite(unitPrice)||unitPrice<0) throw new Error("Invalid quoted price");
        if(!Number.isFinite(discount)||discount<0) throw new Error("Invalid discount");
        const subtotal=roundMoney(quantity*unitPrice);
        if(discount>subtotal) throw new Error("Discount cannot exceed the line total");
        items.push({
            productId:Number.isInteger(Number(item.product_id))&&Number(item.product_id)>0?Number(item.product_id):null,
            productName,
            quantity,
            unitPrice,
            discount,
            total:roundMoney(subtotal-discount)
        });
    }
    const subtotal=roundMoney(items.reduce((sum,item)=>sum+item.quantity*item.unitPrice,0));
    const itemDiscount=roundMoney(items.reduce((sum,item)=>sum+item.discount,0));
    const suppliedDiscount=roundMoney(body.discount||itemDiscount);
    if(suppliedDiscount<0||suppliedDiscount>subtotal) throw new Error("Invalid quotation discount");
    return {
        date,
        customerName:typeof body.customer_name==="string"?body.customer_name.trim(): "",
        phone:typeof body.phone==="string"?body.phone.trim(): "",
        address:typeof body.address==="string"?body.address.trim(): "",
        notes:typeof body.notes==="string"?body.notes.trim(): "",
        items,
        subtotal,
        discount:suppliedDiscount,
        total:roundMoney(subtotal-suppliedDiscount)
    };
}

router.post("/",authSession.requireAuth,(req,res)=>{
    try{
        const data=validateQuotation(req.body);
        const quotationNo=typeof req.body.quotation_no==="string"&&req.body.quotation_no.trim()
            ?req.body.quotation_no.trim()
            :generateQuotationNo();
        const save=db.transaction(()=>{
            const result=db.prepare(`
                INSERT INTO quotations(
                    quotation_no,quotation_date,customer_name,phone,address,
                    subtotal,discount,total,notes
                ) VALUES(?,?,?,?,?,?,?,?,?)
            `).run(
                quotationNo,data.date,data.customerName,data.phone,data.address,
                data.subtotal,data.discount,data.total,data.notes
            );
            for(const item of data.items){
                db.prepare(`
                    INSERT INTO quotation_items(
                        quotation_id,product_id,product_name,quantity,unit_price,discount,total
                    ) VALUES(?,?,?,?,?,?,?)
                `).run(result.lastInsertRowid,item.productId,item.productName,item.quantity,item.unitPrice,item.discount,item.total);
            }
            return result.lastInsertRowid;
        });
        res.json({success:true,message:"Quotation saved",quotation_id:save(),quotation_no:quotationNo});
    }
    catch(error){
        if(/UNIQUE constraint/.test(error.message)) return res.status(409).json({message:"Quotation number already exists"});
        res.status(400).json({message:error.message||"Quotation could not be saved"});
    }
});

router.put("/:id",authSession.requireAuth,(req,res)=>{
    try{
        const data=validateQuotation(req.body);
        const quotation=db.prepare("SELECT id FROM quotations WHERE id=?").get(req.params.id);
        if(!quotation) return res.status(404).json({message:"Quotation not found"});
        const update=db.transaction(()=>{
            db.prepare(`
                UPDATE quotations SET quotation_date=?,customer_name=?,phone=?,address=?,
                    subtotal=?,discount=?,total=?,notes=?,updated_at=CURRENT_TIMESTAMP
                WHERE id=?
            `).run(data.date,data.customerName,data.phone,data.address,data.subtotal,data.discount,data.total,data.notes,quotation.id);
            db.prepare("DELETE FROM quotation_items WHERE quotation_id=?").run(quotation.id);
            for(const item of data.items){
                db.prepare(`
                    INSERT INTO quotation_items(
                        quotation_id,product_id,product_name,quantity,unit_price,discount,total
                    ) VALUES(?,?,?,?,?,?,?)
                `).run(quotation.id,item.productId,item.productName,item.quantity,item.unitPrice,item.discount,item.total);
            }
        });
        update();
        res.json({success:true,message:"Quotation updated"});
    }
    catch(error){
        res.status(400).json({message:error.message||"Quotation could not be updated"});
    }
});

router.delete("/:id",authSession.requireAdmin,(req,res)=>{
    try{
        const result=db.prepare("DELETE FROM quotations WHERE id=?").run(req.params.id);
        if(result.changes!==1) return res.status(404).json({message:"Quotation not found"});
        res.json({success:true,message:"Quotation deleted"});
    }
    catch(error){
        res.status(500).json({message:"Quotation could not be deleted"});
    }
});

module.exports=router;
