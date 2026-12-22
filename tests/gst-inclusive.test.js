const assert=require("node:assert/strict");
const fs=require("node:fs");
const Module=require("node:module");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const test=require("node:test");

const root=path.join(__dirname,"..");
const invoiceRoutePath=path.join(root,"public","routes","invoices.js");
const productRoutePath=path.join(root,"public","routes","products.js");
const {calculatePrice,calculateLine}=require(path.join(root,"pricing"));

function response(){
    return {
        statusCode:200,
        body:undefined,
        status(code){ this.statusCode=code; return this; },
        json(body){ this.body=body; return this; }
    };
}

function createRouteHarness(db,routePath){
    const routes=new Map();
    if(typeof db.transaction!=="function"){
        db.transaction=callback=>()=> {
            db.exec("BEGIN");
            try{
                const result=callback();
                db.exec("COMMIT");
                return result;
            }
            catch(error){
                db.exec("ROLLBACK");
                throw error;
            }
        };
    }
    const router={
        get(route,...handlers){routes.set(`GET ${route}`,handlers[handlers.length-1]);return router},
        post(route,...handlers){routes.set(`POST ${route}`,handlers[handlers.length-1]);return router},
        put(route,...handlers){routes.set(`PUT ${route}`,handlers[handlers.length-1]);return router},
        delete(route,...handlers){routes.set(`DELETE ${route}`,handlers[handlers.length-1]);return router}
    };
    const originalLoad=Module._load;
    Module._load=function(request,parent,isMain){
        if(request==="express") return {Router:()=>router};
        if(request==="exceljs") return {Workbook:class {}};
        if(request==="pdfkit") return class {};
        if(request==="nodemailer") return {createTransport:()=>({sendMail:async()=>{}})};
        if(request==="../../db" && parent.filename===routePath) return db;
        if(request==="../../auth-session" && parent.filename===routePath){
            return {requireAuth:(req,res,next)=>next(),requireAdmin:(req,res,next)=>next()};
        }
        if(request==="../../pricing" && parent.filename===routePath){
            return require(path.join(root,"pricing"));
        }
        return originalLoad.call(this,request,parent,isMain);
    };
    try{
        delete require.cache[routePath];
        require(routePath);
    }
    finally{
        Module._load=originalLoad;
        delete require.cache[routePath];
    }
    return routes;
}

test("GST-inclusive price extraction is exact for 1180 and 590",()=>{
    assert.deepEqual(calculatePrice(1180,18,true),{
        inclusivePrice:1180,
        taxableValue:1000,
        gstAmount:180
    });
    assert.deepEqual(calculatePrice(590,18,true),{
        inclusivePrice:590,
        taxableValue:500,
        gstAmount:90
    });
    assert.deepEqual(calculateLine(1180,18,2,0,true),{
        taxableValue:2000,
        gstAmount:360,
        discount:0,
        lineTotal:2360
    });
});

test("Billing display extracts actual price and GST amount without changing the inclusive total",()=>{
    const values1180=calculateLine(1180,18,1,0,true);
    assert.equal(values1180.taxableValue,1000);
    assert.equal(values1180.gstAmount,180);
    assert.equal(values1180.lineTotal,1180);

    const discounted=calculateLine(1180,18,2,100,true);
    assert.equal(discounted.taxableValue,2000);
    assert.equal(discounted.gstAmount,360);
    assert.equal(discounted.lineTotal,2260);

    const legacy=calculateLine(1000,18,1,0,false);
    assert.equal(legacy.taxableValue,1000);
    assert.equal(legacy.gstAmount,180);
    assert.equal(legacy.lineTotal,1180);
});

test("legacy exclusive products remain unchanged while inclusive products do not add GST twice",()=>{
    assert.deepEqual(calculateLine(1000,18,1,0,false),{
        taxableValue:1000,
        gstAmount:180,
        discount:0,
        lineTotal:1180
    });
    assert.deepEqual(calculateLine(1180,18,1,0,true),{
        taxableValue:1000,
        gstAmount:180,
        discount:0,
        lineTotal:1180
    });
});

