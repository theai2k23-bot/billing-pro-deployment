const db = require("./db");

db.exec(`

CREATE TABLE IF NOT EXISTS products (
id INTEGER PRIMARY KEY AUTOINCREMENT,
product_name TEXT,
category TEXT,
price REAL,
gst REAL,
stock INTEGER
);

CREATE TABLE IF NOT EXISTS customers (
id INTEGER PRIMARY KEY AUTOINCREMENT,
name TEXT,
phone TEXT,
email TEXT,
address TEXT
);

CREATE TABLE IF NOT EXISTS users (
id INTEGER PRIMARY KEY AUTOINCREMENT,
username TEXT,
password TEXT,
email TEXT,
role TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
id INTEGER PRIMARY KEY AUTOINCREMENT,
invoice_no TEXT,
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
created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS invoice_items (
id INTEGER PRIMARY KEY AUTOINCREMENT,
invoice_no TEXT,
product_id INTEGER,
product_name TEXT,
quantity INTEGER,
price REAL,
gst REAL,
discount REAL,
total REAL
);

CREATE TABLE IF NOT EXISTS settings (
id INTEGER PRIMARY KEY AUTOINCREMENT,
company_name TEXT,
phone TEXT,
email TEXT,
address TEXT,
gst_number TEXT,
invoice_prefix TEXT,
logo TEXT,
invoice_background TEXT,
banner TEXT,
password TEXT,
recovery_email TEXT,
staff_names TEXT,
auto_backup TEXT,
backup_destination TEXT,
backup_time TEXT,
last_backup_date TEXT
);

INSERT OR IGNORE INTO settings (
id, company_name, invoice_prefix, auto_backup,
backup_destination, backup_time, last_backup_date
) VALUES (
1, 'Billing Pro', 'INV', 'OFF', 'LOCAL', '23:00', ''
);

`);