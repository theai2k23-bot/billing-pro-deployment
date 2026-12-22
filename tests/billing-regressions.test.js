const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");

const root = path.join(__dirname, "..");
const invoiceRoutePath = path.join(root, "public", "routes", "invoices.js");

function createInvoiceRoutes(db){
    const routes = new Map();
    if(typeof db.transaction !== "function"){
        db.transaction = callback=>()=>{
            db.exec("BEGIN");
            try{
                const result = callback();
                db.exec("COMMIT");
                return result;
            }
            catch(error){
                db.exec("ROLLBACK");
                throw error;
            }
        };
    }
    if(typeof db.exec === "function"){
        db.exec(`
            CREATE TABLE IF NOT EXISTS invoice_payment_transactions(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                invoice_no TEXT,
                amount REAL,
                method TEXT,
                paid_at TEXT,
                source TEXT,
                created_at TEXT,
                created_by TEXT
            );
            CREATE TABLE IF NOT EXISTS invoice_payment_history(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_id INTEGER,
                invoice_no TEXT,
                old_amount REAL,
                new_amount REAL,
                old_method TEXT,
                new_method TEXT,
                old_paid_at TEXT,
                new_paid_at TEXT,
                modified_by TEXT,
                modified_at TEXT
            );
            CREATE TABLE IF NOT EXISTS invoice_edit_history(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                invoice_no TEXT,
                old_values TEXT,
                new_values TEXT,
                modified_by TEXT,
                modified_at TEXT
            );
            CREATE TABLE IF NOT EXISTS invoice_return_receipts(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                return_no TEXT UNIQUE,
                invoice_no TEXT,
                customer_name TEXT,
                reason TEXT,
                refund_method TEXT,
                return_amount REAL,
                refund_amount REAL,
                credit_amount REAL,
                returned_at TEXT,
                created_by TEXT
            );
            CREATE TABLE IF NOT EXISTS invoice_return_items(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                return_id INTEGER,
                invoice_item_id INTEGER,
                product_id INTEGER,
                product_name TEXT,
                quantity INTEGER,
                unit_price REAL,
                gst REAL,
                discount REAL,
                return_amount REAL
            );
            CREATE TABLE IF NOT EXISTS customer_credit_transactions(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                customer_name TEXT,
                amount REAL,
                applied_to_invoice_no TEXT,
                return_id INTEGER,
                source TEXT,
                created_at TEXT
            );
        `);
    }
    const router = {
        get(route, ...handlers){
            routes.set(`GET ${route}`, handlers[handlers.length - 1]);
            return router;
        },
        post(route, ...handlers){
            routes.set(`POST ${route}`, handlers[handlers.length - 1]);
            return router;
        },
        put(route, ...handlers){
            routes.set(`PUT ${route}`, handlers[handlers.length - 1]);
            return router;
        }
    };
    const express = { Router: () => router };
    const authSession = {
        requireAuth: (req, res, next) => next(),
        requireAdmin: (req, res, next) => next()
    };
    const originalLoad = Module._load;

    Module._load = function(request, parent, isMain){
        if(request === "express"){
            return express;
        }
        if(request === "exceljs"){
            return { Workbook: class {} };
        }
        if(request === "pdfkit"){
            return class {};
        }
        if(request === "nodemailer"){
            return { createTransport: () => ({ sendMail: async () => {} }) };
        }
        if(request === "../../db" && parent.filename === invoiceRoutePath){
            return db;
        }
        if(request === "../../auth-session" && parent.filename === invoiceRoutePath){
            return authSession;
        }
        return originalLoad.call(this, request, parent, isMain);
    };

    try{
        delete require.cache[invoiceRoutePath];
        require(invoiceRoutePath);
    }
    finally{
        Module._load = originalLoad;
        delete require.cache[invoiceRoutePath];
    }

    return routes;
}

function response(){
    return {
        statusCode: 200,
        body: undefined,
        headers: {},
        status(code){
            this.statusCode = code;
            return this;
        },
        setHeader(name,value){
            this.headers[name] = value;
        },
        json(body){
            this.body = body;
            return this;
        }
    };
}

function rowsAsObjects(rows){
    return Array.from(rows, row=>({...row}));
}

function getFunctionSource(source, name){
    const functionStart = source.indexOf(`function ${name}()`);
    if(functionStart === -1){
        return "";
    }

    const openBrace = source.indexOf("{", functionStart);
    let depth = 0;
    for(let index = openBrace; index < source.length; index += 1){
        if(source[index] === "{") depth += 1;
        if(source[index] === "}" && --depth === 0){
            return source.slice(functionStart, index + 1);
        }
    }
    return "";
}

function addInvoice(db, invoiceNo, customer, total, paid, cachedBalance){
    db.prepare(`
        INSERT INTO invoices(
            invoice_no, customer_name, paid_amount, balance_amount, total, created_at
        ) VALUES(?,?,?,?,?,?)
    `).run(invoiceNo, customer, paid, cachedBalance, total, "2026-12-18 10:00:00");
}

function localSqlDateTime(year,month,day,hour=12){
    return new Date(year,month-1,day,hour).toISOString().replace("T"," ").slice(0,19);
}

function localIsoDateTime(year,month,day,hour=12){
    return new Date(year,month-1,day,hour).toISOString();
}

