function applyMigrations(db){
    db.exec(`
        CREATE TABLE IF NOT EXISTS invoice_payment_transactions(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT NOT NULL,
            amount REAL NOT NULL,
            method TEXT NOT NULL,
            paid_at TEXT,
            source TEXT NOT NULL DEFAULT 'payment',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            created_by TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_invoice
        ON invoice_payment_transactions(invoice_no, id);

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_date_method
        ON invoice_payment_transactions(paid_at, method);

        CREATE TABLE IF NOT EXISTS invoice_payment_history(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payment_id INTEGER NOT NULL,
            invoice_no TEXT NOT NULL,
            old_amount REAL NOT NULL,
            new_amount REAL NOT NULL,
            old_method TEXT NOT NULL,
            new_method TEXT NOT NULL,
            old_paid_at TEXT,
            new_paid_at TEXT,
            modified_by TEXT,
            modified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS invoice_edit_history(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT NOT NULL,
            old_values TEXT NOT NULL,
            new_values TEXT NOT NULL,
            modified_by TEXT,
            modified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS invoice_return_receipts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            return_no TEXT NOT NULL UNIQUE,
            invoice_no TEXT NOT NULL,
            customer_name TEXT,
            reason TEXT,
            refund_method TEXT NOT NULL,
            return_amount REAL NOT NULL,
            refund_amount REAL NOT NULL,
            credit_amount REAL NOT NULL DEFAULT 0,
            returned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            created_by TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_invoice_returns_invoice
        ON invoice_return_receipts(invoice_no, id);

        CREATE TABLE IF NOT EXISTS invoice_return_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            return_id INTEGER NOT NULL,
            invoice_item_id INTEGER,
            product_id INTEGER,
            product_name TEXT,
            quantity INTEGER NOT NULL,
            unit_price REAL NOT NULL,
            gst REAL NOT NULL DEFAULT 0,
            discount REAL NOT NULL DEFAULT 0,
            return_amount REAL NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_invoice_return_items_return
        ON invoice_return_items(return_id);

        CREATE TABLE IF NOT EXISTS customer_credit_transactions(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_name TEXT NOT NULL,
            amount REAL NOT NULL,
            applied_to_invoice_no TEXT,
            return_id INTEGER,
            source TEXT NOT NULL DEFAULT 'product_return',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        
        CREATE TABLE IF NOT EXISTS purchases(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            purchase_no TEXT NOT NULL UNIQUE,
            purchase_date TEXT NOT NULL,
            supplier_name TEXT NOT NULL,
            supplier_phone TEXT,
            supplier_address TEXT,
            payment_status TEXT NOT NULL DEFAULT 'Pending',
            payment_method TEXT,
            reference_no TEXT,
            notes TEXT,
            total_amount REAL NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS purchase_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            purchase_id INTEGER NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            description TEXT,
            quantity INTEGER NOT NULL,
            unit_price REAL NOT NULL,
            total REAL NOT NULL,
            FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS quotations(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            quotation_no TEXT NOT NULL UNIQUE,
            quotation_date TEXT NOT NULL,
            customer_name TEXT,
            phone TEXT,
            address TEXT,
            subtotal REAL NOT NULL DEFAULT 0,
            discount REAL NOT NULL DEFAULT 0,
            total REAL NOT NULL DEFAULT 0,
            notes TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS quotation_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            quotation_id INTEGER NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            unit_price REAL NOT NULL,
            discount REAL NOT NULL DEFAULT 0,
            total REAL NOT NULL,
            FOREIGN KEY(quotation_id) REFERENCES quotations(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_purchases_date
        ON purchases(purchase_date);
        CREATE INDEX IF NOT EXISTS idx_purchases_supplier
        ON purchases(supplier_name);
        CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase
        ON purchase_items(purchase_id);
        CREATE INDEX IF NOT EXISTS idx_purchase_items_product
        ON purchase_items(product_id);
        CREATE INDEX IF NOT EXISTS idx_quotations_date
        ON quotations(quotation_date);
        CREATE INDEX IF NOT EXISTS idx_quotations_customer
        ON quotations(customer_name);
        CREATE INDEX IF NOT EXISTS idx_quotation_items_quotation
        ON quotation_items(quotation_id);
    `);

    db.prepare(`
        INSERT INTO invoice_payment_transactions(
            invoice_no, amount, method, paid_at, source
        )
        SELECT
            i.invoice_no,
            ROUND(COALESCE(i.paid_amount,0),2),
            'Legacy / Unspecified',
            NULL,
            'legacy'
        FROM invoices i
        WHERE COALESCE(i.paid_amount,0) > 0
        AND NOT EXISTS(
            SELECT 1
            FROM invoice_payment_transactions p
            WHERE p.invoice_no=i.invoice_no
        )
    `).run();

    const productColumns = db.prepare("PRAGMA table_info(products)").all();
    if(!productColumns.some(column=>column.name==="price_includes_gst")){
        db.exec("ALTER TABLE products ADD COLUMN price_includes_gst INTEGER NOT NULL DEFAULT 0");
    }

    const invoiceItemColumns = db.prepare("PRAGMA table_info(invoice_items)").all();
    if(!invoiceItemColumns.some(column=>column.name==="price_includes_gst")){
        db.exec("ALTER TABLE invoice_items ADD COLUMN price_includes_gst INTEGER NOT NULL DEFAULT 0");
    }
}

module.exports = { applyMigrations };
