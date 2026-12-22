const bcrypt = require("bcrypt");
const nodemailer = require("nodemailer");

const otpStore = new Map();
const express = require("express");
const router = express.Router();
const db = require("../../db");
const authSession = require("../../auth-session");
const crypto = require("crypto");

const transporter =
nodemailer.createTransport({

service:"gmail",

auth:{

user: process.env.EMAIL_USER,

pass: process.env.EMAIL_PASS

}

});

router.post("/", async (req,res)=>{

const { username, password } = req.body;

try{

const user =
db.prepare(
"SELECT * FROM users WHERE username=?"
).get(username);

if(!user){

return res.json({
success:false
});

}

const isMatch =
await bcrypt.compare(
password,
user.password
);

if(!isMatch){

return res.json({
success:false
});

}

authSession.createSession(res, user);

res.json({
success:true,
role:user.role
});

}
catch(err){

console.log(err);

res.json({
success:false
});

}

});

router.get("/setup-status", (req,res)=>{
    try{
        const userCount =
        db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
        res.json({ setupRequired: userCount === 0 });
    }
    catch(err){
        console.log("Initial setup status failed:", err);
        res.status(500).json({ message:"Initial Setup Status Failed" });
    }
});

router.post("/initial-setup", async (req,res)=>{
    const { username, password } = req.body;

    if(typeof username !== "string" || !username.trim() ||
       username.trim().length > 50 || /[<>]/.test(username)){
        return res.status(400).json({ message:"Enter a valid administrator username." });
    }
    if(typeof password !== "string" || password.length < 12){
        return res.status(400).json({ message:"Administrator password must be at least 12 characters." });
    }

    try{
        const hashedPassword = await bcrypt.hash(password, 10);
        const createFirstAdmin = db.transaction(()=>{
            const userCount =
            db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
            if(userCount !== 0){
                return false;
            }

            db.prepare(`
                INSERT INTO users (username,password,email,role)
                VALUES(?,?,?,'admin')
            `).run(username.trim(), hashedPassword, "");
            return true;
        });

        if(!createFirstAdmin()){
            return res.status(409).json({
                message:"An administrator account already exists. Sign in instead."
            });
        }

        res.json({ success:true });
    }
    catch(err){
        console.log("Initial administrator setup failed:", err);
        res.status(500).json({ message:"Administrator Setup Failed" });
    }
});

router.post(
"/change-password",
authSession.requireAuth,
async (req,res)=>{

const {
currentPassword,
newPassword
} = req.body;

try{

const user =
db.prepare(
"SELECT * FROM users WHERE id=?"
).get(req.session.userId);
if(!user){
    return res.status(401).json({ success:false, message:"User not found" });
}

const isMatch =
await bcrypt.compare(
currentPassword,
user.password
);

if(!isMatch){

return res.json({
success:false,
message:"Current Password Incorrect"
});

}

if(typeof newPassword !== "string" || newPassword.length < 8){
    return res.status(400).json({
        success:false,
        message:"Password must be at least 8 characters"
    });
}

const hashedPassword =
await bcrypt.hash(
newPassword,
10
);

db.prepare(
"UPDATE users SET password=? WHERE id=?"
).run(hashedPassword, req.session.userId);

res.json({
success:true,
message:"Password Changed Successfully"
});

}
catch(err){

console.log(err);

}

});

router.post("/logout", (req,res)=>{
    authSession.destroySession(req,res);
    res.json({ success:true });
});

router.get(
"/test-email",
authSession.requireAdmin,
async (req,res)=>{

try{

await transporter.sendMail({

from:'"Billing Pro" <billingpro678@gmail.com>',

to:"billingpro678@gmail.com",

subject:"Billing Pro Test",

text:"Email Sending Working Successfully"

});

res.send(
"Email Sent Successfully"
);

}catch(err){

console.log(err);

res.send(
"Email Failed"
);

}

});

router.post(
"/send-otp",
(req,res)=>{

try{

const settings =
db.prepare(
"SELECT recovery_email FROM settings WHERE id=1"
).get();

const email =
settings.recovery_email;
if(!email){
    return res.status(400).json({
        success:false,
        message:"Recovery email is not configured"
    });
}

const admin =
db.prepare(
"SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1"
).get();

if(!admin){
    return res.status(400).json({
        success:false,
        message:"Administrator account not found"
    });
}

const otp =
crypto.randomInt(100000,1000000).toString();
otpStore.set("admin", {
    hash: crypto.createHash("sha256").update(otp).digest("hex"),
    expiresAt: Date.now() + (10 * 60 * 1000),
    attempts: 0,
    userId: admin.id
});

transporter.sendMail({

from:"billingpro678@gmail.com",

to: email,

subject:"Billing Pro Password Reset",

text:`
Billing Pro Password Reset

Your OTP is: ${otp}

This OTP is valid for 10 minutes.

If you did not request this reset, please ignore this email.

Billing Pro Team
`

}, (err, info) => {

if(err){

console.log("EMAIL ERROR:", err);

}else{

console.log("EMAIL SENT:", info.response);

}

});

res.json({
success:true
});

}
catch(err){

console.log(err);

res.json({
success:false
});

}

});

