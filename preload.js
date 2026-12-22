const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("billingProLicense", Object.freeze({
    getActivationInfo: () => ipcRenderer.invoke("billingpro-license:activation-info"),
    activate: licenseKey => ipcRenderer.invoke("billingpro-license:activate", licenseKey),
    importLicenseFile: () => ipcRenderer.invoke("billingpro-license:import-file"),
    openBillingApp: () => ipcRenderer.invoke("billingpro-license:open-app"),
    copyMachineId: () => ipcRenderer.invoke("billingpro-license:copy-machine-id"),
    getPricing: () => ipcRenderer.invoke("billingpro-license:pricing"),
    startPurchase: email => ipcRenderer.invoke("billingpro-license:purchase", email),
    checkPurchase: (orderId, email) => ipcRenderer.invoke("billingpro-license:check-purchase", { orderId, email }),
    restoreExisting: (email, paymentId) => ipcRenderer.invoke("billingpro-license:restore", { email, paymentId })
}));