test("new invoices and edits use snapshot pricing and legacy invoices keep their snapshots",()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(
            id INTEGER PRIMARY KEY,
            product_name TEXT,
            category TEXT,
            price REAL,
            gst REAL,
            stock INTEGER,
            price_includes_gst INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE invoices(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT UNIQUE,
            customer_name TEXT,
            phone TEXT,
            email TEXT,
            address TEXT,
            staff TEXT,
            paid_amount REAL,
            balance_amount REAL,
            gst REAL,
            discount REAL,
            total REAL,
            created_at TEXT
        );
        CREATE TABLE invoice_items(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT,
            product_id INTEGER,
            product_name TEXT,
            quantity INTEGER,
            price REAL,
            gst REAL,
            discount REAL,
            total REAL,
            price_includes_gst INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE invoice_payment_transactions(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT,
            amount REAL,
            method TEXT,
            paid_at TEXT,
            source TEXT,
            created_at TEXT,
            created_by TEXT
        );
        INSERT INTO products(id,product_name,category,price,gst,stock,price_includes_gst)
        VALUES(1,'Inclusive','Test',1180,18,10,1),
              (2,'Legacy','Test',1000,18,10,0);
    `);
    try{
        const routes=createRouteHarness(db,invoiceRoutePath);
        const create=res=>{
            routes.get("POST /")({
                body:{
                    invoice_no:"INV-GST-NEW",
                    customer_name:"Test Customer",
                    paid_amount:1180,
                    payment_method:"Cash",
                    items:[{product_id:1,quantity:1,discount:0}]
                },
                session:{username:"admin"}
            },res);
        };
        const created=response();
        create(created);
        assert.equal(created.statusCode,200);
        assert.deepEqual({...db.prepare(`
            SELECT i.total,i.gst,ii.price,ii.gst AS item_gst,ii.price_includes_gst
            FROM invoices i JOIN invoice_items ii ON ii.invoice_no=i.invoice_no
            WHERE i.invoice_no='INV-GST-NEW'
        `).get()},{
            total:1180,
            gst:180,
            price:1180,
            item_gst:18,
            price_includes_gst:1
        });

        db.prepare("UPDATE products SET price=590,gst=18,price_includes_gst=1 WHERE id=1").run();
        const oldItem=db.prepare("SELECT * FROM invoice_items WHERE invoice_no='INV-GST-NEW'").get();
        assert.equal(oldItem.price,1180);
        assert.equal(oldItem.gst,18);
        assert.equal(oldItem.total,1180);
        assert.equal(oldItem.price_includes_gst,1);

        const legacy=response();
        routes.get("POST /")({
            body:{
                invoice_no:"INV-LEGACY",
                customer_name:"Test Customer",
                paid_amount:1180,
                payment_method:"Cash",
                items:[{product_id:2,quantity:1,discount:0}]
            },
            session:{username:"admin"}
        },legacy);
        assert.equal(legacy.statusCode,200);
        assert.equal(db.prepare("SELECT total,gst FROM invoices WHERE invoice_no='INV-LEGACY'").get().total,1180);
    }
    finally{
        db.close();
    }
});

test("product edit updates one row and stores a newly entered inclusive price",()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(
            id INTEGER PRIMARY KEY,
            product_name TEXT,
            category TEXT,
            price REAL,
            gst REAL,
            stock INTEGER,
            price_includes_gst INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO products(id,product_name,category,price,gst,stock,price_includes_gst)
        VALUES(1,'Old Name','Old',1000,18,5,0);
    `);
    try{
        const routes=createRouteHarness(db,productRoutePath);
        const updated=response();
        routes.get("PUT /:id")({
            params:{id:"1"},
            body:{product_name:"New Name",category:"New",price:590,gst:18,stock:7}
        },updated);
        assert.equal(updated.statusCode,200);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM products").get().count,1);
        const product=db.prepare("SELECT product_name,category,price,gst,stock,price_includes_gst FROM products WHERE id=1").get();
        assert.deepEqual({...product},{
            product_name:"New Name",
            category:"New",
            price:590,
            gst:18,
            stock:7,
            price_includes_gst:1
        });
    }
    finally{
        db.close();
    }
});