router.post(
"/verify-otp",
(req,res)=>{

const {otp} = req.body;
const state = otpStore.get("admin");

if(!state || state.expiresAt < Date.now()){
    otpStore.delete("admin");
    return res.status(400).json({ success:false });
}

if(state.attempts >= 5){
    otpStore.delete("admin");
    return res.status(429).json({
        success:false,
        message:"Too many OTP attempts"
    });
}

const receivedHash =
crypto.createHash("sha256").update(String(otp || "")).digest("hex");
const valid =
receivedHash.length === state.hash.length &&
crypto.timingSafeEqual(
    Buffer.from(receivedHash),
    Buffer.from(state.hash)
);

if(!valid){
    state.attempts += 1;
    return res.status(400).json({ success:false });
}

otpStore.delete("admin");
authSession.createResetSession(res, state.userId);
res.json({ success:true });

});

router.post(
"/reset-password",
async (req,res)=>{

const {newPassword} =
req.body;
if(typeof newPassword !== "string" || newPassword.length < 8){
    return res.status(400).json({
        success:false,
        message:"Password must be at least 8 characters"
    });
}

const userId =
authSession.consumeResetSession(req,res);
if(!userId){
    return res.status(401).json({
        success:false,
        message:"Valid password reset session required"
    });
}

const hashedPassword =
await bcrypt.hash(
newPassword,
10
);

db.prepare(
"UPDATE users SET password=? WHERE id=?"
).run(hashedPassword,userId);

res.json({
success:true
});

});

// Get All Users

router.get("/users",authSession.requireAdmin,(req,res)=>{

try{

const users =
db.prepare(
"SELECT id,username,email,role FROM users"
).all();

res.json(users);

}
catch(err){

console.log(err);

res.status(500).json({
message:"User Fetch Failed"
});

}

});

router.post(
"/update-user",
authSession.requireAdmin,
async (req,res)=>{

const {
id,
username,
password,
role
} = req.body;

if(!Number.isInteger(Number(id))){
    return res.status(400).json({ success:false, message:"Invalid user ID" });
}
if(!username || typeof username !== "string" || username.length > 50){
    return res.status(400).json({ success:false, message:"Invalid username" });
}
if(/[<>]/.test(username)){
    return res.status(400).json({ success:false, message:"Invalid username" });
}
if(!["admin","staff"].includes(role)){
    return res.status(400).json({ success:false, message:"Invalid role" });
}
if(typeof password !== "string" || password.length < 8){
    return res.status(400).json({ success:false, message:"Password must be at least 8 characters" });
}

const duplicate =
db.prepare(
"SELECT id FROM users WHERE username=? AND id<>?"
).get(username.trim(), Number(id));
if(duplicate){
    return res.status(409).json({ success:false, message:"Username already exists" });
}

const hashedPassword =
await bcrypt.hash(
password,
10
);

db.prepare(
`
UPDATE users
SET
username=?,
password=?,
role=?
WHERE id=?
`
).run(
username.trim(),
hashedPassword,
role,
id
);

res.json({
success:true
});

});

router.post(
"/add-user",
authSession.requireAdmin,
async (req,res)=>{

const {
username,
password,
role
} = req.body;

if(typeof username !== "string"){
    return res.status(400).json({ success:false, message:"Invalid username" });
}
const normalizedUsername = username.trim();
if(!normalizedUsername || normalizedUsername.length > 50 || /[<>]/.test(normalizedUsername)){
    return res.status(400).json({ success:false, message:"Invalid username" });
}
if(!["admin","staff"].includes(role)){
    return res.status(400).json({ success:false, message:"Invalid role" });
}
if(typeof password !== "string" || password.length < 8){
    return res.status(400).json({ success:false, message:"Password must be at least 8 characters" });
}

const duplicate =
db.prepare(
"SELECT id FROM users WHERE lower(username)=lower(?)"
).get(normalizedUsername);
if(duplicate){
    return res.status(409).json({ success:false, message:"Username already exists" });
}

try{
    const hashedPassword =
    await bcrypt.hash(password,10);

    db.prepare(
    `
    INSERT INTO users
    (username,password,role)
    VALUES(?,?,?)
    `
    ).run(
    normalizedUsername,
    hashedPassword,
    role
    );
}
catch(err){
    if(err && err.code === "SQLITE_CONSTRAINT_UNIQUE"){
        return res.status(409).json({
            success:false,
            message:"Username already exists"
        });
    }

    console.log("User creation failed:",err);
    return res.status(500).json({
        success:false,
        message:"User creation failed"
    });
}

res.json({
success:true,
message:"Staff added successfully"
});

});

router.delete(
"/delete-user/:id",
authSession.requireAdmin,
(req,res)=>{

try{

const admins =
db.prepare(
"SELECT * FROM users WHERE role='admin'"
).all();

const user =
db.prepare(
"SELECT * FROM users WHERE id=?"
).get(req.params.id);

if(!user){
    return res.json({ success:false, message:"User not found" });
}

if(
user.role === "admin" &&
admins.length === 1
){

return res.json({
success:false,
message:"Cannot Delete Last Admin"
});

}

db.prepare(
"DELETE FROM users WHERE id=?"
).run(req.params.id);

res.json({
success:true
});

}
catch(err){

console.log(err);

res.status(500).json({
success:false
});

}

});

router.get(
"/staff-users",
authSession.requireAuth,
(req,res)=>{

try{

const users =
db.prepare(
"SELECT username FROM users"
).all();

res.json(users);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Staff Fetch Failed"
});

}

});




module.exports = router;