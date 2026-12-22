const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");
const {roundMoney,calculatePrice} = require("../../pricing");

function hasProductPricingColumn(){
    try{
        return db.prepare("PRAGMA table_info(products)").all()
            .some(column=>column.name==="price_includes_gst");
    }
    catch(error){
        return false;
    }
}

function serializeProduct(product){
    const storedPrice = Number(product.price || 0);
    const gstRate = Number(product.gst || 0);
    const priceIncludesGst = hasProductPricingColumn()
        ? Number(product.price_includes_gst || 0) === 1
        : false;
    const values = calculatePrice(storedPrice,gstRate,priceIncludesGst);
    return {
        ...product,
        price:values.inclusivePrice,
        taxable_price:values.taxableValue,
        gst_amount:values.gstAmount,
        price_includes_gst:priceIncludesGst ? 1 : 0
    };
}

router.get("/",authSession.requireAuth,(req,res)=>{

try{

const products =
db.prepare(
"SELECT * FROM products"
).all();

res.json(products.map(serializeProduct));

}
catch(err){

console.log(err);

res.status(500).json({
message:"Fetch Failed"
});

}

});

router.post("/",authSession.requireAuth,(req,res)=>{

const {
product_name,
category,
price,
gst,
stock
} = req.body;

if(typeof product_name !== "string" || !product_name.trim() ||
   typeof category !== "string" || !category.trim()){
    return res.status(400).json({message:"Invalid Product Data"});
}
if(/[<>]/.test(product_name) || /[<>]/.test(category)){
    return res.status(400).json({message:"Invalid characters in product data"});
}

if(

isNaN(price) ||
isNaN(gst) ||
isNaN(stock) ||

Number(price) <= 0 ||
Number(gst) < 0 ||
Number(stock) < 0 ||
!Number.isInteger(Number(stock))

){

return res.status(400).json({
message:"Invalid Product Data"
});

}

try{

const normalizedPrice = roundMoney(price);
const normalizedGst = roundMoney(gst);
const normalizedStock = Number(stock);
if(!Number.isFinite(normalizedPrice) || normalizedPrice <= 0 ||
   !Number.isFinite(normalizedGst) || normalizedGst < 0 ||
   !Number.isInteger(normalizedStock) || normalizedStock < 0){
    return res.status(400).json({message:"Invalid Product Data"});
}
calculatePrice(normalizedPrice,normalizedGst,true);

if(hasProductPricingColumn()){
    db.prepare(
    `
    INSERT INTO products
    (product_name,category,price,gst,stock,price_includes_gst)
    VALUES(?,?,?,?,?,1)
    `
    ).run(
    product_name.trim(),
    category.trim(),
    normalizedPrice,
    normalizedGst,
    normalizedStock
    );
}
else{
    db.prepare(
    `
    INSERT INTO products
    (product_name,category,price,gst,stock)
    VALUES(?,?,?,?,?)
    `
    ).run(
    product_name.trim(),
    category.trim(),
    normalizedPrice,
    normalizedGst,
    normalizedStock
    );
}

res.json({
message:"Product Added"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Product Save Failed"
});

}

});

router.delete("/:id",authSession.requireAdmin,(req,res)=>{

try{

db.prepare(
"DELETE FROM products WHERE id=?"
).run(req.params.id);

res.json({
message:"Product Deleted"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Delete Failed"
});

}

});

router.get(
"/low-stock",
authSession.requireAuth,
(req,res)=>{

try{

const result =
db.prepare(
`
SELECT
product_name,
stock
FROM products
WHERE stock <= 5
ORDER BY stock ASC
`
).all();

res.json(result);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Low Stock Fetch Failed"
});

}

});

router.post(
"/update-stock",
authSession.requireAuth,
(req,res)=>{

const {
product_id,
action
} = req.body;

let query = "";

if(action === "add"){

query = `
UPDATE products
SET stock = stock + 1
WHERE id=?
`;

}
else{
if(action !== "minus"){
    return res.status(400).json({message:"Invalid stock action"});
}
query = `
UPDATE products
SET stock = stock - 1
WHERE id=?
AND stock > 0
`;

}

try{

const result =
db.prepare(query).run(product_id);
if(result.changes !== 1){
    return res.status(404).json({message:"Product or stock could not be updated"});
}

res.json({
message:"Stock Updated"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Stock Update Failed"
});

}

});

router.put("/:id",authSession.requireAuth,(req,res)=>{

const {
product_name,
category,
price,
gst,
stock
} = req.body;

if(typeof product_name !== "string" || !product_name.trim() ||
   typeof category !== "string" || !category.trim() ||
   isNaN(price) || isNaN(gst) ||
   Number(price) <= 0 || Number(gst) < 0 ||
   /[<>]/.test(product_name) || /[<>]/.test(category)){
    return res.status(400).json({message:"Invalid Product Data"});
}

try{
const normalizedPrice = roundMoney(price);
const normalizedGst = roundMoney(gst);
calculatePrice(normalizedPrice,normalizedGst,true);
const existing = db.prepare("SELECT id FROM products WHERE id=?").get(req.params.id);
if(!existing){
    return res.status(404).json({message:"Product not found"});
}

let stockUpdate = "";
const params = [
    product_name.trim(),
    category.trim(),
    normalizedPrice,
    normalizedGst
];
if(stock !== undefined){
    if(isNaN(stock) || Number(stock)<0 || !Number.isInteger(Number(stock))){
        return res.status(400).json({message:"Invalid stock"});
    }
    stockUpdate=", stock=?";
    params.push(Number(stock));
}
if(hasProductPricingColumn()){
    stockUpdate += ", price_includes_gst=1";
}
params.push(req.params.id);

const result=db.prepare(
`UPDATE products
 SET product_name=?,category=?,price=?,gst=?${stockUpdate}
 WHERE id=?`
).run(...params);
if(result.changes !== 1){
    return res.status(404).json({message:"Product not found"});
}

res.json({
message:"Updated"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Update Failed"
});

}

});

module.exports = router;