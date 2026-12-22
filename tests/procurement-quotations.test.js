const assert=require("node:assert/strict");
const Module=require("node:module");
const path=require("node:path");
const fs=require("node:fs");
const {DatabaseSync}=require("node:sqlite");
const test=require("node:test");

const root=path.join(__dirname,"..");

function response(){
    return {
        statusCode:200,
        body:undefined,
        status(code){this.statusCode=code;return this},
        json(body){this.body=body;return this}
    };
}

function createRouteHarness(db,routeFile){
    const routes=new Map();
    const router={
        get(route,...handlers){routes.set(`GET ${route}`,handlers[handlers.length-1]);return router},
        post(route,...handlers){routes.set(`POST ${route}`,handlers[handlers.length-1]);return router},
        put(route,...handlers){routes.set(`PUT ${route}`,handlers[handlers.length-1]);return router},
        delete(route,...handlers){routes.set(`DELETE ${route}`,handlers[handlers.length-1]);return router}
    };
    if(typeof db.transaction!=="function"){
        db.transaction=callback=>()=> {
            db.exec("BEGIN");
            try{const result=callback();db.exec("COMMIT");return result}
            catch(error){db.exec("ROLLBACK");throw error}
        };
    }
    const auth={
        requireAuth:(req,res,next)=>next(),
        requireAdmin:(req,res,next)=>next()
    };
    const originalLoad=Module._load;
    Module._load=function(request,parent,isMain){
        if(request==="express")return {Router:()=>router};
        if(request==="../../db"&&parent.filename===routeFile)return db;
        if(request==="../../auth-session"&&parent.filename===routeFile)return auth;
        return originalLoad.call(this,request,parent,isMain);
    };
    try{
        delete require.cache[routeFile];
        require(routeFile);
    }
    finally{
        Module._load=originalLoad;
        delete require.cache[routeFile];
    }
    return routes;
}

function createDatabase(){
    const db=new DatabaseSync(":memory:");
    db.exec(`
        PRAGMA foreign_keys=ON;
        CREATE TABLE products(id INTEGER PRIMARY KEY AUTOINCREMENT,product_name TEXT,category TEXT,price REAL,gst REAL,stock INTEGER);
        CREATE TABLE purchases(
            id INTEGER PRIMARY KEY AUTOINCREMENT,purchase_no TEXT NOT NULL UNIQUE,purchase_date TEXT NOT NULL,
            supplier_name TEXT NOT NULL,supplier_phone TEXT,supplier_address TEXT,payment_status TEXT NOT NULL,
            payment_method TEXT,reference_no TEXT,notes TEXT,total_amount REAL NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE purchase_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,purchase_id INTEGER NOT NULL,product_id INTEGER,product_name TEXT NOT NULL,
            description TEXT,quantity INTEGER NOT NULL,unit_price REAL NOT NULL,total REAL NOT NULL,
            FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE
        );
        CREATE TABLE quotations(
            id INTEGER PRIMARY KEY AUTOINCREMENT,quotation_no TEXT NOT NULL UNIQUE,quotation_date TEXT NOT NULL,
            customer_name TEXT,phone TEXT,address TEXT,subtotal REAL NOT NULL,discount REAL NOT NULL,total REAL NOT NULL,
            notes TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT
        );
        CREATE TABLE quotation_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,quotation_id INTEGER NOT NULL,product_id INTEGER,product_name TEXT NOT NULL,
            quantity INTEGER NOT NULL,unit_price REAL NOT NULL,discount REAL NOT NULL,total REAL NOT NULL,
            FOREIGN KEY(quotation_id) REFERENCES quotations(id) ON DELETE CASCADE
        );
        INSERT INTO products(product_name,category,price,gst,stock) VALUES('Cable','Electrical',1180,18,10);
    `);
    return db;
}

test("purchase records calculate totals, adjust stock, edit, and delete",()=>{
    const db=createDatabase();
    const routeFile=path.join(root,"public","routes","purchases.js");
    const routes=createRouteHarness(db,routeFile);
    try{
        const created=response();
        routes.get("POST /")({
            body:{
                purchase_no:"PUR-00001",purchase_date:"2026-12-21",supplier_name:"Wholesale A",
                supplier_phone:"123",supplier_address:"Address",payment_status:"Paid",payment_method:"Cash",
                reference_no:"BILL-1",items:[
                    {product_id:1,product_name:"Cable",quantity:2,unit_price:500,description:"A"},
                    {product_id:null,product_name:"Tape",quantity:3,unit_price:25,description:"B"}
                ]
            }
        },created);
        assert.equal(created.statusCode,200);
        assert.equal(db.prepare("SELECT total_amount FROM purchases WHERE purchase_no='PUR-00001'").get().total_amount,1075);
        assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,12);

        const history=response();
        routes.get("GET /")({query:{search:"Wholesale"}},history);
        assert.equal(history.body.length,1);
        assert.equal(history.body[0].total_quantity,5);

        const updated=response();
        routes.get("PUT /:id")({
            params:{id:String(db.prepare("SELECT id FROM purchases WHERE purchase_no='PUR-00001'").get().id)},
            body:{
                purchase_date:"2026-12-22",supplier_name:"Wholesale A",payment_status:"Partial",
                items:[{product_id:1,product_name:"Cable",quantity:4,unit_price:550,description:"Updated"}]
            }
        },updated);
        assert.equal(updated.statusCode,200);
        assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,14);

        const deleted=response();
        routes.get("DELETE /:id")({
            params:{id:String(db.prepare("SELECT id FROM purchases WHERE purchase_no='PUR-00001'").get().id)}
        },deleted);
        assert.equal(deleted.statusCode,200);
        assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,10);
    }
    finally{db.close();}
});

test("quotations persist separately and contain no GST fields",()=>{
    const db=createDatabase();
    const routeFile=path.join(root,"public","routes","quotations.js");
    const routes=createRouteHarness(db,routeFile);
    try{
        const created=response();
        routes.get("POST /")({
            body:{
                quotation_no:"QT-00001",quotation_date:"2026-12-21",customer_name:"Customer One",
                phone:"555",address:"Address",discount:180,
                items:[
                    {product_id:1,product_name:"Cable",quantity:2,unit_price:1180,discount:0},
                    {product_id:null,product_name:"Tape",quantity:1,unit_price:590,discount:0}
                ]
            }
        },created);
        assert.equal(created.statusCode,200);
        const saved=db.prepare("SELECT subtotal,discount,total FROM quotations WHERE quotation_no='QT-00001'").get();
        assert.deepEqual({...saved},{subtotal:2950,discount:180,total:2770});
        const items=db.prepare("SELECT unit_price,total FROM quotation_items WHERE quotation_id=(SELECT id FROM quotations WHERE quotation_no='QT-00001')").all();
        assert.deepEqual(
            items.map(item=>({...item})),
            [{unit_price:1180,total:2360},{unit_price:590,total:590}]
        );
    }
    finally{db.close();}
});

test("new pages and navigation contain no quotation GST and expose required actions",()=>{
    const quotation=fs.readFileSync(path.join(root,"public","quotation-billing.html"),"utf8");
    const view=fs.readFileSync(path.join(root,"public","quotation-view.html"),"utf8");
    const navigation=fs.readFileSync(path.join(root,"public","navigation.js"),"utf8");
    assert.doesNotMatch(quotation,/GST|GST %|GST Amount/i);
    assert.doesNotMatch(view,/GST|GST %|GST Amount/i);
    assert.match(navigation,/Quotation Billing/);
    assert.match(navigation,/Purchasing/);
    assert.match(navigation,/Procurement/);
});