test("dashboard reports dated outstanding and cash-only collections", ()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE invoices(id INTEGER PRIMARY KEY,invoice_no TEXT UNIQUE,customer_name TEXT,paid_amount REAL,balance_amount REAL,total REAL,created_at TEXT);
        CREATE TABLE invoice_return_receipts(id INTEGER PRIMARY KEY,return_no TEXT UNIQUE,invoice_no TEXT,customer_name TEXT,reason TEXT,refund_method TEXT,return_amount REAL,refund_amount REAL,credit_amount REAL,returned_at TEXT,created_by TEXT);
        CREATE TABLE invoice_return_items(id INTEGER PRIMARY KEY,return_id INTEGER,invoice_item_id INTEGER,product_id INTEGER,product_name TEXT,quantity INTEGER,unit_price REAL,gst REAL,discount REAL,return_amount REAL);
    `);
    const today=new Date().toISOString().slice(0,10);
    const nowYear=today.slice(0,4);
    const nowMonth=today.slice(5,7);
    const olderMonth=nowMonth==="01" ? `${Number(nowYear)-1}-12` : `${nowYear}-${String(Number(nowMonth)-1).padStart(2,"0")}`;
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,total,created_at) VALUES('TODAY-FULL','Today',100,100,?)").run(`${today} 10:00:00`);
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,total,created_at) VALUES('TODAY-PART','Today',50,200,?)").run(`${today} 11:00:00`);
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,total,created_at) VALUES('TODAY-NONE','Today',0,300,?)").run(`${today} 12:00:00`);
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,total,created_at) VALUES('OLDER','Older',0,400,?)").run(`${olderMonth}-01 10:00:00`);
    db.prepare("INSERT INTO invoice_return_receipts(return_no,invoice_no,return_amount,refund_method) VALUES('RET-TEST','TODAY-NONE',50,'Cash')").run();

    const routes=createInvoiceRoutes(db);
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('TODAY-FULL',100,'Cash',?, 'invoice')
    `).run(`${today}T10:30:00.000Z`);
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('TODAY-PART',50,'UPI',?, 'additional')
    `).run(`${today}T11:30:00.000Z`);
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('OLDER',200,'Cash',?, 'additional')
    `).run(`${today}T13:30:00.000Z`);
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('TODAY-NONE',-30,'Cash',?, 'refund')
    `).run(`${today}T14:30:00.000Z`);

    const call=response();
    routes.get("GET /dashboard-stats")({},call);
    assert.equal(call.statusCode,200);
    assert.equal(call.headers["Cache-Control"],"no-store");
    assert.equal(call.body.dailyOutstanding,400);
    assert.equal(call.body.monthlyOutstanding,400);
    assert.equal(call.body.dailyCashCollected,270);
    assert.equal(call.body.monthlyCashCollected,270);
});

test("sales analytics aggregates daily, monthly, cash-only receipts, outstanding and returns", ()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE invoices(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT UNIQUE,
            customer_name TEXT,
            paid_amount REAL,
            balance_amount REAL,
            gst REAL,
            discount REAL,
            total REAL,
            created_at TEXT
        );
        CREATE TABLE invoice_return_receipts(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT,
            return_amount REAL,
            refund_method TEXT,
            returned_at TEXT
        );
        CREATE TABLE customer_credit_transactions(
            id INTEGER PRIMARY KEY,
            customer_name TEXT,
            amount REAL,
            applied_to_invoice_no TEXT,
            return_id INTEGER,
            source TEXT,
            created_at TEXT
        );
    `);
    const insertInvoice=db.prepare(`
        INSERT INTO invoices(
            invoice_no,customer_name,paid_amount,balance_amount,gst,discount,total,created_at
        ) VALUES(?,?,?,?,?,?,?,?)
    `);
    insertInvoice.run("JAN-MULTI","A",90,110,0,0,200,localSqlDateTime(2024,1,6));
    insertInvoice.run("LEGACY-CASH","B",20,80,0,0,100,localSqlDateTime(2024,1,8));
    insertInvoice.run("LEAP-GST-DISCOUNT","C",200,136,54,18,336,localSqlDateTime(2024,2,29));
    insertInvoice.run("LEAP-CREDIT","D",0,118,18,0,118,localSqlDateTime(2024,2,29));

    db.prepare(`
        INSERT INTO invoice_return_receipts(invoice_no,return_amount,refund_method,returned_at)
        VALUES('LEAP-GST-DISCOUNT',56,'Cash',?)
    `).run(localIsoDateTime(2024,3,3));
    db.prepare(`
        INSERT INTO customer_credit_transactions(
            customer_name,amount,applied_to_invoice_no,source,created_at
        ) VALUES('D',10,'LEAP-CREDIT','product_return_applied',?)
    `).run(localIsoDateTime(2024,3,3));

    const routes=createInvoiceRoutes(db);
    const insertPayment=db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES(?,?,?,?,?)
    `);
    insertPayment.run("JAN-MULTI",30,"Cash",localIsoDateTime(2024,1,6),"invoice");
    insertPayment.run("JAN-MULTI",40,"Cash",localIsoDateTime(2024,2,10),"additional");
    insertPayment.run("JAN-MULTI",20,"UPI",localIsoDateTime(2024,2,11),"additional");
    insertPayment.run("LEGACY-CASH",20,"Cash",null,"legacy");
    insertPayment.run("LEAP-GST-DISCOUNT",100,"Cash",localIsoDateTime(2024,2,29),"invoice");
    insertPayment.run("LEAP-GST-DISCOUNT",25,"Cash",localIsoDateTime(2024,3,3),"additional");
    insertPayment.run("LEAP-GST-DISCOUNT",75,"UPI",localIsoDateTime(2024,3,4),"additional");
    insertPayment.run("LEAP-GST-DISCOUNT",-10,"Cash",localIsoDateTime(2024,4,2),"refund");
    insertPayment.run("DELETED-INVOICE",999999,"Cash",localIsoDateTime(2024,2,20),"additional");

    const bulkInsert=db.prepare(`
        INSERT INTO invoices(invoice_no,customer_name,paid_amount,balance_amount,total,created_at)
        VALUES(?,?,0,?,1,?)
    `);
    const insertMany=db.transaction(()=>{
        for(let index=0;index<1200;index++){
            bulkInsert.run(`LOAD-${index}`,"Bulk",1,localSqlDateTime(2024,12,15));
        }
    });
    insertMany();

    const call=(year,month)=>{
        const result=response();
        routes.get("GET /sales-analytics")({
            query:{year:String(year),month:String(month)}
        },result);
        assert.equal(result.statusCode,200);
        return result.body;
    };

    const leap=call(2024,2);
    assert.equal(leap.daily.length,29);
    assert.equal(leap.daily[28].period,"2024-02-29");
    assert.equal(leap.daily[28].totalSales,454);
    assert.equal(leap.daily[28].outstanding,188);
    assert.equal(leap.daily[9].cashCollected,40);
    assert.equal(leap.daily[28].cashCollected,100);
    assert.equal(leap.summary.month.totalSales,454);
    assert.equal(leap.summary.month.cashCollected,140);
    assert.equal(leap.summary.month.outstanding,188);
    assert.equal(leap.monthly.length,12);
    assert.equal(leap.monthly[0].totalSales,300);
    assert.equal(leap.monthly[0].cashCollected,50);
    assert.equal(leap.monthly[0].outstanding,190);
    assert.equal(leap.monthly[1].totalSales,454);
    assert.equal(leap.monthly[1].outstanding,188);
    assert.equal(leap.monthly[2].cashCollected,25);
    assert.equal(leap.monthly[3].cashCollected,-10);
    assert.equal(leap.monthly[4].totalSales,0);
    assert.equal(leap.monthly[11].totalSales,1200);
    assert.equal(leap.summary.year.totalSales,1954);
    assert.equal(leap.summary.year.cashCollected,205);
    assert.equal(leap.summary.year.outstanding,1578);

    const nextYear=call(2025,2);
    assert.equal(nextYear.daily.length,28);
    assert.equal(nextYear.summary.month.totalSales,0);
    assert.equal(nextYear.monthly.every(row=>row.totalSales===0),true);

    const invalid=response();
    routes.get("GET /sales-analytics")({query:{year:"2024",month:"13"}},invalid);
    assert.equal(invalid.statusCode,400);
    db.close();
});

test("Sales Chart filters, chart updates, table search and sorting follow selected periods", async ()=>{
    const elements=new Map();
    const listeners=new Map();
    const controls={
        filters:["totalSales","cashCollected","outstanding"].map(metric=>{
            const button=new SalesChartTestElement();
            button.dataset.metric=metric;
            return button;
        }),
        sortButtons:["period","totalSales","cashCollected","outstanding"].map(field=>{
            const button=new SalesChartTestElement();
            button.dataset.sort=field;
            return button;
        }),
        summaryCards:["totalSales","cashCollected","outstanding"].map(metric=>{
            const card=new SalesChartTestElement();
            card.dataset.summaryMetric=metric;
            return card;
        }),
        headers:["period","totalSales","cashCollected","outstanding"].map(field=>{
            const header=new SalesChartTestElement();
            header.dataset.column=field;
            return header;
        })
    };
    const ids=[
        "salesMonth","salesYear","salesSearch","dailyTableView","monthlyTableView",
        "salesLoadStatus","summaryTotalSales","summaryCashCollected","summaryOutstanding",
        "summaryPeriodTotal","summaryPeriodCash","summaryPeriodOutstanding",
        "dailyChartSubtitle","monthlyChartSubtitle","dailyMetricTag","monthlyMetricTag",
        "dailyChartHeading","monthlyChartHeading",
        "dailyChartTitle","monthlyChartTitle",
        "dailyChartDescription","monthlyChartDescription","salesTableTitle",
        "salesTableDescription","dailyChart","monthlyChart","dailyEmptyState",
        "monthlyEmptyState","salesTableBody","salesTableEmpty"
    ];
    ids.forEach(id=>elements.set(id,new SalesChartTestElement()));
    ["daily","monthly"].forEach(chartName=>{
        const title=elements.get(`${chartName}ChartTitle`);
        title.localName="title";
        title.id=`${chartName}ChartTitle`;
        const description=elements.get(`${chartName}ChartDescription`);
        description.localName="desc";
        description.id=`${chartName}ChartDescription`;
        elements.get(`${chartName}Chart`).appendChild(title);
        elements.get(`${chartName}Chart`).appendChild(description);
    });
    const document={
        getElementById:id=>{
            if(id==="dailyChartTitle"||id==="dailyChartDescription"){
                return elements.get("dailyChart").children.find(node=>node.id===id) || null;
            }
            if(id==="monthlyChartTitle"||id==="monthlyChartDescription"){
                return elements.get("monthlyChart").children.find(node=>node.id===id) || null;
            }
            return elements.get(id);
        },
        createElement:tag=>new SalesChartTestElement(tag),
        createElementNS:(namespace,tag)=>new SalesChartTestElement(tag),
        querySelectorAll:selector=>{
            if(selector===".sales-filter") return controls.filters;
            if(selector===".sales-sort-button") return controls.sortButtons;
            if(selector===".sales-summary-card") return controls.summaryCards;
            if(selector===".sales-data-table thead th") return controls.headers;
            return [];
        }
    };
    const requests=[];
    const consoleErrors=[];
    const context=vm.createContext({
        document,
        console:{error:(...args)=>consoleErrors.push(args)},
        fetch:async url=>{
            requests.push(url);
            const parsed=new URL(url,"http://billing.test");
            const year=Number(parsed.searchParams.get("year"));
            const month=Number(parsed.searchParams.get("month"));
            const days=new Date(year,month,0).getDate();
            const daily=Array.from({length:days},(_,index)=>({
                period:`${year}-${String(month).padStart(2,"0")}-${String(index+1).padStart(2,"0")}`,
                day:index+1,
                month,
                label:String(index+1),
                totalSales:year===2024&&month===2&&index===0?100:0,
                cashCollected:year===2024&&month===2&&index===0?5:0,
                outstanding:year===2024&&month===2&&index===0?40:0
            }));
            const monthly=Array.from({length:12},(_,index)=>({
                period:`${year}-${String(index+1).padStart(2,"0")}`,
                label:["January","February","March","April","May","June","July","August","September","October","November","December"][index],
                month:index+1,
                totalSales:year===2024&&index===1?100:0,
                cashCollected:year===2024&&index===1?5:year===2024&&index===2?20:0,
                outstanding:year===2024&&index===1?40:0
            }));
            return {
                ok:true,
                json:async()=>({
                    year,month,
                    years:[2024,2025,new Date().getFullYear()],
                    summary:{
                        month:{
                            totalSales:daily.reduce((sum,row)=>sum+row.totalSales,0),
                            cashCollected:daily.reduce((sum,row)=>sum+row.cashCollected,0),
                            outstanding:daily.reduce((sum,row)=>sum+row.outstanding,0)
                        },
                        year:{
                            totalSales:monthly.reduce((sum,row)=>sum+row.totalSales,0),
                            cashCollected:monthly.reduce((sum,row)=>sum+row.cashCollected,0),
                            outstanding:monthly.reduce((sum,row)=>sum+row.outstanding,0)
                        }
                    },
                    daily,monthly
                })
            };
        }
    });
    vm.runInContext(
        fs.readFileSync(path.join(root,"public","sales-chart.js"),"utf8"),
        context
    );
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(elements.get("salesLoadStatus").textContent,"");
    assert.equal(elements.get("salesYear").value,String(new Date().getFullYear()));
    assert.equal(elements.get("dailyChartHeading").textContent,"Daily Sales");
    assert.equal(elements.get("monthlyChartHeading").textContent,"Monthly Sales");
    assert.equal(elements.get("dailyChart").children.filter(node=>node.tagName==="circle").length,
        new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate());

    elements.get("salesYear").value="2024";
    elements.get("salesMonth").value="2";
    elements.get("salesYear").dispatch("change");
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(requests.some(url=>url.includes("year=2024&month=2")));
    assert.equal(elements.get("summaryTotalSales").textContent,"₹100.00");
    assert.equal(elements.get("dailyChart").children.filter(node=>node.tagName==="circle").length,29);
    assert.equal(elements.get("dailyChart").children.find(node=>node.tagName==="circle").children[0].textContent,
        "2024-02-01: ₹100.00");

    controls.filters[1].dispatch("click");
    assert.equal(elements.get("dailyMetricTag").textContent,"Cash Collected");
    assert.equal(elements.get("dailyChartHeading").textContent,"Daily Cash Collected");
    assert.equal(elements.get("monthlyChartHeading").textContent,"Monthly Cash Collected");
    assert.equal(controls.filters[1].getAttribute("aria-pressed"),"true");
    assert.equal(elements.get("dailyChart").children.find(node=>node.tagName==="circle").children[0].textContent,
        "2024-02-01: ₹5.00");
    assert.match(elements.get("salesTableBody").innerHTML,/is-selected-metric/);

    controls.filters[2].dispatch("click");
    assert.equal(elements.get("dailyChartHeading").textContent,"Daily Outstanding");
    assert.equal(elements.get("monthlyChartHeading").textContent,"Monthly Outstanding");

    elements.get("monthlyTableView").dispatch("click");
    assert.equal(elements.get("summaryTotalSales").textContent,"₹100.00");
    assert.match(elements.get("summaryPeriodTotal").textContent,/2024/);
    assert.equal((elements.get("salesTableBody").innerHTML.match(/<tr>/g)||[]).length,12);
    elements.get("dailyTableView").dispatch("click");
    assert.equal(elements.get("summaryTotalSales").textContent,"₹100.00");
    assert.equal(elements.get("dailyChart").children.filter(node=>node.tagName==="circle").length,29);
    assert.equal((elements.get("salesTableBody").innerHTML.match(/<tr>/g)||[]).length,29);
    elements.get("monthlyTableView").dispatch("click");
    elements.get("dailyTableView").dispatch("click");
    assert.equal(elements.get("dailyChartDescription").textContent,
        "Outstanding for every day in February 2024.");

    controls.filters[0].dispatch("click");
    assert.equal(elements.get("dailyChartHeading").textContent,"Daily Sales");
    assert.equal(elements.get("dailyChart").children.find(node=>node.tagName==="circle").children[0].textContent,
        "2024-02-01: ₹100.00");

    elements.get("salesSearch").value="February";
    elements.get("monthlyTableView").dispatch("click");
    elements.get("salesSearch").dispatch("input");
    assert.equal((elements.get("salesTableBody").innerHTML.match(/<tr>/g)||[]).length,1);

    elements.get("salesSearch").value="";
    controls.sortButtons[1].dispatch("click");
    assert.equal(controls.headers[1].getAttribute("aria-sort"),"descending");

    elements.get("dailyTableView").dispatch("click");
    elements.get("salesMonth").value="1";
    elements.get("salesMonth").dispatch("change");
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(requests.some(url=>url.includes("year=2024&month=1")));
    assert.equal(elements.get("summaryTotalSales").textContent,"₹0.00");
    assert.equal(elements.get("dailyChart").children.filter(node=>node.tagName==="circle").length,31);

    elements.get("salesYear").value="2025";
    elements.get("salesYear").dispatch("change");
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(requests.some(url=>url.includes("year=2025&month=1")));
    assert.equal(elements.get("dailyChart").children.filter(node=>node.tagName==="circle").length,31);
    assert.equal(elements.get("salesTableBody").innerHTML.match(/<tr>/g).length,31);
    assert.deepEqual(consoleErrors,[]);
});

class SalesChartTestElement{
    constructor(tagName="div"){
        this.tagName=tagName;
        this.localName=tagName.toLowerCase();
        this.value="";
        this.textContent="";
        this.innerHTML="";
        this.dataset={};
        this.attributes={};
        this.children=[];
        this.listeners=new Map();
        this.className="";
        this.classList={
            toggle:(name,force)=>{
                const classes=new Set(this.className.split(/\s+/).filter(Boolean));
                if(force) classes.add(name);
                else classes.delete(name);
                this.className=Array.from(classes).join(" ");
            }
        };
    }
    appendChild(child){this.children.push(child);return child;}
    replaceChildren(...children){this.children=children;}
    setAttribute(name,value){this.attributes[name]=value;}
    getAttribute(name){return this.attributes[name];}
    addEventListener(name,callback){
        if(!this.listeners.has(name)) this.listeners.set(name,[]);
        this.listeners.get(name).push(callback);
    }
    dispatch(name){
        (this.listeners.get(name)||[]).forEach(callback=>callback({target:this}));
    }
}

test("return bills use unique sequential references and history includes ordinary and returned documents", ()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE invoices(id INTEGER PRIMARY KEY,invoice_no TEXT UNIQUE,customer_name TEXT,phone TEXT,email TEXT,address TEXT,staff TEXT,paid_amount REAL,balance_amount REAL,gst REAL,discount REAL,total REAL,created_at TEXT);
        CREATE TABLE invoice_items(id INTEGER PRIMARY KEY,invoice_no TEXT,product_id INTEGER,product_name TEXT,quantity INTEGER,price REAL,gst REAL,discount REAL,total REAL);
        CREATE TABLE products(id INTEGER PRIMARY KEY,product_name TEXT,price REAL,gst REAL,stock INTEGER);
    `);
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,phone,paid_amount,balance_amount,total,created_at) VALUES('INV-001','Kumar','9999999999',100,0,100,'2026-12-19 10:00:00')").run();
    db.prepare("INSERT INTO invoice_items(invoice_no,product_id,product_name,quantity,price,gst,discount,total) VALUES('INV-001',1,'Product A',3,100,18,0,354)").run();
    db.prepare("INSERT INTO products(id,product_name,price,gst,stock) VALUES(1,'Product A',100,18,10)").run();

    const routes=createInvoiceRoutes(db);
    const first=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"INV-001"},
        session:{username:"admin",role:"admin"},
        body:{items:[{invoice_item_id:1,quantity:1}],reason:"Damaged",refund_method:"Cash"}
    },first);
    assert.equal(first.statusCode,200);
    assert.equal(first.body.return_no,"RET-INV-001-01");

    const second=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"INV-001"},
        session:{username:"admin",role:"admin"},
        body:{items:[{invoice_item_id:1,quantity:1}],reason:"Second return",refund_method:"Pending"}
    },second);
    assert.equal(second.statusCode,200);
    assert.equal(second.body.return_no,"RET-INV-001-02");

    assert.ok(
        routes.has("GET /history-documents"),
        `Missing history route. Registered: ${Array.from(routes.keys()).join(", ")}`
    );
    const history=response();
    routes.get("GET /history-documents")({session:{role:"admin"}},history);
    assert.equal(history.statusCode,200);
    assert.equal(history.body.length,3);
    assert.equal(history.body.filter(row=>row.document_type==="Ordinary").length,1);
    assert.equal(history.body.filter(row=>row.document_type==="Returned").length,2);
    assert.ok(history.body.some(row=>row.original_invoice_no==="INV-001"));
    assert.ok(history.body.some(row=>row.document_no==="RET-INV-001-01"));

    const bill=response();
    routes.get("GET /return-bill/:returnNo")({
        params:{returnNo:"RET-INV-001-01"},
        session:{role:"admin"}
    },bill);
    assert.equal(bill.statusCode,200);
    assert.equal(bill.body.return_receipt.return_no,"RET-INV-001-01");
    assert.equal(bill.body.return_receipt.invoice_no,"INV-001");
    assert.equal(bill.body.items.length,1);
});

