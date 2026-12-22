const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const nodemailer = require("nodemailer");
const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");
const {roundMoney,calculatePrice,calculateLine} = require("../../pricing");

function escapeHtml(value){
    return String(value == null ? "" : value)
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;")
    .replace(/'/g,"&#039;");
}

const transporter =
nodemailer.createTransport({

service:"gmail",

auth:{

user: process.env.EMAIL_USER,

pass: process.env.EMAIL_PASS

}

});

console.log("Invoices Route Loaded");

const PAYMENT_METHODS = [
    "Cash",
    "UPI",
    "Card",
    "Bank Transfer",
    "Cheque",
    "Other",
    "Legacy / Unspecified"
];

function outstandingBalanceSql(alias = ""){
    const prefix = `${alias || "invoices"}.`;
    return `ROUND(MAX(
        COALESCE(${prefix}total,0)
        -COALESCE(${prefix}paid_amount,0)
        -COALESCE((
            SELECT SUM(r.return_amount)
            FROM invoice_return_receipts r
            WHERE r.invoice_no=${prefix}invoice_no
        ),0)
        -COALESCE((
            SELECT SUM(c.amount)
            FROM customer_credit_transactions c
            WHERE c.applied_to_invoice_no=${prefix}invoice_no
            AND NOT EXISTS(
                SELECT 1 FROM invoice_return_receipts r
                WHERE r.invoice_no=${prefix}invoice_no
            )
        ),0),
        0
    ),2)`;
}

function getLocalYearBounds(year){
    const start = new Date(year,0,1);
    const end = new Date(year+1,0,1);
    const toSqliteUtc = date=>date.toISOString().replace("T"," ").slice(0,19);
    return {
        startSql:toSqliteUtc(start),
        endSql:toSqliteUtc(end),
        startIso:start.toISOString(),
        endIso:end.toISOString()
    };
}

router.get("/all",authSession.requireAuth,(req,res)=>{

try{

const invoices =
db.prepare(
"SELECT * FROM invoices ORDER BY id DESC"
).all();

res.json(invoices);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Invoice Fetch Failed"
});

}

});

router.get("/history-documents",authSession.requireAuth,(req,res)=>{
    try{
        const ordinary = db.prepare(`
            SELECT invoice_no AS document_no,
                   customer_name,
                   phone,
                   total,
                   created_at,
                   'Ordinary' AS document_type,
                   invoice_no AS original_invoice_no
            FROM invoices
        `).all();

        let returned = [];
        if(req.session && req.session.role === "admin"){
            returned = db.prepare(`
                SELECT r.return_no AS document_no,
                       r.customer_name,
                       COALESCE(i.phone,'') AS phone,
                       r.return_amount AS total,
                       r.returned_at AS created_at,
                       'Returned' AS document_type,
                       r.invoice_no AS original_invoice_no
                FROM invoice_return_receipts r
                LEFT JOIN invoices i ON i.invoice_no=r.invoice_no
            `).all();
        }

        res.json([...ordinary,...returned].sort((first,second)=>{
            const firstDate = new Date(first.created_at || 0).getTime();
            const secondDate = new Date(second.created_at || 0).getTime();
            return secondDate-firstDate;
        }));
    }
    catch(error){
        console.error("Invoice history document fetch failed:",error);
        res.status(500).json({message:"Invoice History Fetch Failed"});
    }
});

router.get("/stats",authSession.requireAuth,(req,res)=>{

    try{

    res.setHeader("Cache-Control","no-store");

const result =
db.prepare(
`
SELECT
ROUND(IFNULL(SUM(total),0),2) AS totalSales,
COUNT(*) AS totalInvoices
FROM invoices
`
).get();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Stats Failed"
});

}

});

