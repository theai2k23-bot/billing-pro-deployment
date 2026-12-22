const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");

const root = path.join(__dirname, "..");
const authRoutePath = path.join(root, "public", "routes", "auth.js");

function createAuthRoutes(db){
    const routes = new Map();
    const router = {
        get(route,...handlers){
            routes.set(`GET ${route}`,handlers[handlers.length - 1]);
            return router;
        },
        post(route,...handlers){
            routes.set(`POST ${route}`,handlers[handlers.length - 1]);
            return router;
        },
        delete(route,...handlers){
            routes.set(`DELETE ${route}`,handlers[handlers.length - 1]);
            return router;
        }
    };
    const authSession = {
        requireAuth:(req,res,next)=>next(),
        requireAdmin:(req,res,next)=>next(),
        createSession(){},
        destroySession(){},
        createResetSession(){},
        consumeResetSession:()=>null
    };
    const originalLoad = Module._load;

    Module._load = function(request,parent,isMain){
        if(request === "express"){
            return {Router:()=>router};
        }
        if(request === "bcrypt"){
            return {
                hash:async password=>`hashed:${password}`,
                compare:async()=>false
            };
        }
        if(request === "nodemailer"){
            return {createTransport:()=>({sendMail:async()=>{}})};
        }
        if(request === "../../db" && parent.filename === authRoutePath){
            return db;
        }
        if(request === "../../auth-session" && parent.filename === authRoutePath){
            return authSession;
        }
        return originalLoad.call(this,request,parent,isMain);
    };

    try{
        delete require.cache[authRoutePath];
        require(authRoutePath);
    }
    finally{
        Module._load = originalLoad;
        delete require.cache[authRoutePath];
    }

    return routes;
}

function makeResponse(body,status=200){
    return {
        ok:status >= 200 && status < 300,
        status,
        json:async()=>body
    };
}

function makeRouteResponse(){
    return {
        statusCode:200,
        body:null,
        status(code){
            this.statusCode = code;
            return this;
        },
        json(body){
            this.body = body;
            return this;
        }
    };
}

class MockElement{
    constructor(document,tagName="div"){
        this.ownerDocument = document;
        this.tagName = tagName;
        this.children = [];
        this.listeners = new Map();
        this.attributes = {};
        this.className = "";
        this.textContent = "";
        this.value = "";
        this.hidden = false;
        this.disabled = false;
        this.isConnected = true;
        this.classList = {
            add:name=>{
                if(!this.className.split(/\s+/).includes(name)){
                    this.className = `${this.className} ${name}`.trim();
                }
            },
            remove:name=>{
                this.className = this.className
                    .split(/\s+/)
                    .filter(value=>value && value !== name)
                    .join(" ");
            },
            contains:name=>this.className.split(/\s+/).includes(name)
        };
    }

    addEventListener(type,callback){
        if(!this.listeners.has(type)){
            this.listeners.set(type,[]);
        }
        this.listeners.get(type).push(callback);
    }

    dispatch(type,values={}){
        if(type === "click" && this.tagName === "button"){
            this.focus();
        }
        const event = {
            target:this,
            defaultPrevented:false,
            propagationStopped:false,
            preventDefault(){ this.defaultPrevented = true; },
            stopPropagation(){ this.propagationStopped = true; },
            ...values
        };
        for(const callback of this.listeners.get(type) || []){
            callback(event);
        }
        return event;
    }