test("customer balance and pending return methods store credit without double-counting cash or outstanding", ()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(id INTEGER PRIMARY KEY,product_name TEXT,price REAL,gst REAL,stock INTEGER);
        CREATE TABLE invoices(id INTEGER PRIMARY KEY,invoice_no TEXT UNIQUE,customer_name TEXT,phone TEXT,email TEXT,address TEXT,staff TEXT,paid_amount REAL,balance_amount REAL,gst REAL,discount REAL,total REAL,created_at TEXT);
        CREATE TABLE invoice_items(id INTEGER PRIMARY KEY,invoice_no TEXT,product_id INTEGER,product_name TEXT,quantity INTEGER,price REAL,gst REAL,discount REAL,total REAL);
    `);
    db.prepare("INSERT INTO products(id,product_name,price,gst,stock) VALUES(1,'Test Product',100,18,8)").run();
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,balance_amount,total,created_at) VALUES('RET-CREDIT','Credit Customer',100,136,236,'2026-12-19 10:00:00')").run();
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,balance_amount,total,created_at) VALUES('OTHER-DUE','Credit Customer',0,500,500,'2026-12-18 10:00:00')").run();
    db.prepare("INSERT INTO invoice_items(invoice_no,product_id,product_name,quantity,price,gst,discount,total) VALUES('RET-CREDIT',1,'Test Product',1,100,18,0,118)").run();

    const routes=createInvoiceRoutes(db);
    const credit=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-CREDIT"},
        session:{username:"admin"},
        body:{
            items:[{invoice_item_id:1,quantity:1}],
            reason:"Credit needed",
            refund_method:"Customer Balance"
        }
    },credit);
    assert.equal(credit.statusCode,200);
    const creditRows=db.prepare(
        "SELECT COUNT(*) AS count, SUM(amount) AS amount FROM customer_credit_transactions"
    ).get();
    assert.equal(creditRows.count>=1,true);
    assert.equal(creditRows.amount,118);
    assert.equal(db.prepare("SELECT paid_amount FROM invoices WHERE invoice_no='RET-CREDIT'").get().paid_amount,100);
    assert.equal(db.prepare(
        "SELECT COUNT(*) AS count FROM invoice_payment_transactions WHERE method='Customer Balance'"
    ).get().count,0);

    const pending=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-CREDIT"},
        session:{username:"admin"},
        body:{
            items:[{invoice_item_id:1,quantity:1}],
            reason:"Already fully returned",
            refund_method:"Pending"
        }
    },pending);
    assert.equal(pending.statusCode,400);

    db.prepare("UPDATE invoice_items SET quantity=2 WHERE invoice_no='RET-CREDIT'").run();
    db.prepare("DELETE FROM invoice_return_items").run();
    db.prepare("DELETE FROM invoice_return_receipts").run();
    db.prepare("DELETE FROM customer_credit_transactions").run();
    const pendingAfterReset=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-CREDIT"},
        session:{username:"admin"},
        body:{
            items:[{invoice_item_id:1,quantity:1}],
            reason:"Pending credit",
            refund_method:"Pending"
        }
    },pendingAfterReset);
    assert.equal(pendingAfterReset.statusCode,200);
    assert.equal(db.prepare(
        "SELECT COUNT(*) AS count FROM customer_credit_transactions WHERE source='pending_credit_note'"
    ).get().count,1);
});

test("product returns restock exactly once and prevent over-return quantities", ()=>{
    const db=new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(id INTEGER PRIMARY KEY,product_name TEXT,price REAL,gst REAL,stock INTEGER);
        CREATE TABLE invoices(id INTEGER PRIMARY KEY,invoice_no TEXT UNIQUE,customer_name TEXT,phone TEXT,email TEXT,address TEXT,staff TEXT,paid_amount REAL,balance_amount REAL,gst REAL,discount REAL,total REAL,created_at TEXT);
        CREATE TABLE invoice_items(id INTEGER PRIMARY KEY,invoice_no TEXT,product_id INTEGER,product_name TEXT,quantity INTEGER,price REAL,gst REAL,discount REAL,total REAL);
    `);
    db.prepare("INSERT INTO products(id,product_name,price,gst,stock) VALUES(1,'Test Product',100,18,8)").run();
    db.prepare("INSERT INTO invoices(invoice_no,customer_name,paid_amount,balance_amount,gst,discount,total,created_at) VALUES('RET-1','Return Customer',200,36,36,0,236,'2026-12-19 10:00:00')").run();
    db.prepare("INSERT INTO invoice_items(invoice_no,product_id,product_name,quantity,price,gst,discount,total) VALUES('RET-1',1,'Test Product',2,100,18,0,236)").run();

    const routes=createInvoiceRoutes(db);
    const first=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-1"},
        session:{username:"admin"},
        body:{
            items:[{invoice_item_id:1,quantity:1}],
            reason:"Damaged",
            refund_method:"Cash"
        }
    },first);
    assert.equal(first.statusCode,200);
    assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,9);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM invoice_return_receipts").get().count,1);
    assert.equal(db.prepare("SELECT SUM(quantity) AS quantity FROM invoice_return_items").get().quantity,1);

    const remaining=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-1"},
        session:{username:"admin"},
        body:{items:[{invoice_item_id:1,quantity:1}],reason:"Customer returned remaining",refund_method:"Cash"}
    },remaining);
    assert.equal(remaining.statusCode,200);
    assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,10);

    const over=response();
    routes.get("POST /:invoiceNo/returns")({
        params:{invoiceNo:"RET-1"},
        session:{username:"admin"},
        body:{items:[{invoice_item_id:1,quantity:1}],reason:"Duplicate attempt",refund_method:"Cash"}
    },over);
    assert.equal(over.statusCode,400);
    assert.match(over.body.message,/0 unit/);
    assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,10);
});