router.post("/", authSession.requireAuth, (req,res)=>{

try{

const {
invoice_no,
customer_name,
phone,
email,
address,
staff,
paid_amount,
payment_method,
items
} = req.body;

if(typeof customer_name !== "string" || !customer_name.trim()){
    return res.status(400).json({message:"Customer name is required"});
}
if(!invoice_no || typeof invoice_no !== "string"){
    return res.status(400).json({message:"Invalid invoice number"});
}
if(!Array.isArray(items) || items.length === 0){
    return res.status(400).json({message:"Add at least one product"});
}

const normalizedPaid = Number(paid_amount);
if(!Number.isFinite(normalizedPaid) || normalizedPaid < 0){
    return res.status(400).json({message:"Invalid paid amount"});
}
const paymentMethod = String(payment_method || "");
if(normalizedPaid > 0 && !PAYMENT_METHODS.slice(0,6).includes(paymentMethod)){
    return res.status(400).json({message:"Select a valid payment method"});
}

const existing =
db.prepare("SELECT id FROM invoices WHERE invoice_no=?").get(invoice_no);
if(existing){
    return res.status(409).json({message:"Invoice number already exists"});
}

const quantities = new Map();
const normalizedItems = [];
let total = 0;
let totalGST = 0;
let totalDiscount = 0;

for(const item of items){
    const productId = Number(item.product_id);
    const quantity = Number(item.quantity);
    const discount = Number(item.discount);

    if(!Number.isInteger(productId) || productId <= 0){
        return res.status(400).json({message:"Please Select Product"});
    }
    if(!Number.isInteger(quantity) || quantity <= 0){
        return res.status(400).json({message:"Invalid quantity"});
    }
    if(!Number.isFinite(discount) || discount < 0){
        return res.status(400).json({message:"Invalid discount"});
    }

    const productColumns = db.prepare("PRAGMA table_info(products)").all();
    const hasPriceMode = productColumns.some(column=>column.name==="price_includes_gst");
    const product =
    db.prepare(
        hasPriceMode
            ? "SELECT product_name, price, gst, stock, price_includes_gst FROM products WHERE id=?"
            : "SELECT product_name, price, gst, stock FROM products WHERE id=?"
    ).get(productId);

    if(!product){
        return res.status(400).json({message:"Please Select Product"});
    }
    const storedPrice = Number(product.price);
    if(!Number.isFinite(storedPrice) || storedPrice < 0){
        return res.status(400).json({message:"Invalid product price"});
    }

    const quantityNeeded =
    (quantities.get(productId) || 0) + quantity;
    quantities.set(productId, quantityNeeded);

    if(quantityNeeded > product.stock){
        return res.status(400).json({
            message:`Not Enough Stock for ${product.product_name}`
        });
    }

    const gstRate = Number(product.gst || 0);
    if(!Number.isFinite(gstRate) || gstRate < 0){
        return res.status(400).json({message:"Invalid product GST"});
    }
    let priceIncludesGst=hasPriceMode &&
        Number(product.price_includes_gst || 0)===1;
    let line;
    try{
        line=calculateLine(storedPrice,gstRate,quantity,discount,priceIncludesGst);
    }
    catch(error){
        return res.status(error.message==="Invalid discount"?400:400).json({
            message:error.message==="Invalid discount"?"Invalid discount":"Invalid product price"
        });
    }
    const gstAmount=line.gstAmount;
    const rowTotal=line.lineTotal;

    total = Number((total + rowTotal).toFixed(2));
    totalGST = Number((totalGST + gstAmount).toFixed(2));
    totalDiscount = Number((totalDiscount + discount).toFixed(2));

    normalizedItems.push({
        productId,
        productName: product.product_name,
        quantity,
        price: storedPrice,
        gst: gstRate,
        discount,
        total: rowTotal,
        priceIncludesGst
    });
}

if(normalizedPaid > total){
    return res.status(400).json({message:"Paid amount cannot exceed invoice total"});
}

const balanceAmount =
Number((total - normalizedPaid).toFixed(2));

const createInvoice =
db.transaction(()=>{
    db.prepare(`
        INSERT INTO invoices(
        invoice_no, customer_name, phone, email, address, staff,
        paid_amount, balance_amount, gst, discount, total
        )
        VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `).run(
        invoice_no,
        String(customer_name || ""),
        String(phone || ""),
        String(email || ""),
        String(address || ""),
        String(staff || ""),
        normalizedPaid,
        balanceAmount,
        totalGST,
        totalDiscount,
        total
    );

    if(normalizedPaid > 0){
        db.prepare(`
            INSERT INTO invoice_payment_transactions(
                invoice_no, amount, method, paid_at, source, created_by
            )
            VALUES(?,?,?,?,?,?)
        `).run(
            invoice_no,
            normalizedPaid,
            paymentMethod,
            new Date().toISOString(),
            "invoice",
            req.session && req.session.username || null
        );
    }

    for(const item of normalizedItems){
        const invoiceItemColumns=db.prepare("PRAGMA table_info(invoice_items)").all();
        if(invoiceItemColumns.some(column=>column.name==="price_includes_gst")){
            db.prepare(`
                INSERT INTO invoice_items(
                invoice_no, product_id, product_name, quantity, price, gst, discount, total, price_includes_gst
                )
                VALUES(?,?,?,?,?,?,?,?,?)
            `).run(
                invoice_no,item.productId,item.productName,item.quantity,
                item.price,item.gst,item.discount,item.total,
                item.priceIncludesGst?1:0
            );
        }
        else{
            db.prepare(`
                INSERT INTO invoice_items(
                invoice_no, product_id, product_name, quantity, price, gst, discount, total
                )
                VALUES(?,?,?,?,?,?,?,?)
            `).run(
                invoice_no,item.productId,item.productName,item.quantity,
                item.price,item.gst,item.discount,item.total
            );
        }

        const stockUpdate =
        db.prepare(`
            UPDATE products
            SET stock = stock - ?
            WHERE id=? AND stock >= ?
        `).run(item.quantity,item.productId,item.quantity);

        if(stockUpdate.changes !== 1){
            throw new Error("Concurrent stock update prevented invoice");
        }
    }
});

try{
    createInvoice();
}
catch(err){
    console.log(err);
    const stockConflict =
    err && err.message === "Concurrent stock update prevented invoice";
    return res.status(stockConflict ? 409 : 500).json({
        message:stockConflict
            ? "Invoice could not be saved due to stock or concurrent update"
            : "Invoice Save Failed"
    });
}

res.json({
message:"Invoice Saved"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Invoice Save Failed"
});

}

});

router.get("/dashboard-stats",authSession.requireAuth,(req,res)=>{

try{

res.setHeader("Cache-Control","no-store");

const result =
db.prepare(

`
SELECT

ROUND(IFNULL((
    SELECT SUM(total)
    FROM invoices
    WHERE DATE(created_at,'localtime')=DATE('now','localtime')
),0),2) AS dailySales,

ROUND(IFNULL((
    SELECT SUM(total)
    FROM invoices
    WHERE strftime('%Y-%m',created_at)=strftime('%Y-%m','now','localtime')
),0),2) AS monthlySales,

ROUND(IFNULL((
    SELECT SUM(${outstandingBalanceSql("i")})
    FROM invoices i
    WHERE DATE(i.created_at,'localtime')=DATE('now','localtime')
),0),2) AS dailyOutstanding,

ROUND(IFNULL((
    SELECT SUM(${outstandingBalanceSql("i")})
    FROM invoices i
    WHERE strftime('%Y-%m',i.created_at)=strftime('%Y-%m','now','localtime')
),0),2) AS monthlyOutstanding,

ROUND(IFNULL((
    SELECT SUM(amount)
    FROM invoice_payment_transactions
    WHERE method='Cash'
    AND paid_at IS NOT NULL
    AND DATE(paid_at,'localtime')=DATE('now','localtime')
),0),2) AS dailyCashCollected,

ROUND(IFNULL((
    SELECT SUM(amount)
    FROM invoice_payment_transactions
    WHERE method='Cash'
    AND paid_at IS NOT NULL
    AND strftime('%Y-%m',paid_at)=strftime('%Y-%m','now','localtime')
),0),2) AS monthlyCashCollected
`

).get();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Dashboard Stats Failed"
});

}

});

