if(
localStorage.getItem("role")
!== "admin"
){

alert(
"Access Denied"
);

window.location =
"/dashboard.html";

}

loadSettings();

async function loadSettings(){

const response =
await fetch("/settings");

const data =
await response.json();

document.getElementById(
"company_name"
).value =
data.company_name || "";

document.getElementById(
"phone"
).value =
data.phone || "";

document.getElementById(
"email"
).value =
data.email || "";

document.getElementById(
"address"
).value =
data.address || "";

document.getElementById(
"gst_number"
).value =
data.gst_number || "";

document.getElementById(
"invoice_prefix"
).value =
data.invoice_prefix || "";

document.getElementById(
"recovery_email"
).value =
data.recovery_email || "";

if(data.invoice_background){

document.getElementById(
"backgroundPreview"
).src =
"/uploads/" +
data.invoice_background;

document.getElementById(
"backgroundPreview"
).style.display =
"block";

}

document.getElementById(
"auto_backup"
).value =
data.auto_backup || "OFF";

document.getElementById(
"backup_time"
).value =
data.backup_time || "";

}

async function saveSettings(){

await fetch(

"/settings",

{

method:"POST",

headers:{
"Content-Type":
"application/json"
},

body:JSON.stringify({

company_name:
document.getElementById(
"company_name"
).value,

phone:
document.getElementById(
"phone"
).value,

email:
document.getElementById(
"email"
).value,

address:
document.getElementById(
"address"
).value,

gst_number:
document.getElementById(
"gst_number"
).value,

invoice_prefix:
document.getElementById(
"invoice_prefix"
).value,

recovery_email:
document.getElementById(
"recovery_email"
).value,

auto_backup:
document.getElementById(
"auto_backup"
).value,

backup_destination:
"LOCAL",

backup_time:
document.getElementById(
"backup_time"
).value,

})

}

);

alert(
"Settings Saved Successfully"
);

}

async function uploadLogo(){

const file =
document.getElementById(
"logo"
).files[0];

if(!file){

alert(
"Please Select Logo"
);

return;

}

const formData =
new FormData();

formData.append(
"logo",
file
);

const response =
await fetch(

"/settings/upload-logo",

{
method:"POST",
body:formData
}

);

const data =
await response.json();

alert(
data.message
);

}

document
.getElementById("logo")
.addEventListener(
"change",
function(){

const file =
this.files[0];

if(file){

document.getElementById(
"logoPreview"
).src =
URL.createObjectURL(file);

document.getElementById(
"logoPreview"
).style.display =
"block";

}

}
);

async function uploadHeader(){

const file =
document.getElementById(
"invoiceHeader"
).files[0];

if(!file){

alert(
"Select Banner Image"
);

return;

}

const formData =
new FormData();

formData.append(
"background",
file
);

const response =
await fetch(

"/settings/upload-background",

{
method:"POST",
body:formData
}

);

const data =
await response.json();

alert(
data.message
);

}

async function changePassword(){

const currentPassword =
document.getElementById(
"currentPassword"
).value;

const newPassword =
document.getElementById(
"newPassword"
).value;

const confirmPassword =
document.getElementById(
"confirmPassword"
).value;

if(
newPassword !==
confirmPassword
){

alert(
"Passwords Do Not Match"
);

return;

}

const response =
await fetch(

"/login/change-password",

{

method:"POST",

headers:{
"Content-Type":
"application/json"
},

body:JSON.stringify({

currentPassword,
newPassword

})

}

);

const data =
await response.json();

alert(
data.message
);

}

document
.getElementById(
"invoiceHeader"
)
.addEventListener(
"change",
function(){

const file =
this.files[0];

if(file){

document.getElementById(
"backgroundPreview"
).src =
URL.createObjectURL(file);

document.getElementById(
"backgroundPreview"
).style.display =
"block";

}

});

function backupDatabase(){

window.open(
"/settings/database-backup",
"_blank"
);

}

async function restoreDatabase(){

const confirmRestore =
confirm(
"WARNING!\n\nRestoring database will overwrite current data.\n\nContinue?"
);

if(!confirmRestore){
return;
}

const file =
document.getElementById(
"restoreFile"
).files[0];

if(!file){

alert(
"Please Select Backup File"
);

return;

}

const formData =
new FormData();

formData.append(
"backup",
file
);

const response =
await fetch(

"/settings/database-restore",

{
method:"POST",
body:formData
}

);

const data =
await response.json();

alert(
data.message
);

}

async function factoryReset(){

const confirmed =
confirm(
"WARNING!\n\nThis will restore the software to factory settings.\n\nAll business data, products and users will be deleted.\n\nContinue?"
);

if(!confirmed){
return;
}

const response =
await fetch(
"/settings/factory-reset",
{
method:"POST"
}
);

const data =
await response.json();

if(!response.ok){
alert(
data.message || "Factory Reset Failed"
);
return;
}

alert(
"Factory Reset Complete\n\nLogin using:\nUsername: admin\nPassword: admin123"
);

localStorage.clear();

window.location =
"/login.html";

}

async function resetDatabase(){

const confirmed =
confirm(
"WARNING!\n\nThis will delete all invoices, invoice items and customers.\n\nProducts, settings and users will remain safe.\n\nContinue?"
);

if(!confirmed){
return;
}

const response =
await fetch(
"/settings/reset-database",
{
method:"POST"
}
);

const data =
await response.json();

if(!response.ok){
alert(
data.message || "Reset Failed"
);
return;
}

alert(
data.message
);

window.location.reload();

}