test("invoice editing corrects payments and restocks/consumes quantity transactionally", ()=>{
    const db = new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(
            id INTEGER PRIMARY KEY,
            product_name TEXT,
            price REAL,
            gst REAL,
            stock INTEGER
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
            total REAL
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
        CREATE TABLE invoice_payment_history(
            id INTEGER PRIMARY KEY,
            payment_id INTEGER,
            invoice_no TEXT,
            old_amount REAL,
            new_amount REAL,
            old_method TEXT,
            new_method TEXT,
            old_paid_at TEXT,
            new_paid_at TEXT,
            modified_by TEXT,
            modified_at TEXT
        );
        CREATE TABLE invoice_edit_history(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT,
            old_values TEXT,
            new_values TEXT,
            modified_by TEXT,
            modified_at TEXT
        );
    `);
    db.prepare("INSERT INTO products(id,product_name,price,gst,stock) VALUES(1,'Test Product',100,18,8)").run();
    db.prepare(`
        INSERT INTO invoices(invoice_no,customer_name,phone,email,address,staff,paid_amount,balance_amount,gst,discount,total,created_at)
        VALUES('EDIT-1','Old Customer','111','old@test','Old Address','Staff',50,186,36,0,200,'2026-12-18 10:00:00')
    `).run();
    db.prepare(`
        INSERT INTO invoice_items(invoice_no,product_id,product_name,quantity,price,gst,discount,total)
        VALUES('EDIT-1',1,'Test Product',2,100,18,0,236)
    `).run();
    db.prepare(`
        INSERT INTO invoice_payment_transactions(id,invoice_no,amount,method,paid_at,source)
        VALUES(1,'EDIT-1',50,'Legacy / Unspecified',NULL,'legacy')
    `).run();

    const routes = createInvoiceRoutes(db);
    const oldPaymentResponse = response();
    routes.get("PUT /:invoiceNo")({
        params:{invoiceNo:"EDIT-1"},
        session:{username:"admin"},
        body:{
            customer_name:"New Customer",
            phone:"222",
            email:"new@test",
            address:"New Address",
            staff:"New Staff",
            items:[{
                product_id:1,
                quantity:1,
                price:100,
                gst:18,
                discount:0
            }],
            payments:[{
                id:1,
                amount:100,
                method:"Cash",
                paid_at:"2026-12-19T10:00:00.000Z"
            },{
                amount:10,
                method:"UPI",
                paid_at:"2026-12-19T11:00:00.000Z"
            }]
        }
    },oldPaymentResponse);
    assert.equal(oldPaymentResponse.statusCode,200);
    assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,9);
    assert.deepEqual(
        {...db.prepare("SELECT paid_amount,total,balance_amount,customer_name FROM invoices WHERE invoice_no='EDIT-1'")
            .get()},
        {paid_amount:110,total:118,balance_amount:8,customer_name:"New Customer"}
    );
});

test("outstanding balance routes derive balances and apply payments using a disposable SQLite database", ()=>{
    const db = new DatabaseSync(":memory:");
    db.exec(`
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
            total REAL
        );
    `);

    addInvoice(db, "FULL-1", "Hari", 100, 100, 0);
    addInvoice(db, "PART-1", "Hari", 200, 50, 1);
    addInvoice(db, "UNPAID-1", "Hari", 50, 0, 0);
    addInvoice(db, "RAHUL-1", "Rahul", 500, 0, 500);
    addInvoice(db, "RAHUL-2", "Rahul", 100, 25, 75);
    addInvoice(db, "FULL-2", "Zero Balance", 75, 75, 999);

    const routes = createInvoiceRoutes(db);
    const call = (route, req = {})=>{
        const res = response();
        routes.get(route)(req, res);
        return res;
    };

    try{
        const customers = rowsAsObjects(call("GET /customer-balances").body);
        assert.deepEqual(customers, [
            { customer_name: "Hari", total_balance: 200 },
            { customer_name: "Rahul", total_balance: 575 }
        ]);

        assert.deepEqual(
            rowsAsObjects(call("GET /customer-balances/:customer", { params: { customer: "Hari" } }).body),
            [
                { invoice_no: "PART-1", balance_amount: 150 },
                { invoice_no: "UNPAID-1", balance_amount: 50 }
            ]
        );
        assert.deepEqual({...call("GET /outstanding-total").body}, { outstanding: 775 });
        assert.deepEqual({...call("GET /pending-customers").body}, { pendingCustomers: 2 });
        assert.equal(
            call("GET /full/:invoiceNo", { params: { invoiceNo: "PART-1" } }).body
                .invoice.calculated_balance_amount,
            150
        );

        const paymentResponse = response();
        routes.get("POST /update-payment")(
            { body: { invoice_no: "PART-1", payment: 100 } },
            paymentResponse
        );
        assert.equal(paymentResponse.statusCode, 200);
        assert.deepEqual(
            {...db.prepare("SELECT paid_amount, balance_amount FROM invoices WHERE invoice_no=?")
                .get("PART-1")},
            { paid_amount: 150, balance_amount: 50 }
        );
        assert.deepEqual({...call("GET /outstanding-total").body}, { outstanding: 675 });
        assert.deepEqual(
            rowsAsObjects(call("GET /customer-balances/:customer", { params: { customer: "Hari" } }).body),
            [
                { invoice_no: "PART-1", balance_amount: 50 },
                { invoice_no: "UNPAID-1", balance_amount: 50 }
            ]
        );

        const finalPaymentResponse = response();
        routes.get("POST /update-payment")(
            { body: { invoice_no: "PART-1", payment: 50 } },
            finalPaymentResponse
        );
        assert.equal(finalPaymentResponse.statusCode, 200);
        assert.deepEqual(
            rowsAsObjects(call("GET /customer-balances/:customer", { params: { customer: "Hari" } }).body),
            [{ invoice_no: "UNPAID-1", balance_amount: 50 }]
        );

        const rejectedPayment = response();
        routes.get("POST /update-payment")(
            { body: { invoice_no: "PART-1", payment: 1 } },
            rejectedPayment
        );
        assert.equal(rejectedPayment.statusCode, 400);
    }
    finally{
        db.close();
    }
});

test("invoice balance calculations preserve cents and scope returns to their invoice", ()=>{
    const db = new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(
            id INTEGER PRIMARY KEY,
            product_name TEXT,
            price REAL,
            gst REAL,
            stock INTEGER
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
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
            total REAL
        );
        INSERT INTO products(id,product_name,price,gst,stock)
        VALUES(1,'Taxed item',10,18,10);
    `);

    const routes = createInvoiceRoutes(db);
    const call = (route, req = {})=>{
        const res = response();
        routes.get(route)(req,res);
        return res;
    };

    try{
        const created = call("POST /", {
            body:{
                invoice_no:"INV-80-CENTS",
                customer_name:"Hari",
                paid_amount:11,
                payment_method:"Cash",
                items:[{product_id:1,quantity:1,discount:0}]
            }
        });
        assert.equal(created.statusCode,200);
        assert.deepEqual(
            {...db.prepare("SELECT total,paid_amount,balance_amount FROM invoices WHERE invoice_no=?")
                .get("INV-80-CENTS")},
            {total:11.8,paid_amount:11,balance_amount:0.8}
        );

        addInvoice(db,"HALF-PAID","Hari",100,50,0);
        addInvoice(db,"FULL-PAID","Hari",100,100,0);
        addInvoice(db,"UNPAID","Hari",100,0,0);
        addInvoice(db,"ODD-CENTS","Hari",99.99,33.33,0);
        addInvoice(db,"OTHER-RETURN","Another customer",100,0,100);
        db.prepare(`
            INSERT INTO invoice_return_receipts(return_no,invoice_no,return_amount,refund_method)
            VALUES('RET-OTHER-RETURN','OTHER-RETURN',1,'Cash')
        `).run();

        assert.equal(
            call("GET /full/:invoiceNo",{params:{invoiceNo:"INV-80-CENTS"}})
                .body.invoice.calculated_balance_amount,
            0.8
        );
        assert.deepEqual(
            rowsAsObjects(call("GET /customer-balances").body),
            [
                {customer_name:"Another customer",total_balance:99},
                {customer_name:"Hari",total_balance:217.46}
            ]
        );

        const hariInvoices = rowsAsObjects(
            call("GET /customer-balances/:customer",{params:{customer:"Hari"}}).body
        );
        assert.deepEqual(
            hariInvoices.map(invoice=>[invoice.invoice_no,invoice.balance_amount]).sort(),
            [
                ["HALF-PAID",50],
                ["INV-80-CENTS",0.8],
                ["ODD-CENTS",66.66],
                ["UNPAID",100]
            ].sort()
        );
        assert.deepEqual({...call("GET /outstanding-total").body},{outstanding:316.46});

        const partialPayment = call("POST /update-payment",{
            body:{invoice_no:"INV-80-CENTS",payment:0.3,payment_method:"Cash"}
        });
        assert.equal(partialPayment.statusCode,200);
        assert.deepEqual(
            {...db.prepare("SELECT paid_amount,balance_amount FROM invoices WHERE invoice_no=?")
                .get("INV-80-CENTS")},
            {paid_amount:11.3,balance_amount:0.5}
        );

        const finalPayment = call("POST /update-payment",{
            body:{invoice_no:"INV-80-CENTS",payment:0.5,payment_method:"Cash"}
        });
        assert.equal(finalPayment.statusCode,200);
        assert.equal(
            db.prepare("SELECT balance_amount FROM invoices WHERE invoice_no=?")
                .get("INV-80-CENTS").balance_amount,
            0
        );
        assert.equal(
            rowsAsObjects(call("GET /customer-balances/:customer",{params:{customer:"Hari"}}).body)
                .some(invoice=>invoice.invoice_no==="INV-80-CENTS"),
            false
        );
        assert.deepEqual({...call("GET /outstanding-total").body},{outstanding:315.66});
    }
    finally{
        db.close();
    }
});