router.get("/sales-analytics",authSession.requireAuth,(req,res)=>{
    const currentDate = new Date();
    const rawYear = req.query.year;
    const rawMonth = req.query.month;
    const year = rawYear === undefined
        ? currentDate.getFullYear()
        : typeof rawYear === "string" && /^\d{4}$/.test(rawYear)
            ? Number(rawYear)
            : NaN;
    const month = rawMonth === undefined
        ? currentDate.getMonth()+1
        : typeof rawMonth === "string" && /^\d{1,2}$/.test(rawMonth)
            ? Number(rawMonth)
            : NaN;

    if(!Number.isInteger(year) || year < 1900 || year > 9998 ||
       !Number.isInteger(month) || month < 1 || month > 12){
        return res.status(400).json({message:"Select a valid sales year and month"});
    }

    try{
        const bounds = getLocalYearBounds(year);
        const invoices = db.prepare(`
            WITH period_invoices AS (
                SELECT *
                FROM invoices
                WHERE created_at>=? AND created_at<?
            ),
            return_totals AS (
                SELECT r.invoice_no,SUM(r.return_amount) AS return_amount
                FROM invoice_return_receipts r
                INNER JOIN period_invoices i ON i.invoice_no=r.invoice_no
                GROUP BY r.invoice_no
            ),
            credit_totals AS (
                SELECT c.applied_to_invoice_no,SUM(c.amount) AS credit_amount
                FROM customer_credit_transactions c
                INNER JOIN period_invoices i ON i.invoice_no=c.applied_to_invoice_no
                GROUP BY c.applied_to_invoice_no
            )
            SELECT
                date(i.created_at,'localtime') AS period,
                ROUND(SUM(COALESCE(i.total,0)),2) AS totalSales,
                ROUND(SUM(MAX(
                    COALESCE(i.total,0)
                    -COALESCE(i.paid_amount,0)
                    -COALESCE(r.return_amount,0)
                    -CASE WHEN r.invoice_no IS NULL
                        THEN COALESCE(c.credit_amount,0)
                        ELSE 0
                    END,
                    0
                )),2) AS outstanding
            FROM period_invoices i
            LEFT JOIN return_totals r ON r.invoice_no=i.invoice_no
            LEFT JOIN credit_totals c ON c.applied_to_invoice_no=i.invoice_no
            GROUP BY date(i.created_at,'localtime')
        `).all(bounds.startSql,bounds.endSql);

        const payments = db.prepare(`
            SELECT period,ROUND(SUM(amount),2) AS cashCollected
            FROM (
                SELECT date(p.paid_at,'localtime') AS period,p.amount
                FROM invoice_payment_transactions p
                INNER JOIN invoices i ON i.invoice_no=p.invoice_no
                WHERE p.method='Cash'
                AND p.paid_at>=? AND p.paid_at<?

                UNION ALL

                SELECT date(i.created_at,'localtime') AS period,p.amount
                FROM invoice_payment_transactions p
                INNER JOIN invoices i ON i.invoice_no=p.invoice_no
                WHERE p.method='Cash'
                AND p.source='legacy'
                AND p.paid_at IS NULL
                AND i.created_at>=? AND i.created_at<?
            )
            GROUP BY period
        `).all(bounds.startIso,bounds.endIso,bounds.startSql,bounds.endSql);

        const availableYears = db.prepare(`
            SELECT year
            FROM (
                SELECT CAST(strftime('%Y',created_at,'localtime') AS INTEGER) AS year
                FROM invoices
                WHERE created_at IS NOT NULL

                UNION

                SELECT CAST(strftime('%Y',p.paid_at,'localtime') AS INTEGER) AS year
                FROM invoice_payment_transactions p
                INNER JOIN invoices i ON i.invoice_no=p.invoice_no
                WHERE p.method='Cash' AND p.paid_at IS NOT NULL
            )
            WHERE year IS NOT NULL
            ORDER BY year DESC
        `).all().map(row=>Number(row.year));

        const invoiceByDate = new Map(invoices.map(row=>[row.period,row]));
        const cashByDate = new Map(payments.map(row=>[row.period,Number(row.cashCollected || 0)]));
        const dayCount = (Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000;
        const yearlyDays = [];
        for(let index=0;index<dayCount;index++){
            const date = new Date(year,0,index+1);
            const period = [
                String(date.getFullYear()).padStart(4,"0"),
                String(date.getMonth()+1).padStart(2,"0"),
                String(date.getDate()).padStart(2,"0")
            ].join("-");
            const invoice = invoiceByDate.get(period) || {};
            yearlyDays.push({
                period,
                day:date.getDate(),
                month:date.getMonth()+1,
                totalSales:Number(invoice.totalSales || 0),
                cashCollected:cashByDate.get(period) || 0,
                outstanding:Number(invoice.outstanding || 0)
            });
        }

        const monthNames = [
            "January","February","March","April","May","June",
            "July","August","September","October","November","December"
        ];
        const monthly = monthNames.map((name,index)=>{
            const values = yearlyDays.filter(day=>day.month===index+1);
            return {
                period:`${year}-${String(index+1).padStart(2,"0")}`,
                label:name,
                month:index+1,
                totalSales:Number(values.reduce((sum,day)=>sum+day.totalSales,0).toFixed(2)),
                cashCollected:Number(values.reduce((sum,day)=>sum+day.cashCollected,0).toFixed(2)),
                outstanding:Number(values.reduce((sum,day)=>sum+day.outstanding,0).toFixed(2))
            };
        });
        const daily = yearlyDays
            .filter(day=>day.month===month)
            .map(day=>({...day,label:String(day.day)}));
        const summarize = periods=>({
            totalSales:Number(periods.reduce((sum,row)=>sum+row.totalSales,0).toFixed(2)),
            cashCollected:Number(periods.reduce((sum,row)=>sum+row.cashCollected,0).toFixed(2)),
            outstanding:Number(periods.reduce((sum,row)=>sum+row.outstanding,0).toFixed(2))
        });

        const years = Array.from(new Set([
            ...availableYears,
            currentDate.getFullYear(),
            year
        ])).sort((first,second)=>second-first);

        res.json({
            year,
            month,
            years,
            summary:{
                month:summarize(daily),
                year:summarize(monthly)
            },
            daily,
            monthly
        });
    }
    catch(error){
        console.error("Sales analytics query failed:",error);
        res.status(500).json({message:"Sales analytics could not be loaded"});
    }
});

router.get("/full/:invoiceNo",authSession.requireAuth,(req,res)=>{

try{

const invoice =
db.prepare(

`
SELECT invoices.*,
${outstandingBalanceSql()} AS calculated_balance_amount
FROM invoices
WHERE invoice_no=?
`

).get(req.params.invoiceNo);

if(!invoice){
    return res.status(404).json({message:"Invoice not found"});
}

const items =
db.prepare(

`
SELECT *
FROM invoice_items
WHERE invoice_no=?
`

).all(req.params.invoiceNo);

const payments =
db.prepare(`
    SELECT id, amount, method, paid_at, source, created_at
    FROM invoice_payment_transactions
    WHERE invoice_no=?
    ORDER BY id
`).all(req.params.invoiceNo);

const returns =
db.prepare(`
    SELECT r.*
    FROM invoice_return_receipts r
    WHERE r.invoice_no=?
    ORDER BY r.returned_at DESC,r.id DESC
`).all(req.params.invoiceNo);

res.json({
invoice,
items,
payments,
returns
});
}
catch(err){

console.log(err);

res.status(500).json({
message:"Invoice Fetch Failed"
});

}

});

router.get("/return-bill/:returnNo",authSession.requireAdmin,(req,res)=>{
    try{
        const returnNo = req.params.returnNo;
        const returnReceipt = db.prepare(`
            SELECT r.*,
                   i.phone,
                   i.email,
                   i.address,
                   i.staff,
                   i.created_at AS original_invoice_date
            FROM invoice_return_receipts r
            LEFT JOIN invoices i ON i.invoice_no=r.invoice_no
            WHERE r.return_no=?
        `).get(returnNo);
        if(!returnReceipt){
            return res.status(404).json({message:"Return bill not found"});
        }

        const items = db.prepare(`
            SELECT iri.*,
                   ii.quantity AS original_quantity,
                   ii.product_name AS original_product_name
            FROM invoice_return_items iri
            LEFT JOIN invoice_items ii ON ii.id=iri.invoice_item_id
            WHERE iri.return_id=?
            ORDER BY iri.id
        `).all(returnReceipt.id);

        res.json({
            return_receipt:returnReceipt,
            items
        });
    }
    catch(error){
        console.error("Return bill fetch failed:",error);
        res.status(500).json({message:"Return Bill Fetch Failed"});
    }
});

router.get("/:invoiceNo/returns",authSession.requireAuth,(req,res)=>{
    try{
        const invoiceNo = req.params.invoiceNo;
        const items = db.prepare(`
            SELECT ii.*,
                COALESCE((
                    SELECT SUM(iri.quantity)
                    FROM invoice_return_items iri
                    JOIN invoice_return_receipts irr ON irr.id=iri.return_id
                    WHERE irr.invoice_no=? AND iri.invoice_item_id=ii.id
                ),0) AS returned_quantity
            FROM invoice_items ii
            WHERE ii.invoice_no=?
            ORDER BY ii.id
        `).all(invoiceNo,invoiceNo);
        const receipts = db.prepare(`
            SELECT * FROM invoice_return_receipts
            WHERE invoice_no=?
            ORDER BY returned_at DESC,id DESC
        `).all(invoiceNo);
        res.json({items,receipts});
    }
    catch(error){
        console.error("Return fetch failed:",error);
        res.status(500).json({message:"Return data could not be loaded"});
    }
});

router.post("/:invoiceNo/returns",authSession.requireAdmin,(req,res)=>{
    const invoiceNo = req.params.invoiceNo;
    const {items,reason,refund_method} = req.body;
    const allowedMethods = ["Cash","Customer Balance","Pending"];
    if(!Array.isArray(items) || items.length===0){
        return res.status(400).json({message:"Select at least one product to return"});
    }
    if(!allowedMethods.includes(String(refund_method))){
        return res.status(400).json({message:"Select a valid refund method"});
    }

    try{
        const invoice = db.prepare(
            "SELECT * FROM invoices WHERE invoice_no=?"
        ).get(invoiceNo);
        if(!invoice){
            return res.status(404).json({message:"Invoice not found"});
        }

        const normalized = [];
        let returnAmount = 0;
        for(const requested of items){
            const invoiceItemId = Number(requested.invoice_item_id);
            const quantity = Number(requested.quantity);
            if(!Number.isInteger(invoiceItemId) || invoiceItemId<=0 ||
               !Number.isInteger(quantity) || quantity<=0){
                return res.status(400).json({message:"Invalid return quantity or product"});
            }

            const item = db.prepare(`
                SELECT * FROM invoice_items
                WHERE id=? AND invoice_no=?
            `).get(invoiceItemId,invoiceNo);
            if(!item){
                return res.status(400).json({message:"The selected product is not from this invoice"});
            }

            const alreadyReturned = db.prepare(`
                SELECT COALESCE(SUM(iri.quantity),0) AS quantity
                FROM invoice_return_items iri
                JOIN invoice_return_receipts irr ON irr.id=iri.return_id
                WHERE irr.invoice_no=? AND iri.invoice_item_id=?
            `).get(invoiceNo,invoiceItemId).quantity;
            const remaining = Number(item.quantity)-Number(alreadyReturned);
            if(quantity>remaining){
                return res.status(400).json({
                    message:`Only ${remaining} unit(s) remain available to return for ${item.product_name}`
                });
            }

            const price = Number(item.price);
            const gstRate = Number(item.gst == null ? 0 : item.gst);
            const discount = Number(item.discount == null ? 0 : item.discount);
            const purchasedQuantity = Number(item.quantity);
            const proratedDiscount = purchasedQuantity>0
                ? discount*quantity/purchasedQuantity
                : 0;
            const priceIncludesGst=Number(item.price_includes_gst||0)===1;
            const amount = priceIncludesGst
                ? roundMoney(price*quantity-proratedDiscount)
                : roundMoney(price*quantity*(1+gstRate/100)-proratedDiscount);
            if(amount<0){
                return res.status(400).json({message:"Invalid return amount"});
            }
            returnAmount = Number((returnAmount+amount).toFixed(2));
            normalized.push({
                invoiceItemId,
                productId:Number(item.product_id),
                productName:item.product_name,
                quantity,
                unitPrice:price,
                gst:gstRate,
                discount:proratedDiscount,
                amount
            });
        }

        const processReturn = db.transaction(()=>{
            const existingReturnCount = db.prepare(
                "SELECT COUNT(*) AS count FROM invoice_return_receipts WHERE invoice_no=?"
            ).get(invoiceNo).count;
            const sequence = String(Number(existingReturnCount)+1).padStart(2,"0");
            const returnNo = `RET-${invoiceNo}-${sequence}`;
            const info = db.prepare(`
                INSERT INTO invoice_return_receipts(
                    return_no,invoice_no,customer_name,reason,refund_method,
                    return_amount,refund_amount,credit_amount,returned_at,created_by
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
            `).run(
                returnNo,invoiceNo,invoice.customer_name,
                String(reason || "").trim(),refund_method,
                returnAmount,
                refund_method==="Cash" ? returnAmount : 0,
                refund_method==="Customer Balance" || refund_method==="Pending" ? returnAmount : 0,
                new Date().toISOString(),
                req.session && req.session.username || null
            );
            const returnId = Number(info.lastInsertRowid);

            for(const returned of normalized){
                db.prepare(`
                    INSERT INTO invoice_return_items(
                        return_id,invoice_item_id,product_id,product_name,
                        quantity,unit_price,gst,discount,return_amount
                    ) VALUES(?,?,?,?,?,?,?,?,?)
                `).run(
                    returnId,returned.invoiceItemId,returned.productId,
                    returned.productName,returned.quantity,returned.unitPrice,
                    returned.gst,returned.discount,returned.amount
                );

                const stockResult = db.prepare(`
                    UPDATE products
                    SET stock=stock+?
                    WHERE id=?
                `).run(returned.quantity,returned.productId);
                if(stockResult.changes!==1){
                    throw new Error("Returned product no longer exists");
                }
            }

            if(refund_method==="Cash"){
                db.prepare(`
                    INSERT INTO invoice_payment_transactions(
                        invoice_no,amount,method,paid_at,source,created_by
                    ) VALUES(?,?,?,?,?,?)
                `).run(
                    invoiceNo,-returnAmount,"Cash",new Date().toISOString(),
                    "refund",req.session && req.session.username || null
                );
            }
            else if(refund_method==="Customer Balance"){
                let remainingCredit = returnAmount;
                const unpaidInvoices = db.prepare(`
                    SELECT invoice_no, ${outstandingBalanceSql()} AS balance_amount
                    FROM invoices
                    WHERE customer_name=?
                    AND ${outstandingBalanceSql()}>0
                    ORDER BY created_at,id
                `).all(invoice.customer_name);

                for(const dueInvoice of unpaidInvoices){
                    if(remainingCredit<=0) break;
                    const applied = Number(Math.min(remainingCredit,dueInvoice.balance_amount).toFixed(2));
                    if(applied<=0) continue;
                    db.prepare(`
                        INSERT INTO customer_credit_transactions(
                            customer_name,amount,applied_to_invoice_no,return_id,source
                        ) VALUES(?,?,?,?,?)
                    `).run(
                        invoice.customer_name,applied,dueInvoice.invoice_no,
                        returnId,"product_return_applied"
                    );
                    remainingCredit = Number((remainingCredit-applied).toFixed(2));
                }

                if(remainingCredit>0){
                    db.prepare(`
                        INSERT INTO customer_credit_transactions(
                            customer_name,amount,applied_to_invoice_no,return_id,source
                        ) VALUES(?,?,?,?,?)
                    `).run(
                        invoice.customer_name,remainingCredit,null,
                        returnId,"product_return_credit"
                    );
                }
            }
            else if(refund_method==="Pending"){
                db.prepare(`
                    INSERT INTO customer_credit_transactions(
                        customer_name,amount,applied_to_invoice_no,return_id,source
                    ) VALUES(?,?,?,?,?)
                `).run(
                    invoice.customer_name,returnAmount,null,
                    returnId,"pending_credit_note"
                );
            }

            return {returnNo,returnId,returnAmount};
        });

        const result=processReturn();
        res.json({
            message:"Product return recorded",
            return_no:result.returnNo,
            return_amount:result.returnAmount
        });
    }
    catch(error){
        console.error("Product return failed:",error);
        const stockError = error && error.message==="Returned product no longer exists";
        res.status(stockError?409:500).json({
            message:stockError?error.message:"Product return could not be saved"
        });
    }
});

router.put("/:invoiceNo",authSession.requireAdmin,(req,res)=>{
    const invoiceNo = req.params.invoiceNo;
    const {
        customer_name,
        phone,
        email,
        address,
        staff,
        items,
        payments
    } = req.body;

    if(typeof customer_name !== "string" || !customer_name.trim()){
        return res.status(400).json({message:"Customer name is required"});
    }
    if(!Array.isArray(items) || items.length === 0){
        return res.status(400).json({message:"Add at least one product"});
    }
    if(!Array.isArray(payments)){
        return res.status(400).json({message:"Payment history is required"});
    }

    try{
        const oldInvoice = db.prepare(
            "SELECT * FROM invoices WHERE invoice_no=?"
        ).get(invoiceNo);
        if(!oldInvoice){
            return res.status(404).json({message:"Invoice not found"});
        }

        const oldItems = db.prepare(
            "SELECT * FROM invoice_items WHERE invoice_no=? ORDER BY id"
        ).all(invoiceNo);
        const oldItemsById = new Map(
            oldItems.map(item=>[Number(item.id),item])
        );
        const oldPayments = db.prepare(`
            SELECT id, amount, method, paid_at, source
            FROM invoice_payment_transactions
            WHERE invoice_no=?
            ORDER BY id
        `).all(invoiceNo);
        const oldPaymentById = new Map(
            oldPayments.map(payment=>[Number(payment.id),payment])
        );
        const submittedPaymentIds = new Set();
        const normalizedPayments = [];

        for(const payment of payments){
            const amount = Number(payment.amount);
            const method = String(payment.method || "");
            const paidAt = payment.paid_at ? String(payment.paid_at) : null;
            if(!Number.isFinite(amount) || amount < 0 ||
               !PAYMENT_METHODS.includes(method)){
                return res.status(400).json({message:"Invalid payment details"});
            }
            if(paidAt && !Number.isFinite(Date.parse(paidAt))){
                return res.status(400).json({message:"Invalid payment date"});
            }

            if(payment.id !== undefined && payment.id !== null && payment.id !== ""){
                const paymentId = Number(payment.id);
                const existing = oldPaymentById.get(paymentId);
                if(!Number.isInteger(paymentId) || !existing ||
                   submittedPaymentIds.has(paymentId)){
                    return res.status(400).json({message:"Invalid payment history"});
                }
                submittedPaymentIds.add(paymentId);
                normalizedPayments.push({
                    id:paymentId,
                    amount,
                    method,
                    paidAt,
                    source:existing.source
                });
            }
            else{
                if(amount <= 0 || !PAYMENT_METHODS.slice(0,6).includes(method)){
                    return res.status(400).json({message:"Additional payments require a valid amount and method"});
                }
                normalizedPayments.push({
                    id:null,
                    amount,
                    method,
                    paidAt:paidAt || new Date().toISOString(),
                    source:"additional"
                });
            }
        }

        if(submittedPaymentIds.size !== oldPayments.length){
            return res.status(400).json({message:"Existing payment records cannot be removed"});
        }

        const normalizedItems = [];
        let total = 0;
        let totalGST = 0;
        let totalDiscount = 0;
        for(const item of items){
            const existingItem = item.preserve
                ? oldItemsById.get(Number(item.id))
                : null;
            if(item.preserve && !existingItem){
                return res.status(400).json({message:"Invalid invoice item"});
            }
            if(existingItem){
                normalizedItems.push({
                    productId:Number(existingItem.product_id),
                    productName:existingItem.product_name,
                    quantity:Number(existingItem.quantity),
                    price:Number(existingItem.price),
                    gst:existingItem.gst == null ? null : Number(existingItem.gst),
                    discount:existingItem.discount == null ? null : Number(existingItem.discount),
                    total:Number(existingItem.total),
                    priceIncludesGst:Number(existingItem.price_includes_gst||0)===1
                });
                total = Number((total + Number(existingItem.total)).toFixed(2));
                const existingQuantity=Number(existingItem.quantity);
                const existingPrice=Number(existingItem.price);
                const existingGst=Number(existingItem.gst||0);
                const existingMode=Number(existingItem.price_includes_gst||0)===1;
                if(existingMode){
                    const existingLine=roundMoney(existingPrice*existingQuantity);
                    const existingTaxable=existingGst===0
                        ?existingLine
                        :roundMoney(existingLine/(1+existingGst/100));
                    totalGST=roundMoney(totalGST+(existingLine-existingTaxable));
                }
                else{
                    totalGST += existingGst*existingPrice*existingQuantity/100;
                }
                totalDiscount += Number(existingItem.discount || 0);
                continue;
            }

            const productId = Number(item.product_id);
            const quantity = Number(item.quantity);
            const price = Number(item.price);
            const gst = Number(item.gst);
            const discount = Number(item.discount);
            if(!Number.isInteger(productId) || productId <= 0 ||
               !Number.isInteger(quantity) || quantity <= 0 ||
               !Number.isFinite(price) || price < 0 ||
               !Number.isFinite(gst) || gst < 0 ||
               !Number.isFinite(discount) || discount < 0){
                return res.status(400).json({message:"Invalid product, quantity, price, GST or discount"});
            }

            const productColumns=db.prepare("PRAGMA table_info(products)").all();
            const hasProductMode=productColumns.some(column=>column.name==="price_includes_gst");
            const product=db.prepare(
                hasProductMode
                    ? "SELECT product_name, price_includes_gst FROM products WHERE id=?"
                    : "SELECT product_name FROM products WHERE id=?"
            ).get(productId);
            if(!product){
                return res.status(400).json({message:"A selected product no longer exists"});
            }

            let priceIncludesGst = item.price_includes_gst === true ||
                (hasProductMode ? Number(product.price_includes_gst || 0)===1 : false);
            let line;
            try{
                line=calculateLine(price,gst,quantity,discount,priceIncludesGst);
            }
            catch(error){
                return res.status(400).json({
                    message:error.message==="Invalid discount"
                        ?"Discount cannot exceed the product total"
                        :"Invalid product, quantity, price, GST or discount"
                });
            }
            const gstAmount=line.gstAmount;
            const lineTotal=line.lineTotal;
            total = Number((total + lineTotal).toFixed(2));
            totalGST = Number((totalGST + gstAmount).toFixed(2));
            totalDiscount = Number((totalDiscount + discount).toFixed(2));
            normalizedItems.push({
                productId,
                productName:product.product_name,
                quantity,
                price,
                gst,
                discount,
                total:lineTotal,
                priceIncludesGst,
                originalItemId:item.id ? Number(item.id) : null
            });
        }

        const totalPaid = Number(normalizedPayments
            .reduce((sum,payment)=>sum + payment.amount,0)
            .toFixed(2));
        if(totalPaid > total){
            return res.status(400).json({message:"Paid amount cannot exceed invoice total"});
        }
        const balance = Number((total - totalPaid).toFixed(2));

        const oldItemQuantities = new Map();
        const newItemQuantities = new Map();
        oldItems.forEach(item=>{
            const id = Number(item.product_id);
            oldItemQuantities.set(id,(oldItemQuantities.get(id) || 0) + Number(item.quantity));
        });
        normalizedItems.forEach(item=>{
            newItemQuantities.set(
                item.productId,
                (newItemQuantities.get(item.productId) || 0) + item.quantity
            );
        });

        const oldValues = {
            customer_name:oldInvoice.customer_name,
            phone:oldInvoice.phone,
            email:oldInvoice.email,
            address:oldInvoice.address,
            staff:oldInvoice.staff,
            total:oldInvoice.total,
            paid_amount:oldInvoice.paid_amount,
            balance_amount:oldInvoice.balance_amount,
            gst:oldInvoice.gst,
            discount:oldInvoice.discount,
            items:oldItems,
            payments:oldPayments
        };
        const newValues = {
            customer_name:customer_name.trim(),
            phone:String(phone || ""),
            email:String(email || ""),
            address:String(address || ""),
            staff:String(staff || ""),
            total,
            paid_amount:totalPaid,
            balance_amount:balance,
            gst:totalGST,
            discount:totalDiscount,
            items:normalizedItems,
            payments:normalizedPayments
        };

        const saveChanges = db.transaction(()=>{
            const currentInvoice = db.prepare(
                "SELECT id FROM invoices WHERE invoice_no=?"
            ).get(invoiceNo);
            if(!currentInvoice){
                throw new Error("Invoice not found");
            }

            for(const productId of new Set([
                ...oldItemQuantities.keys(),
                ...newItemQuantities.keys()
            ])){
                const oldQuantity = oldItemQuantities.get(productId) || 0;
                const newQuantity = newItemQuantities.get(productId) || 0;
                const product = db.prepare(
                    "SELECT stock FROM products WHERE id=?"
                ).get(productId);
                if(!product){
                    if(newQuantity > 0 && newQuantity !== oldQuantity){
                        throw new Error("A selected product no longer exists");
                    }
                    continue;
                }
                const stockUpdate = db.prepare(`
                    UPDATE products
                    SET stock=stock+?-?
                    WHERE id=? AND stock+? >= ?
                `).run(oldQuantity,newQuantity,productId,oldQuantity,newQuantity);
                if(stockUpdate.changes !== 1){
                    throw new Error("Not enough stock for the edited invoice");
                }
            }

            db.prepare(`
                UPDATE invoices
                SET customer_name=?, phone=?, email=?, address=?, staff=?,
                    paid_amount=?, balance_amount=?, gst=?, discount=?, total=?
                WHERE invoice_no=?
            `).run(
                newValues.customer_name,
                newValues.phone,
                newValues.email,
                newValues.address,
                newValues.staff,
                totalPaid,
                balance,
                totalGST,
                totalDiscount,
                total,
                invoiceNo
            );

            db.prepare("DELETE FROM invoice_items WHERE invoice_no=?").run(invoiceNo);
            for(const item of normalizedItems){
                const invoiceItemColumns=db.prepare("PRAGMA table_info(invoice_items)").all();
                if(invoiceItemColumns.some(column=>column.name==="price_includes_gst")){
                    db.prepare(`
                        INSERT INTO invoice_items(
                            invoice_no,product_id,product_name,quantity,price,gst,discount,total,price_includes_gst
                        ) VALUES(?,?,?,?,?,?,?,?,?)
                    `).run(
                        invoiceNo,item.productId,item.productName,item.quantity,
                        item.price,item.gst,item.discount,item.total,
                        item.priceIncludesGst?1:0
                    );
                }
                else{
                    db.prepare(`
                        INSERT INTO invoice_items(
                            invoice_no,product_id,product_name,quantity,price,gst,discount,total
                        ) VALUES(?,?,?,?,?,?,?,?)
                    `).run(
                        invoiceNo,item.productId,item.productName,item.quantity,
                        item.price,item.gst,item.discount,item.total
                    );
                }
            }

            for(const payment of normalizedPayments){
                if(payment.id === null){
                    db.prepare(`
                        INSERT INTO invoice_payment_transactions(
                            invoice_no,amount,method,paid_at,source,created_by
                        ) VALUES(?,?,?,?,?,?)
                    `).run(
                        invoiceNo,payment.amount,payment.method,payment.paidAt,
                        payment.source,req.session && req.session.username || null
                    );
                    continue;
                }

                const oldPayment = oldPaymentById.get(payment.id);
                const changed = Number(oldPayment.amount) !== payment.amount ||
                    oldPayment.method !== payment.method ||
                    (oldPayment.paid_at || null) !== payment.paidAt;
                if(!changed){
                    continue;
                }

                db.prepare(`
                    INSERT INTO invoice_payment_history(
                        payment_id,invoice_no,old_amount,new_amount,old_method,new_method,
                        old_paid_at,new_paid_at,modified_by
                    ) VALUES(?,?,?,?,?,?,?,?,?)
                `).run(
                    payment.id,invoiceNo,oldPayment.amount,payment.amount,
                    oldPayment.method,payment.method,oldPayment.paid_at || null,
                    payment.paidAt,req.session && req.session.username || null
                );
                db.prepare(`
                    UPDATE invoice_payment_transactions
                    SET amount=?,method=?,paid_at=?
                    WHERE id=? AND invoice_no=?
                `).run(payment.amount,payment.method,payment.paidAt,payment.id,invoiceNo);
            }

            db.prepare(`
                INSERT INTO invoice_edit_history(
                    invoice_no,old_values,new_values,modified_by
                ) VALUES(?,?,?,?)
            `).run(
                invoiceNo,JSON.stringify(oldValues),JSON.stringify(newValues),
                req.session && req.session.username || null
            );
        });

        saveChanges();
        res.json({message:"Invoice Updated",invoice_no:invoiceNo,total,paid_amount:totalPaid,balance_amount:balance});
    }
    catch(error){
        console.error("Invoice edit failed:",error);
        const stockError = error && error.message === "Not enough stock for the edited invoice";
        res.status(stockError ? 409 : 500).json({
            message:stockError ? error.message : "Invoice Update Failed"
        });
    }
});



router.get(
"/customer-balances",
authSession.requireAuth,
(req,res)=>{

try{

const result =
db.prepare(`
SELECT
customer_name,
ROUND(SUM(balance_amount),2) AS total_balance
FROM (
    SELECT customer_name, ${outstandingBalanceSql()} AS balance_amount
    FROM invoices
)
WHERE balance_amount > 0
GROUP BY customer_name
ORDER BY customer_name
`).all();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Customer Balance Fetch Failed"
});

}

});