    appendChild(child){
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    replaceChildren(...children){
        this.children.forEach(child=>{ child.isConnected = false; });
        this.children = [];
        children.forEach(child=>this.appendChild(child));
    }

    setAttribute(name,value){
        this.attributes[name] = String(value);
    }

    removeAttribute(name){
        delete this.attributes[name];
    }

    focus(){
        this.ownerDocument.activeElement = this;
    }
}

function createUserPageHarness(){
    const elements = new Map();
    const documentListeners = new Map();
    const notifications = [];
    const records = [{id:1,username:"admin",role:"admin"}];
    const requests = [];
    let nextId = 2;
    const ids = [
        "addUserButton","backToSettings","userTable","userDialog","userDialogTitle",
        "closeUserDialog","cancelUserDialog","userForm","userName","userPassword",
        "userPasswordLabel","userPasswordHelp","userRoleField","userRole","saveUserButton"
    ];
    const buttonIds = new Set([
        "addUserButton","backToSettings","closeUserDialog","cancelUserDialog","saveUserButton"
    ]);

    const document = {
        activeElement:null,
        getElementById(id){
            return elements.get(id) || null;
        },
        createElement(tagName){
            return new MockElement(document,tagName);
        },
        addEventListener(type,callback){
            documentListeners.set(type,callback);
        }
    };

    ids.forEach(id=>{
        const element = new MockElement(document,buttonIds.has(id) ? "button" : "div");
        elements.set(id,element);
    });
    elements.get("userDialog").hidden = true;

    const window = {
        localStorage:{getItem:key=>key === "role" ? "admin" : null},
        location:{
            assign(){},
            replace(){}
        },
        BillingNotifications:{
            notify:(type,message)=>notifications.push({type,message}),
            confirm:async()=>false
        }
    };

    async function fetch(url,options={}){
        requests.push({url,options});
        if(url === "/login/users"){
            return makeResponse(records.map(user=>({...user})));
        }
        if(url === "/login/add-user"){
            const user = JSON.parse(options.body);
            records.push({id:nextId++,username:user.username,role:user.role});
            return makeResponse({success:true,message:"Staff added successfully"});
        }
        throw new Error(`Unexpected request: ${url}`);
    }

    const context = vm.createContext({document,window,fetch});
    vm.runInContext(
        fs.readFileSync(path.join(root,"public","user-management.js"),"utf8"),
        context
    );

    return {
        document,
        elements,
        notifications,
        records,
        requests,
        documentListeners,
        settle:()=>new Promise(resolve=>setImmediate(resolve))
    };
}

test("user management uses an accessible custom form and avoids native dialogs", ()=>{
    const html = fs.readFileSync(path.join(root,"public","user-management.html"),"utf8");
    const script = fs.readFileSync(path.join(root,"public","user-management.js"),"utf8");
    const css = fs.readFileSync(path.join(root,"public","user-management.css"),"utf8");

    assert.match(html,/notifications\.css/);
    assert.match(html,/notifications\.js/);
    assert.match(html,/role="dialog" aria-modal="false"/);
    assert.match(html,/id="userName"[^>]*required/);
    assert.match(html,/id="userPassword"[^>]*minlength="8"/);
    assert.match(html,/id="cancelUserDialog"/);
    assert.match(css,/\.user-dialog-panel/);
    assert.match(css,/pointer-events:none/);
    assert.doesNotMatch(script,/(^|[^\w.])(?:prompt|alert|confirm)\s*\(/m);
});

test("add-user form handles cancel, validation, Escape, Enter, and list refresh", async ()=>{
    const page = createUserPageHarness();
    await page.settle();
    assert.equal(page.elements.get("userTable").children.length,1);

    const addButton = page.elements.get("addUserButton");
    const dialog = page.elements.get("userDialog");
    const username = page.elements.get("userName");
    const password = page.elements.get("userPassword");
    const form = page.elements.get("userForm");

    addButton.dispatch("click");
    assert.equal(dialog.hidden,false);
    assert.equal(page.document.activeElement,username);
    page.elements.get("cancelUserDialog").dispatch("click");
    assert.equal(dialog.hidden,true);

    addButton.dispatch("click");
    username.value = " \t ";
    password.value = "password123";
    form.dispatch("submit");
    await page.settle();
    assert.equal(dialog.hidden,false);
    assert.equal(page.requests.filter(request=>request.url === "/login/add-user").length,0);
    assert.equal(page.notifications.at(-1).type,"error");

    username.value = " ADMIN ";
    form.dispatch("submit");
    await page.settle();
    assert.equal(page.requests.filter(request=>request.url === "/login/add-user").length,0);
    assert.match(page.notifications.at(-1).message,/already exists/i);

    const keydown = page.documentListeners.get("keydown");
    keydown({
        key:"Escape",
        preventDefault(){},
        stopPropagation(){}
    });
    assert.equal(dialog.hidden,true);

    addButton.dispatch("click");
    username.value = "  new staff  ";
    password.value = "password123";
    form.dispatch("submit");
    await page.settle();

    const createRequest = page.requests.find(request=>request.url === "/login/add-user");
    assert.ok(createRequest);
    assert.equal(JSON.parse(createRequest.options.body).username,"new staff");
    assert.equal(JSON.parse(createRequest.options.body).role,"staff");
    assert.equal(dialog.hidden,true);
    assert.equal(page.records.length,2);
    assert.equal(page.elements.get("userTable").children.length,2);
    assert.equal(page.notifications.at(-1).type,"success");
});

test("add-user route validates names and reports case-insensitive duplicates", async ()=>{
    const db = new DatabaseSync(":memory:");
    db.exec(`
        CREATE TABLE users(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT,
            password TEXT,
            role TEXT
        );
        CREATE UNIQUE INDEX idx_users_username_unique ON users(lower(username));
        INSERT INTO users(username,password,role) VALUES('admin','existing-hash','admin');
    `);
    const addUser = createAuthRoutes(db).get("POST /add-user");

    try{
        const emptyResponse = makeRouteResponse();
        await addUser({
            body:{username:" \t ",password:"password123",role:"staff"}
        },emptyResponse);
        assert.equal(emptyResponse.statusCode,400);
        assert.equal(emptyResponse.body.success,false);

        const duplicateResponse = makeRouteResponse();
        await addUser({
            body:{username:" ADMIN ",password:"password123",role:"staff"}
        },duplicateResponse);
        assert.equal(duplicateResponse.statusCode,409);
        assert.match(duplicateResponse.body.message,/already exists/i);
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").get().count,1);

        const createdResponse = makeRouteResponse();
        await addUser({
            body:{username:"  staff-one  ",password:"password123",role:"staff"}
        },createdResponse);
        assert.equal(createdResponse.statusCode,200);
        assert.equal(createdResponse.body.success,true);
        assert.equal(
            db.prepare("SELECT username FROM users WHERE id=2").get().username,
            "staff-one"
        );
    }
    finally{
        db.close();
    }
});
