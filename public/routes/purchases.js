const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");

function roundMoney(value){
    return Number((Number(value)||0).toFixed(2));
}

function generatePurchaseNo(){
    const latest = db.prepare(`
        SELECT purchase_no FROM purchases
        WHERE purchase_no LIKE 'PUR-%'
        ORDER BY id DESC LIMIT 1
    `).get();
    let next = 1;
    if(latest){
        const match=String(latest.purchase_no).match(/(\d+)$/);
        if(match) next=Number(match[1])+1;
    }
    return `PUR-${String(next).padStart(5,"0")}`;
}

router.get("/next-number",authSession.requireAuth,(req,res)=>{
    try{
        res.json({purchase_no:generatePurchaseNo()});
    }
    catch(error){
        res.status(500).json({message:"Could not generate purchase number"});
    }
});

router.get("/",authSession.requireAuth,(req,res)=>{
    try{
        const search=String(req.query.search||"").trim().toLowerCase();
        const status=String(req.query.status||"").trim();
        const from=String(req.query.from||"").trim();
        const to=String(req.query.to||"").trim();
        const purchaseNo=String(req.query.purchase_no||"").trim();
        const rows=db.prepare(`
            SELECT p.*,
                   COUNT(pi.id) AS product_count,
                   COALESCE(SUM(pi.quantity),0) AS total_quantity
            FROM purchases p
            LEFT JOIN purchase_items pi ON pi.purchase_id=p.id
            GROUP BY p.id
            ORDER BY p.purchase_date DESC,p.id DESC
        `).all();
        const filtered=rows.filter(row=>{
            const supplier=String(row.supplier_name||"").toLowerCase();
            if(search && !supplier.includes(search)){
                const matchesProduct=db.prepare(`
                    SELECT 1 FROM purchase_items
                    WHERE purchase_id=? AND lower(product_name) LIKE ?
                    LIMIT 1
                `).get(row.id,`%${search}%`);
                if(!matchesProduct) return false;
            }
            if(status && row.payment_status!==status) return false;
            if(from && row.purchase_date<from) return false;
            if(to && row.purchase_date>to) return false;
            if(purchaseNo && !String(row.purchase_no).toLowerCase().includes(purchaseNo.toLowerCase())) return false;
            return true;
        });
        res.json(filtered);
    }
    catch(error){
        console.error("Purchase history failed:",error);
        res.status(500).json({message:"Purchase history could not be loaded"});
    }
});

router.get("/:id",authSession.requireAuth,(req,res)=>{
    try{
        const purchase=db.prepare("SELECT * FROM purchases WHERE id=?").get(req.params.id);
        if(!purchase) return res.status(404).json({message:"Purchase not found"});
        const items=db.prepare("SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY id").all(purchase.id);
        res.json({purchase,items});
    }
    catch(error){
        res.status(500).json({message:"Purchase could not be loaded"});
    }
});

function validatePurchase(body){
    const supplierName=typeof body.supplier_name==="string"?body.supplier_name.trim(): "";
    const purchaseDate=typeof body.purchase_date==="string"?body.purchase_date.trim(): "";
    if(!supplierName) throw new Error("Supplier name is required");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) throw new Error("Purchase date is invalid");
    if(!Array.isArray(body.items) || body.items.length===0) throw new Error("Add at least one product");
    const status=["Pending","Paid","Partial"].includes(body.payment_status)?body.payment_status:"Pending";
    const normalizedItems=[];
    for(const item of body.items){
        const quantity=Number(item.quantity);
        const unitPrice=roundMoney(item.unit_price);
        const productName=typeof item.product_name==="string"?item.product_name.trim(): "";
        if(!productName) throw new Error("Product name is required");
        if(!Number.isInteger(quantity)||quantity<=0) throw new Error("Quantity must be a positive whole number");
        if(!Number.isFinite(unitPrice)||unitPrice<0) throw new Error("Invalid purchase price");
        normalizedItems.push({
            productId:Number.isInteger(Number(item.product_id))&&Number(item.product_id)>0?Number(item.product_id):null,
            productName,
            description:typeof item.description==="string"?item.description.trim(): "",
            quantity,
            unitPrice,
            total:roundMoney(quantity*unitPrice)
        });
    }
    return {
        purchaseDate,
        supplierName,
        supplierPhone:typeof body.supplier_phone==="string"?body.supplier_phone.trim(): "",
        supplierAddress:typeof body.supplier_address==="string"?body.supplier_address.trim(): "",
        status,
        paymentMethod:typeof body.payment_method==="string"?body.payment_method.trim(): "",
        referenceNo:typeof body.reference_no==="string"?body.reference_no.trim(): "",
        notes:typeof body.notes==="string"?body.notes.trim(): "",
        items:normalizedItems,
        total:roundMoney(normalizedItems.reduce((sum,item)=>sum+item.total,0))
    };
}