router.get(
"/customer-balances/:customer",
authSession.requireAuth,
(req,res)=>{

try{

const result =
db.prepare(
`
SELECT
invoice_no,
${outstandingBalanceSql()} AS balance_amount
FROM invoices
WHERE customer_name=?
AND ${outstandingBalanceSql()} > 0
ORDER BY created_at, id
`
).all(req.params.customer);

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Customer Balance Fetch Failed"
});

}

});

router.post(
"/update-payment",
authSession.requireAuth,
(req,res)=>{

const {
invoice_no,
payment,
payment_method
} = req.body;

try{
const method = String(payment_method || "Legacy / Unspecified");
const normalizedPayment = Number(payment);
if(!invoice_no || !Number.isFinite(normalizedPayment) || normalizedPayment <= 0 ||
   !PAYMENT_METHODS.includes(method)){
    return res.status(400).json({message:"Enter a valid payment amount"});
}
const roundedPayment =
Number(normalizedPayment.toFixed(2));
if(roundedPayment <= 0){
    return res.status(400).json({message:"Enter a valid payment amount"});
}

const invoice =
db.prepare(
"SELECT total, paid_amount FROM invoices WHERE invoice_no=?"
).get(invoice_no);
if(!invoice){
    return res.status(404).json({message:"Invoice not found"});
}

const balance = Math.max(
0,
Number((Number(invoice.total || 0) - Number(invoice.paid_amount || 0)).toFixed(2))
);
if(roundedPayment > balance){
    return res.status(400).json({
        message:"Payment cannot be greater than balance amount"
    });
}

const recordPayment = db.transaction(()=>{
    const result = db.prepare(`
    UPDATE invoices
    SET paid_amount=ROUND(COALESCE(paid_amount,0)+?,2),
    balance_amount=MAX(0,ROUND(COALESCE(total,0)-(COALESCE(paid_amount,0)+?),2))
    WHERE invoice_no=?
    AND ROUND(COALESCE(total,0)-COALESCE(paid_amount,0),2) >= ?
    `).run(roundedPayment,roundedPayment,invoice_no,roundedPayment);
    if(result.changes !== 1){
        return false;
    }

    db.prepare(`
        INSERT INTO invoice_payment_transactions(
            invoice_no,amount,method,paid_at,source,created_by
        ) VALUES(?,?,?,?,?,?)
    `).run(
        invoice_no,
        roundedPayment,
        method,
        new Date().toISOString(),
        "additional",
        req.session && req.session.username || null
    );
    return true;
});

if(!recordPayment()){
    return res.status(409).json({message:"Payment could not be updated"});
}

res.json({
message:"Payment Updated"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Payment Update Failed"
});

}

});

