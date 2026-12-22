const machineIdField = document.getElementById("machineId");
const machineNotice = document.getElementById("machineNotice");
const activationMessage = document.getElementById("activationMessage");
const activateButton = document.getElementById("activate");
const importButton = document.getElementById("importLicense");
const purchaseButton = document.getElementById("purchasePremium");
const restoreButton = document.getElementById("restoreLicence");

function showMessage(element, message, type) {
    element.textContent = message || "";
    element.className = `status${type ? ` ${type}` : ""}`;
}

async function openBillingAfterActivation(licenseInfo) {
    const message = licenseInfo.licenseType === "Trial"
        ? "Trial activated. Your 7 days start now. Opening Billing Pro..."
        : "Permanent license verified and saved. Opening Billing Pro...";
    showMessage(activationMessage, message, "success");
    activateButton.disabled = true;
    importButton.disabled = true;
    try {
        const result = await window.billingProLicense.openBillingApp();
        if (!result.success) {
            throw new Error(result.message || "Billing Pro could not be opened.");
        }
    }
    catch (error) {
        showMessage(activationMessage, error.message, "error");
        activateButton.disabled = false;
        importButton.disabled = false;
    }
}

async function loadActivationInfo() {
    try {
        const info = await window.billingProLicense.getActivationInfo();
        machineIdField.value = info.machineId;
        machineIdField.placeholder = info.machineId ? "" : "Machine ID unavailable";
        machineNotice.textContent = info.machineIdNotice || "";
        const subtitle = document.getElementById("activationSubtitle");
        if (info.status === "trial-expired") {
            subtitle.textContent = "Trial Expired — enter a Permanent license to continue.";
        }

        else if (info.status === "trial-clock-rollback") {
            subtitle.textContent = "Trial access is locked because the computer clock moved backward.";
        }
        else {
            subtitle.textContent = "Trial or Permanent activation for this computer";
        }
        showMessage(
            document.getElementById("status"),
            info.message,
            info.status && info.status.startsWith("trial-") ? "error" : ""
        );
    }
    catch (error) {
        showMessage(document.getElementById("status"), `Activation screen error: ${error.message}`, "error");
    }
}

async function loadPricing() {
    try {
        const pricing = await window.billingProLicense.getPricing();
        document.getElementById("pricing").textContent =
            `${pricing.licenseType} licence - ₹${(pricing.amount / 100).toFixed(2)} INR`;
    }
    catch (error) {
        document.getElementById("pricing").textContent = "Pricing is unavailable. Check the backend connection.";
    }
}

async function pollPurchase(orderId, email) {
    for (let attempt = 0; attempt < 120; attempt += 1) {
        const result = await window.billingProLicense.checkPurchase(orderId, email);
        if (result.pending) {
            await new Promise(resolve => setTimeout(resolve, 5000));
            continue;
        }
        if (!result.success) {
            throw new Error(result.message || "Payment could not be activated.");
        }
        await openBillingAfterActivation(result);
        return;
    }
    throw new Error("Payment verification is still pending. Reopen Billing Pro and restore the licence.");
}

document.getElementById("copyMachineId").addEventListener("click", async () => {
    if (!machineIdField.value) {
        showMessage(activationMessage, "There is no Machine ID to copy.", "error");
        return;
    }
    try {
        await window.billingProLicense.copyMachineId();
        showMessage(activationMessage, "Machine ID copied. Send it to the Billing Pro seller.", "success");
    }
    catch (error) {
        showMessage(activationMessage, `Could not copy the Machine ID: ${error.message}`, "error");
    }
});

activateButton.addEventListener("click", async () => {
    activateButton.disabled = true;
    showMessage(activationMessage, "Checking your license...", "");

    try {
        const result = await window.billingProLicense.activate(
            document.getElementById("licenseKey").value
        );
        if (!result.success) {
            showMessage(activationMessage, result.message, "error");
            activateButton.disabled = false;
            return;
        }
        await openBillingAfterActivation(result);
    }
    catch (error) {
        showMessage(activationMessage, `Activation failed: ${error.message}`, "error");
        activateButton.disabled = false;
    }
});

importButton.addEventListener("click", async () => {
    importButton.disabled = true;
    showMessage(activationMessage, "Choose your Billing Pro .lic file...", "");
    try {
        const result = await window.billingProLicense.importLicenseFile();
        if (result.canceled) {
            showMessage(activationMessage, "", "");
            importButton.disabled = false;
            return;
        }
        if (!result.success) {
            showMessage(activationMessage, result.message, "error");
            importButton.disabled = false;
            return;
        }
        await openBillingAfterActivation(result);
    }
    catch (error) {
        showMessage(activationMessage, `License file import failed: ${error.message}`, "error");
        importButton.disabled = false;
    }
});

purchaseButton.addEventListener("click", async () => {
    purchaseButton.disabled = true;
    showMessage(document.getElementById("purchaseMessage"), "Creating secure payment order...", "");
    try {
        const email = document.getElementById("purchaseEmail").value.trim();
        const order = await window.billingProLicense.startPurchase(email);
        showMessage(document.getElementById("purchaseMessage"), "Secure checkout opened. Complete payment in your browser.", "success");
        await pollPurchase(order.orderId, order.email);
    }
    catch (error) {
        showMessage(document.getElementById("purchaseMessage"), error.message, "error");
        purchaseButton.disabled = false;
    }
});

restoreButton.addEventListener("click", async () => {
    restoreButton.disabled = true;
    showMessage(document.getElementById("restoreMessage"), "Checking your existing purchase...", "");
    try {
        const email = document.getElementById("restoreEmail").value.trim();
        const paymentId = document.getElementById("paymentId").value.trim();
        const result = await window.billingProLicense.restoreExisting(email, paymentId);
        if (!result.success) {
            throw new Error(result.message || "Licence restore failed.");
        }
        await openBillingAfterActivation(result);
    }
    catch (error) {
        showMessage(document.getElementById("restoreMessage"), error.message, "error");
        restoreButton.disabled = false;
    }
});

loadActivationInfo();
loadPricing();