test("invoice creation validates inputs and rolls back database failures in disposable SQLite", ()=>{
    const db = new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE products(
            id INTEGER PRIMARY KEY,
            product_name TEXT,
            price REAL,
            gst REAL,
            stock INTEGER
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
            total REAL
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
            total REAL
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
        CREATE TABLE invoice_payment_history(
            id INTEGER PRIMARY KEY,
            payment_id INTEGER,
            invoice_no TEXT,
            old_amount REAL,
            new_amount REAL,
            old_method TEXT,
            new_method TEXT,
            old_paid_at TEXT,
            new_paid_at TEXT,
            modified_by TEXT,
            modified_at TEXT
        );
        CREATE TABLE invoice_edit_history(
            id INTEGER PRIMARY KEY,
            invoice_no TEXT,
            old_values TEXT,
            new_values TEXT,
            modified_by TEXT,
            modified_at TEXT
        );
        INSERT INTO products(id,product_name,price,gst,stock)
        VALUES(1,'Test item',100,0,10);
    `);

    const routeDb = {
        prepare: sql=>db.prepare(sql),
        transaction: callback=>()=>{
            db.exec("BEGIN");
            try{
                const result = callback();
                db.exec("COMMIT");
                return result;
            }
            catch(error){
                db.exec("ROLLBACK");
                throw error;
            }
        }
    };
    const routes = createInvoiceRoutes(routeDb);
    const post = body=>{
        const res = response();
        routes.get("POST /")({body},res);
        return res;
    };
    const body = overrides=>({
        invoice_no:"TEST-1",
        customer_name:"Test Customer",
        phone:"",
        email:"",
        address:"",
        staff:"",
        paid_amount:40,
        payment_method:"Cash",
        items:[{
            product_id:1,
            product_name:"Test item",
            price:100,
            quantity:2,
            gst:0,
            discount:0,
            total:200
        }],
        ...overrides
    });

    try{
        assert.equal(post(body({customer_name:"  "})).statusCode,400);
        assert.deepEqual(post(body({
            invoice_no:"BAD-QTY",
            items:[{product_id:1,quantity:0,discount:0}]
        })).body,{message:"Invalid quantity"});

        db.prepare("UPDATE products SET price=-1 WHERE id=1").run();
        assert.deepEqual(post(body({invoice_no:"BAD-PRICE"})).body,{message:"Invalid product price"});
        db.prepare("UPDATE products SET price=100 WHERE id=1").run();

        const saved = post(body({}));
        assert.equal(saved.statusCode,200);
        assert.deepEqual(saved.body,{message:"Invoice Saved"});
        assert.equal(db.prepare("SELECT total FROM invoices WHERE invoice_no='TEST-1'").get().total,200);
        assert.equal(db.prepare("SELECT balance_amount FROM invoices WHERE invoice_no='TEST-1'").get().balance_amount,160);
        assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,8);

        db.exec(`
            CREATE TRIGGER reject_test_invoice
            BEFORE INSERT ON invoices
            BEGIN
                SELECT RAISE(FAIL, 'Simulated database failure');
            END;
        `);
        const failed = post(body({invoice_no:"DB-FAIL"}));
        assert.equal(failed.statusCode,500);
        assert.deepEqual(failed.body,{message:"Invoice Save Failed"});
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM invoices").get().count,1);
        assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock,8);
    }
    finally{
        db.close();
    }
});

test("balances page renders customer and invoice totals and refreshes after a partial payment", async ()=>{
    const ids = ["balanceTable","invoiceDetails","overallOutstanding","pay_PART-1","method_PART-1"];
    const elements = new Map(ids.map(id=>[id,new FakeElement()]));
    const invoiceData = [
        { invoice_no:"PART-1", balance_amount:150 },
        { invoice_no:"UNPAID-1", balance_amount:50 }
    ];
    let summaryData = [
        { customer_name:"Hari Prasad", total_balance:200 },
        { customer_name:"Rahul", total_balance:575 }
    ];
    const requests = [];
    const notifications = [];
    let paymentFails = false;
    const paymentButton = new FakeElement();
    paymentButton.textContent = "Record Payment";
    elements.get("pay_PART-1").value = "100";
    elements.get("pay_PART-1").max = "150";
    elements.get("method_PART-1").value = "Cash";

    const context = vm.createContext({
        document:{getElementById:id=>elements.get(id),querySelectorAll:()=>[]},
        console,
        window:{
            BillingNotifications:{
                notify:(type,message)=>notifications.push({type,message})
            }
        },
        fetch:async (url,options={})=>{
            requests.push({url,method:options.method || "GET"});
            if(url === "/invoices/customer-balances"){
                return {ok:true,json:async()=>summaryData};
            }
            if(url === "/invoices/customer-balances/Hari%20Prasad"){
                return {ok:true,json:async()=>invoiceData};
            }
            if(url === "/invoices/update-payment"){
                if(paymentFails){
                    return {ok:false,json:async()=>({message:"Database unavailable"})};
                }
                const submitted = JSON.parse(options.body);
                invoiceData[0].balance_amount -= submitted.payment;
                summaryData[0].total_balance -= submitted.payment;
                summaryData[1].total_balance = 575;
                return {ok:true,json:async()=>({message:"Payment Updated"})};
            }
            throw new Error(`Unexpected test request: ${url}`);
        }
    });

    vm.runInContext(
        fs.readFileSync(path.join(root,"public","customer-balances.js"),"utf8"),
        context
    );
    await context.loadBalances();
    assert.equal(elements.get("overallOutstanding").textContent,"₹775.00");
    assert.match(elements.get("balanceTable").innerHTML,/Hari Prasad/);
    assert.match(elements.get("balanceTable").innerHTML,/₹200\.00/);
    assert.match(elements.get("balanceTable").innerHTML,/Rahul/);

    await context.loadInvoices("Hari Prasad");
    assert.match(elements.get("invoiceDetails").innerHTML,/Total Outstanding/);
    assert.match(elements.get("invoiceDetails").innerHTML,/₹200\.00/);
    assert.match(elements.get("invoiceDetails").innerHTML,/PART-1/);
    assert.match(elements.get("invoiceDetails").innerHTML,/UNPAID-1/);
    assert.match(elements.get("invoiceDetails").innerHTML,/<tbody>/);
    assert.match(elements.get("invoiceDetails").innerHTML,/Record Payment/);

    await context.updatePayment("PART-1",paymentButton);
    assert.equal(elements.get("overallOutstanding").textContent,"₹675.00");
    assert.match(elements.get("invoiceDetails").innerHTML,/₹100\.00/);
    assert.match(elements.get("invoiceDetails").innerHTML,/₹50\.00/);
    assert.equal(paymentButton.disabled,false);
    assert.equal(paymentButton.textContent,"Record Payment");
    assert.ok(notifications.some(item=>item.type === "success"));

    elements.get("pay_PART-1").value = "25";
    elements.get("pay_PART-1").max = "50";
    await context.updatePayment("PART-1",paymentButton);
    assert.equal(elements.get("overallOutstanding").textContent,"₹650.00");
    assert.match(elements.get("invoiceDetails").innerHTML,/₹25\.00/);
    assert.match(elements.get("invoiceDetails").innerHTML,/₹50\.00/);

    elements.get("pay_PART-1").value = "0";
    await context.updatePayment("PART-1",paymentButton);
    assert.equal(elements.get("pay_PART-1").value,"0");
    assert.ok(notifications.some(item=>item.type === "error" && item.message === "Enter a valid payment amount."));

    elements.get("pay_PART-1").value = "10";
    paymentFails = true;
    await context.updatePayment("PART-1",paymentButton);
    assert.equal(elements.get("pay_PART-1").value,"10");
    assert.equal(paymentButton.disabled,false);
    assert.ok(notifications.some(item=>item.type === "error" && item.message === "Database unavailable"));
    assert.ok(requests.some(request=>request.method === "POST"));
});

test("Balances and invoice edit use shared non-blocking notifications", ()=>{
    const balancesHtml = fs.readFileSync(path.join(root,"public","customer-balances.html"),"utf8");
    const invoiceHtml = fs.readFileSync(path.join(root,"public","invoice-view.html"),"utf8");
    const balancesSource = fs.readFileSync(path.join(root,"public","customer-balances.js"),"utf8");
    const invoiceSource = fs.readFileSync(path.join(root,"public","invoice-view.js"),"utf8");
    const saveSource = getFunctionSource(invoiceSource,"saveInvoiceEdit");

    assert.match(balancesHtml,/notifications\.css/);
    assert.match(balancesHtml,/notifications\.js/);
    assert.match(invoiceHtml,/notifications\.css/);
    assert.match(invoiceHtml,/notifications\.js/);
    assert.match(balancesSource,/BillingNotifications\.notify/);
    assert.match(saveSource,/BillingNotifications\.confirm/);
    assert.match(invoiceSource,/BillingNotifications\.notify/);
    assert.doesNotMatch(saveSource,/window\.confirm/);
    assert.doesNotMatch(saveSource,/window\.alert/);
});

test("notification component supports accessible toasts and non-modal confirmation cleanup", async ()=>{
    const listeners = new Map();
    const timers = new Map();
    let timerId = 0;
    let document;

    class NotificationNode{
        constructor(tagName){
            this.tagName = tagName;
            this.children = [];
            this.attributes = {};
            this.dataset = {};
            this.listeners = new Map();
            this.className = "";
            this.textContent = "";
            this.parentNode = null;
            this.isConnected = true;
            this.classList = {
                add:name=>{
                    if(!this.className.split(/\s+/).includes(name)){
                        this.className = `${this.className} ${name}`.trim();
                    }
                }
            };
        }
        append(...nodes){ nodes.forEach(node=>this.appendChild(node)); }
        appendChild(node){ node.parentNode=this; this.children.push(node); return node; }
        addEventListener(name,callback){
            if(!this.listeners.has(name)) this.listeners.set(name,[]);
            this.listeners.get(name).push(callback);
        }
        setAttribute(name,value){ this.attributes[name]=value; }
        hasAttribute(name){
            const dataKey=name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());
            return name.startsWith("data-")
                ? Object.prototype.hasOwnProperty.call(this.dataset,dataKey)
                : Object.prototype.hasOwnProperty.call(this.attributes,name);
        }
        contains(node){ return this===node || this.children.some(child=>child.contains(node)); }
        closest(selector){
            let current=this;
            while(current){
                if(selector==="button" && current.tagName==="button") return current;
                if(selector===".bp-notification" && current.className.split(/\s+/).includes("bp-notification")) return current;
                current=current.parentNode;
            }
            return null;
        }
        remove(){
            if(this.parentNode){
                this.parentNode.children=this.parentNode.children.filter(child=>child!==this);
                this.parentNode=null;
            }
        }
        focus(){ document.activeElement=this; }
    }

    document={
        body:new NotificationNode("body"),
        activeElement:new NotificationNode("input"),
        createElement:tagName=>new NotificationNode(tagName),
        addEventListener:(name,callback)=>listeners.set(name,callback)
    };
    const origin=document.activeElement;
    const window={
        requestAnimationFrame:callback=>callback(),
        setTimeout:(callback,delay)=>{
            const id=++timerId;
            timers.set(id,{callback,delay});
            return id;
        },
        clearTimeout:id=>timers.delete(id)
    };
    const context=vm.createContext({document,window});
    vm.runInContext(
        fs.readFileSync(path.join(root,"public","notifications.js"),"utf8"),
        context
    );

    for(const type of ["success","error","warning","info"]){
        window.BillingNotifications.notify(type,`${type} message`);
    }
    const stack=document.body.children[0];
    assert.equal(stack.getAttribute ? stack.getAttribute("aria-live") : stack.attributes["aria-live"],"polite");
    assert.equal(stack.children.length,4);
    assert.ok(stack.children.every(card=>card.attributes.role));

    const confirmation=window.BillingNotifications.confirm("Save these changes?");
    const dialog=stack.children.find(card=>card.attributes.role==="alertdialog");
    assert.equal(dialog.attributes["aria-modal"],"false");
    assert.notEqual(document.activeElement,origin);
    const accept=dialog.children[3].children[1];
    stack.listeners.get("click")[0]({target:accept});
    assert.equal(await confirmation,true);
    assert.equal(document.activeElement,origin);
    assert.equal(listeners.size,1);
    const removalTimer=Array.from(timers.entries()).find(([,timer])=>timer.delay===200);
    assert.ok(removalTimer);
    timers.delete(removalTimer[0]);
    removalTimer[1].callback();
    assert.equal(stack.children.length,4);
});

test("shared input recovery forces the existing Billing rendering refresh", ()=>{
    let transformDuringReflow = "";
    const body = {
        style:{},
        get offsetHeight(){
            transformDuringReflow = this.style.transform;
            return 0;
        }
    };
    const context = vm.createContext({
        document:{body},
        window:{addEventListener(){}},
        setTimeout(){}
    });

    vm.runInContext(
        fs.readFileSync(path.join(root,"public","focus-fix.js"),"utf8"),
        context
    );
    context.window.recoverBillingInputFocus();

    assert.equal(transformDuringReflow,"translateZ(0)");
    assert.equal(body.style.transform,"");
});

class FakeElement{
    constructor(){
        this.value = "";
        this.children = [];
        this.style = {};
        this.attributes = {};
        this.dataset = {};
        this.className = "";
        this.textContent = "";
        this.disabled = false;
        this.listeners = new Map();
        this.classList = {
            toggle: (name, enabled)=>{
                const classes = new Set(this.className.split(/\s+/).filter(Boolean));
                if(enabled) classes.add(name);
                else classes.delete(name);
                this.className = Array.from(classes).join(" ");
            }
        };
    }

    addEventListener(name, callback){
        if(!this.listeners.has(name)) this.listeners.set(name,[]);
        this.listeners.get(name).push(callback);
    }
    click(){
        for(const callback of this.listeners.get("click") || []){
            callback({target:this});
        }
    }
    appendChild(child){ this.children.push(child); return child; }
    insertAdjacentHTML(){}
    replaceChildren(...children){ this.children = children; }
    setAttribute(name, value){ this.attributes[name] = value; }
    getAttribute(name){ return this.attributes[name]; }
    querySelectorAll(selector){
        if(selector === ".customer-suggestion"){
            return this.children.filter(child=>child.className.includes("customer-suggestion"));
        }
        return [];
    }
    scrollIntoView(){}
    contains(target){ return target === this; }
}

function createInvoiceUi(){
    const ids = [
        "customer","phone","email","address","staff","paidAmount","balanceAmount",
        "paymentMethod","result","generateInvoiceButton","tbody"
    ];
    const elements = new Map(ids.map(id=>[id,new FakeElement()]));
    const state = {
        rows:[],
        requests:[],
        opened:[],
        errors:[]
    };
    const document = {
        getElementById:id=>elements.get(id),
        createElement:()=>new FakeElement(),
        querySelectorAll:selector=>selector === "#tbody tr" ? state.rows : [],
        addEventListener(){}
    };
    const window = {
        open:(...args)=>state.opened.push(args)
    };
    const context = vm.createContext({
        document,
        window,
        console:{error:(...args)=>state.errors.push(args)},
        fetch:async (url,options)=>{
            state.requests.push({url,options});
            return {ok:true,json:async()=>({message:"Invoice Saved"})};
        }
    });

    vm.runInContext(
        fs.readFileSync(path.join(root,"public","app.js"),"utf8"),
        context
    );

    const rowValues = {
        ".productId":new FakeElement(),
        ".productSearch":new FakeElement(),
        ".price":new FakeElement(),
        ".qty":new FakeElement(),
        ".gst":new FakeElement(),
        ".discount":new FakeElement()
    };
    rowValues[".productId"].value = "1";
    rowValues[".productSearch"].value = "Test item";
    rowValues[".price"].value = "100";
    rowValues[".qty"].value = "1";
    rowValues[".gst"].value = "18";
    rowValues[".discount"].value = "0";
    state.rows.push({
        querySelector:selector=>rowValues[selector],
        values:rowValues
    });

    elements.get("customer").value = "Hari Prasad";
    elements.get("phone").value = "123";
    elements.get("email").value = "hari@example.test";
    elements.get("address").value = "Main Street";
    elements.get("paidAmount").value = "0";
    elements.get("paymentMethod").value = "Cash";
    elements.get("generateInvoiceButton").textContent = "Generate Invoice";

    return {context,elements,state,row:state.rows[0]};
}

function invoiceMessage(result){
    const banner = result.children[0];
    return banner && banner.children[0].textContent;
}

test("invoice form validation and request failures leave the form usable and allow a successful retry", async ()=>{
    const {context,elements,state,row} = createInvoiceUi();
    const customer = elements.get("customer");
    const productSearch = row.values[".productSearch"];
    const button = elements.get("generateInvoiceButton");
    const result = elements.get("result");
    const validationCases = [
        {
            setup:()=>{ customer.value = ""; },
            message:/customer name/i
        },
        {
            setup:()=>{
                customer.value = "Hari Prasad";
                state.rows = [];
            },
            message:/at least one product/i
        },
        {
            setup:()=>{
                state.rows = [row];
                row.values[".productId"].value = "";
            },
            message:/choose a product/i
        },
        {
            setup:()=>{
                row.values[".productId"].value = "1";
                row.values[".price"].value = "invalid";
            },
            message:/valid price/i
        },
        {
            setup:()=>{
                row.values[".productId"].value = "1";
                row.values[".price"].value = "100";
                row.values[".qty"].value = "0";
            },
            message:/quantity greater than zero/i
        },
        {
            setup:()=>{
                row.values[".productId"].value = "1";
                row.values[".qty"].value = "1";
                elements.get("paidAmount").value = "-1";
            },
            message:/paid amount/i
        }
    ];

    for(const validationCase of validationCases){
        validationCase.setup();
        await context.generateBill();
        assert.match(invoiceMessage(result),validationCase.message);
        assert.equal(button.disabled,false);
        assert.equal(productSearch.value,"Test item");
        assert.equal(elements.get("phone").value,"123");
        result.children[0].children[1].click();
        assert.equal(result.children.length,0);
    }

    customer.value = "Hari Prasad";
    row.values[".productId"].value = "1";
    row.values[".price"].value = "100";
    row.values[".qty"].value = "1";
    elements.get("paidAmount").value = "0";
    context.fetch = async (url,options)=>{
        state.requests.push({url,options});
        return {ok:false,status:500,json:async()=>({message:"Invoice Save Failed"})};
    };
    const pendingSave = context.generateBill();
    assert.equal(button.disabled,true);
    assert.equal(button.textContent,"Saving...");
    await pendingSave;
    assert.match(invoiceMessage(result),/database error/i);
    assert.equal(button.disabled,false);
    assert.equal(button.textContent,"Generate Invoice");
    assert.equal(customer.value,"Hari Prasad");
    assert.equal(row.values[".qty"].value,"1");

    let fieldClicks = 0;
    customer.addEventListener("click",()=>{ fieldClicks += 1; });
    productSearch.addEventListener("click",()=>{ fieldClicks += 1; });
    result.children[0].children[1].click();
    customer.click();
    productSearch.click();
    assert.equal(result.children.length,0);
    assert.equal(fieldClicks,2);
    assert.equal(customer.disabled,false);
    assert.equal(productSearch.disabled,false);

    context.fetch = async ()=>{
        throw new TypeError("Network unavailable");
    };
    await context.generateBill();
    assert.match(invoiceMessage(result),/could not reach/i);
    assert.equal(button.disabled,false);

    context.fetch = async (url,options)=>{
        state.requests.push({url,options});
        return {ok:true,json:async()=>({message:"Invoice Saved"})};
    };
    await context.generateBill();
    assert.equal(button.disabled,false);
    assert.equal(invoiceMessage(result),"Invoice saved successfully.");
    assert.equal(state.opened.length,1);
    const savedInvoice = JSON.parse(state.requests[state.requests.length - 1].options.body);
    assert.equal(savedInvoice.customer_name,"Hari Prasad");
    assert.equal(savedInvoice.items[0].quantity,1);
    assert.equal(state.errors.length,2);
});

test("customer autocomplete supports prefix, partial, case-insensitive, keyboard, selection, and no-match behavior", async ()=>{
    const ids = ["customer","customerSearch","customerSuggestions","phone","email","address","tbody","staff"];
    const elements = new Map(ids.map(id=>[id,new FakeElement()]));
    const documentListeners = new Map();
    const requests = [];
    let domReady;
    const document = {
        getElementById: id=>elements.get(id),
        createElement: ()=>new FakeElement(),
        addEventListener: (name, callback)=>{
            if(name === "DOMContentLoaded") domReady = callback;
            else documentListeners.set(name, callback);
        }
    };
    const context = vm.createContext({
        document,
        console,
        fetch: async (url, options={})=>{
            requests.push({url,method:options.method || "GET"});
            return {
                ok: true,
                json: async()=>{
                    if(url === "/customers"){
                        return [
                            { name:"Hari Prasad", phone:"111", email:"hari@example.test", address:"Hari Street" },
                            { name:"Hari Kumar", phone:"222", email:"kumar@example.test", address:"Kumar Street" },
                            { name:"Harish", phone:"333", email:"harish@example.test", address:"Harish Street" },
                            { name:"Harini", phone:"444", email:"harini@example.test", address:"Harini Street" },
                            { name:"Rahul", phone:"555", email:"rahul@example.test", address:"Rahul Street" },
                            { name:"Ravi Hari", phone:"666", email:"ravi@example.test", address:"Ravi Street" }
                        ];
                    }
                    if(url === "/settings") return { invoice_prefix:"INV" };
                    return [];
                }
            };
        }
    });

    vm.runInContext(
        fs.readFileSync(path.join(root,"public","app.js"),"utf8"),
        context
    );
    domReady();
    await context.loadCustomers();

    elements.get("customer").value = "Har";
    context.searchCustomers();
    assert.deepEqual(
        elements.get("customerSuggestions").children.map(item=>item.textContent),
        ["Hari Prasad","Hari Kumar","Harish","Harini","Ravi Hari"]
    );

    elements.get("customer").value = "KUM";
    context.searchCustomers();
    assert.deepEqual(
        elements.get("customerSuggestions").children.map(item=>item.textContent),
        ["Hari Kumar"]
    );

    elements.get("customer").value = "rah";
    context.searchCustomers();
    assert.deepEqual(
        elements.get("customerSuggestions").children.map(item=>item.textContent),
        ["Rahul"]
    );

    elements.get("customer").value = "Not A Customer";
    context.searchCustomers();
    assert.equal(
        elements.get("customerSuggestions").children[0].textContent,
        "No matching customers found."
    );

    elements.get("customer").value = "Har";
    context.searchCustomers();
    let prevented = false;
    context.handleCustomerKeydown({
        key: "ArrowDown",
        preventDefault(){ prevented = true; }
    });
    assert.equal(prevented, true);
    context.handleCustomerKeydown({
        key: "Enter",
        preventDefault(){ prevented = true; }
    });
    assert.equal(elements.get("customer").value, "Hari Prasad");
    assert.equal(elements.get("phone").value, "111");
    assert.equal(elements.get("email").value, "hari@example.test");
    assert.equal(elements.get("address").value, "Hari Street");
    assert.equal(elements.get("customerSuggestions").style.display, "none");

    elements.get("customer").value = "Har";
    context.searchCustomers();
    context.handleCustomerKeydown({
        key: "ArrowUp",
        preventDefault(){}
    });
    context.handleCustomerKeydown({
        key: "Enter",
        preventDefault(){}
    });
    assert.equal(elements.get("customer").value, "Ravi Hari");

    elements.get("customer").value = "Har";
    context.searchCustomers();
    context.handleCustomerKeydown({ key:"Escape" });
    assert.equal(elements.get("customerSuggestions").style.display, "none");

    elements.get("customer").value = "Har";
    context.searchCustomers();
    documentListeners.get("click")({ target:new FakeElement() });
    assert.equal(elements.get("customerSuggestions").style.display, "none");
    assert.ok(requests.every(request=>request.method === "GET"));
    assert.equal(requests.filter(request=>request.url === "/customers").length, 2);
});

test("invoice Back navigation preserves history, closes a child window, and falls back safely", ()=>{
    const source = fs.readFileSync(path.join(root,"public","invoice-view.js"),"utf8");
    const functionSource = getFunctionSource(source,"goBack");
    assert.ok(functionSource, "invoice view should define goBack");

    const run = ({referrer="",historyLength=1,opener=null})=>{
        const calls = [];
        const window = {
            location: {
                origin:"http://billing.test",
                replace:url=>calls.push(["replace",url])
            },
            history: {
                length:historyLength,
                back:()=>calls.push(["back"])
            },
            close:()=>calls.push(["close"]),
            opener
        };
        const context = vm.createContext({
            window,
            document:{referrer}
        });
        vm.runInContext(`${functionSource}\ngoBack();`, context);
        return calls;
    };

    assert.deepEqual(
        run({referrer:"http://billing.test/invoices.html",historyLength:2}),
        [["back"]]
    );
    assert.deepEqual(
        run({
            referrer:"http://billing.test/index.html",
            opener:{closed:false}
        }),
        [["close"]]
    );
    assert.deepEqual(
        run({referrer:"http://billing.test/customers.html"}),
        [["replace","http://billing.test/customers.html"]]
    );
    assert.deepEqual(run({}), [["replace","/invoices.html"]]);

    const html = fs.readFileSync(path.join(root,"public","invoice-view.html"),"utf8");
    assert.ok(html.indexOf('id="invoiceNavigation"') < html.indexOf('id="invoiceArea"'));
    assert.match(html, /#invoiceNavigation\s*\{\s*display:none !important;/);
    assert.match(source, /getElementById\("invoiceArea"\)/);

    const invoiceArea = {};
    let savedElement;
    let saveCount = 0;
    let printCount = 0;
    const pdfContext = vm.createContext({
        document:{getElementById:id=>id === "invoiceArea" ? invoiceArea : null},
        window:{print:()=>{printCount += 1;}},
        html2pdf:()=>{
            const worker = {
                set(){ return worker; },
                from(element){ savedElement = element; return worker; },
                save(){ saveCount += 1; }
            };
            return worker;
        }
    });
    const downloadFunction = getFunctionSource(source,"downloadPDF");
    const printFunction = getFunctionSource(source,"printInvoice");
    assert.ok(downloadFunction);
    assert.ok(printFunction);
    vm.runInContext(
        `${downloadFunction}\n${printFunction}\ndownloadPDF();printInvoice();`,
        pdfContext
    );
    assert.equal(savedElement,invoiceArea);
    assert.equal(saveCount,1);
    assert.equal(printCount,1);
});