router.get(
"/outstanding-total",
authSession.requireAuth,
(req,res)=>{

try{

const result =
db.prepare(`
SELECT
ROUND(
IFNULL(
SUM(${outstandingBalanceSql()}),
0
),2
) AS outstanding
FROM invoices
`).get();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Outstanding Total Failed"
});

}

});

router.get(
"/pending-customers",
authSession.requireAuth,
(req,res)=>{

try{

const result =
db.prepare(

`
SELECT
COUNT(
DISTINCT customer_name
) AS pendingCustomers

FROM invoices

WHERE ${outstandingBalanceSql()} > 0
AND customer_name <> ''
`

).get();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Pending Customers Failed"
});

}

});

router.get("/email/:invoiceNo", authSession.requireAuth, async (req,res)=>{

try{

const invoiceNo = req.params.invoiceNo;

const invoice =
db.prepare(`
SELECT invoices.*,
${outstandingBalanceSql()} AS calculated_balance_amount
FROM invoices
WHERE invoice_no=?
`).get(invoiceNo);

if(!invoice){

return res.json({
message:"Invoice Not Found"
});

}

const customer =
invoice.customer_name;

const total =
invoice.total;

const items =
db.prepare(`
SELECT *
FROM invoice_items
WHERE invoice_no=?
`).all(invoiceNo);

let productRows = "";

items.forEach(item=>{
const storedPrice=Number(item.price||0);
const gstRate=Number(item.gst||0);
const mode=Number(item.price_includes_gst||0)===1;
let displayValues;
try{
displayValues=calculatePrice(storedPrice,gstRate,mode);
}
catch(error){
displayValues={taxableValue:storedPrice,gstAmount:0,inclusivePrice:storedPrice};
}
productRows += `
<tr>
<td>${escapeHtml(item.product_name)}</td>
<td>${item.quantity}</td>
<td>₹${displayValues.taxableValue.toFixed(2)}</td>
<td>${gstRate.toFixed(2)}%</td>
<td>₹${(displayValues.gstAmount*Number(item.quantity||0)).toFixed(2)}</td>
<td>₹${Number(item.total).toFixed(2)}</td>
</tr>
`;

});

await transporter.sendMail({

from: process.env.EMAIL_USER,

to: invoice.email,

subject: `Invoice #${invoice.invoice_no}`,

html: `

<div style="font-family:Arial;padding:20px;background:#f5f5f5;">

<div style="
background:#0d6efd;
color:white;
padding:20px;
text-align:center;
border-radius:10px 10px 0 0;
">

<h1>Billing Pro</h1>

</div>

<div style="
background:white;
padding:20px;
border-radius:0 0 10px 10px;
">

<h2>Hello ${escapeHtml(customer)}</h2>

<p>
Thank you for your purchase.
</p>

<h3 style="
background:#f8f9fa;
padding:10px;
border-left:4px solid #0d6efd;
">
Invoice Summary
</h3>

<table
width="100%"
border="1"
cellpadding="10"
style="border-collapse:collapse;"
>

<tr>
<td><b>Invoice No</b></td>
<td>${escapeHtml(invoice.invoice_no)}</td>
</tr>

<tr>
<td><b>Customer</b></td>
<td>${escapeHtml(invoice.customer_name)}</td>
</tr>

<tr>
<td><b>GST</b></td>
<td>${invoice.gst}%</td>
</tr>

<tr>
<td><b>Discount</b></td>
<td>₹${Number(invoice.discount).toFixed(2)}</td>
</tr>

<tr>
<td><b>Total Amount</b></td>
<td>₹${Number(invoice.total).toFixed(2)}</td>
</tr>

<tr>
<td><b>Paid Amount</b></td>
<td>₹${Number(invoice.paid_amount).toFixed(2)}</td>
</tr>

<tr>
<td><b>Balance Amount</b></td>
<td>₹${Number(invoice.calculated_balance_amount).toFixed(2)}</td>
</tr>

</table>

<br>
<hr>

<h3 style="
background:#f8f9fa;
padding:10px;
border-left:4px solid #198754;
">
Purchased Products
</h3>

<table
width="100%"
border="1"
cellpadding="10"
style="border-collapse:collapse;"
>

<tr>
<th>Product</th>
<th>Qty</th>
<th>Actual Price</th>
<th>GST %</th>
<th>GST Amount</th>
<th>Total</th>
</tr>

${productRows}

</table>

<br>


<br>

<p>
Regards,<br>
Billing Pro Team
</p>

</div>

</div>
`

});

res.json({
message:"Email Sent Successfully"
});

}
catch(err){

console.log("EMAIL ERROR:", err);

res.status(500).json({
message: err.message
});

}

}); // router.get callback

