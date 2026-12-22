const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");

router.get("/", authSession.requireAuth, (req,res)=>{

try{

const customers =
db.prepare(
"SELECT * FROM customers"
).all();

res.json(customers);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Customer Fetch Failed"
});

}

});

router.post("/", authSession.requireAuth, (req,res)=>{

const {
name,
phone,
email,
address
} = req.body;

if(typeof name !== "string" || !name.trim()){
    return res.status(400).json({message:"Customer name is required"});
}
if(/[<>]/.test(name)){
    return res.status(400).json({message:"Invalid characters in customer name"});
}
if(email && typeof email === "string" && email.length > 254){
    return res.status(400).json({message:"Invalid email"});
}

try{

const duplicate =
db.prepare(
"SELECT id FROM customers WHERE lower(trim(name))=lower(trim(?))"
).get(name.trim());
if(duplicate){
    return res.status(409).json({
        message:"Customer already exists"
    });
}

db.prepare(

`
INSERT INTO customers
(name,phone,email,address)
VALUES(?,?,?,?)
`

).run(
name.trim(),
typeof phone === "string" ? phone : "",
typeof email === "string" ? email : "",
typeof address === "string" ? address : ""

);

res.json({
message:"Customer Added"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Customer Add Failed"
});

}

});

router.put("/:id",authSession.requireAuth,(req,res)=>{
const {name,phone,email,address} = req.body;

if(typeof name !== "string" || !name.trim()){
    return res.status(400).json({message:"Customer name is required"});
}
if(/[<>]/.test(name)){
    return res.status(400).json({message:"Invalid characters in customer name"});
}
if(email && typeof email === "string" && email.length > 254){
    return res.status(400).json({message:"Invalid email"});
}

try{
    const duplicate =
    db.prepare(
    "SELECT id FROM customers WHERE lower(trim(name))=lower(trim(?)) AND id<>?"
    ).get(name.trim(),req.params.id);
    if(duplicate){
        return res.status(409).json({message:"Customer already exists"});
    }

    const result =
    db.prepare(`
        UPDATE customers
        SET name=?,phone=?,email=?,address=?
        WHERE id=?
    `).run(
        name.trim(),
        typeof phone === "string" ? phone : "",
        typeof email === "string" ? email : "",
        typeof address === "string" ? address : "",
        req.params.id
    );
    if(result.changes !== 1){
        return res.status(404).json({message:"Customer not found"});
    }

    res.json({message:"Customer Updated"});
}
catch(err){
    console.log(err);
    res.status(500).json({message:"Customer Update Failed"});
}
});

router.delete("/:id",authSession.requireAdmin,(req,res)=>{

try{

db.prepare(
"DELETE FROM customers WHERE id=?"
).run(req.params.id);

res.json({
message:"Customer Deleted"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Delete Failed"
});

}

});


module.exports = router;