router.post("/",authSession.requireAuth,(req,res)=>{
    try{
        const data=validatePurchase(req.body);
        const purchaseNo=typeof req.body.purchase_no==="string"&&req.body.purchase_no.trim()
            ?req.body.purchase_no.trim()
            :generatePurchaseNo();
        const save=db.transaction(()=>{
            const result=db.prepare(`
                INSERT INTO purchases(
                    purchase_no,purchase_date,supplier_name,supplier_phone,supplier_address,
                    payment_status,payment_method,reference_no,notes,total_amount
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
            `).run(
                purchaseNo,data.purchaseDate,data.supplierName,data.supplierPhone,data.supplierAddress,
                data.status,data.paymentMethod,data.referenceNo,data.notes,data.total
            );
            const purchaseId=result.lastInsertRowid;
            for(const item of data.items){
                db.prepare(`
                    INSERT INTO purchase_items(
                        purchase_id,product_id,product_name,description,quantity,unit_price,total
                    ) VALUES(?,?,?,?,?,?,?)
                `).run(purchaseId,item.productId,item.productName,item.description,item.quantity,item.unitPrice,item.total);
                if(item.productId){
                    db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(item.quantity,item.productId);
                }
            }
            return purchaseId;
        });
        res.json({success:true,message:"Purchase saved",purchase_id:save(),purchase_no:purchaseNo});
    }
    catch(error){
        if(/UNIQUE constraint/.test(error.message)){
            return res.status(409).json({message:"Purchase number already exists"});
        }
        res.status(400).json({message:error.message||"Purchase could not be saved"});
    }
});

router.put("/:id",authSession.requireAuth,(req,res)=>{
    try{
        const data=validatePurchase(req.body);
        const purchase=db.prepare("SELECT * FROM purchases WHERE id=?").get(req.params.id);
        if(!purchase) return res.status(404).json({message:"Purchase not found"});
        const update=db.transaction(()=>{
            const oldItems=db.prepare("SELECT product_id,quantity FROM purchase_items WHERE purchase_id=?").all(purchase.id);
            for(const item of oldItems){
                if(item.product_id){
                    const reverse=db.prepare("UPDATE products SET stock=stock-? WHERE id=? AND stock>=?")
                        .run(item.quantity,item.product_id,item.quantity);
                    if(reverse.changes!==1){
                        throw new Error("Cannot edit purchase because stock is lower than the purchased quantity");
                    }
                }
            }
            db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(purchase.id);
            db.prepare(`
                UPDATE purchases SET purchase_date=?,supplier_name=?,supplier_phone=?,supplier_address=?,
                    payment_status=?,payment_method=?,reference_no=?,notes=?,total_amount=?
                WHERE id=?
            `).run(
                data.purchaseDate,data.supplierName,data.supplierPhone,data.supplierAddress,
                data.status,data.paymentMethod,data.referenceNo,data.notes,data.total,purchase.id
            );
            for(const item of data.items){
                db.prepare(`
                    INSERT INTO purchase_items(
                        purchase_id,product_id,product_name,description,quantity,unit_price,total
                    ) VALUES(?,?,?,?,?,?,?)
                `).run(purchase.id,item.productId,item.productName,item.description,item.quantity,item.unitPrice,item.total);
                if(item.productId){
                    db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(item.quantity,item.productId);
                }
            }
        });
        update();
        res.json({success:true,message:"Purchase updated"});
    }
    catch(error){
        res.status(400).json({message:error.message||"Purchase could not be updated"});
    }
});

router.delete("/:id",authSession.requireAdmin,(req,res)=>{
    try{
        const purchase=db.prepare("SELECT id FROM purchases WHERE id=?").get(req.params.id);
        if(!purchase) return res.status(404).json({message:"Purchase not found"});
        const remove=db.transaction(()=>{
            const items=db.prepare("SELECT product_id,quantity FROM purchase_items WHERE purchase_id=?").all(purchase.id);
            for(const item of items){
                if(item.product_id){
                    const update=db.prepare("UPDATE products SET stock=stock-? WHERE id=? AND stock>=?").run(item.quantity,item.product_id,item.quantity);
                    if(update.changes!==1){
                        throw new Error("Cannot delete purchase because stock is lower than the purchased quantity");
                    }
                }
            }
            db.prepare("DELETE FROM purchases WHERE id=?").run(purchase.id);
        });
        remove();
        res.json({success:true,message:"Purchase deleted"});
    }
    catch(error){
        res.status(409).json({success:false,message:error.message||"Purchase could not be deleted"});
    }
});

module.exports=router;