router.get(
"/export-all-excel",
authSession.requireAuth,
async (req,res)=>{

const workbook =
new ExcelJS.Workbook();

const sheet =
workbook.addWorksheet(
"All Invoices"
);

sheet.columns = [

{header:"Invoice No",key:"invoice_no",width:20},
{header:"Date",key:"date",width:15},
{header:"Time",key:"time",width:15},
{header:"Customer Name",key:"customer_name",width:25},
{header:"Phone",key:"phone",width:20},
{header:"Email",key:"email",width:30},
{header:"Address",key:"address",width:30},
{header:"Staff",key:"staff",width:20},
{header:"Product",key:"product_name",width:25},
{header:"Qty",key:"quantity",width:10},
{header:"Price",key:"price",width:15},
{header:"GST",key:"gst",width:10},
{header:"Discount",key:"discount",width:15},
{header:"Item Total",key:"item_total",width:15},
{header:"Invoice Total",key:"invoice_total",width:15},
{header:"Paid Amount",key:"paid_amount",width:15},
{header:"Balance Amount",key:"balance_amount",width:15}

];

try{

const result =
db.prepare(

`
SELECT

i.invoice_no,

DATE(i.created_at) AS date,

TIME(i.created_at) AS time,

i.customer_name,
i.phone,
i.email,
i.address,
i.staff,

ii.product_name,
ii.quantity,
ii.price,

i.gst,
i.discount,

ii.total AS item_total,

i.total AS invoice_total,

i.paid_amount,

${outstandingBalanceSql("i")} AS balance_amount

FROM invoices i

LEFT JOIN invoice_items ii

ON i.invoice_no = ii.invoice_no

ORDER BY i.created_at DESC
`

).all();

result.forEach(row=>{

sheet.addRow(row);

});

res.setHeader(
"Content-Type",
"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
);

res.setHeader(
"Content-Disposition",
'attachment; filename="All-Invoices.xlsx"'
);

await workbook.xlsx.write(res);

res.end();

}
catch(err){

console.log(err);

res.status(500).json({
message:"Excel Export Failed"
});

}

});

module.exports = router;