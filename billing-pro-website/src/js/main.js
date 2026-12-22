const menuButton = document.querySelector(".menu-toggle");
const navLinks = document.querySelector(".nav-links");

menuButton?.addEventListener("click", () => {
    navLinks.classList.toggle("open");
    menuButton.setAttribute("aria-expanded", navLinks.classList.contains("open"));
});

document.querySelectorAll(".reveal").forEach(element => {
    const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add("visible");
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: .12 });
    observer.observe(element);
});

const modal = document.getElementById("purchaseModal");
const modalStatus = document.getElementById("purchaseStatus");
document.querySelectorAll("[data-buy-premium]").forEach(button => {
    button.addEventListener("click", () => {
        modal?.classList.add("open");
        modal?.setAttribute("aria-hidden", "false");
    });
});

document.querySelectorAll("[data-close-modal]").forEach(button => {
    button.addEventListener("click", () => {
        modal?.classList.remove("open");
        modal?.setAttribute("aria-hidden", "true");
    });
});

document.getElementById("purchaseForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const baseUrl = window.BILLING_PRO_CONFIG?.licensingApiBaseUrl;
    if (!baseUrl) {
        modalStatus.textContent = "Online checkout is not configured yet. Please use the support contact details.";
        return;
    }

    modalStatus.textContent = "Creating secure payment order...";
    try {
        const orderResponse = await fetch(`${baseUrl}/api/create-order`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                amount: 99900,
                currency: "INR",
                receipt: `billingpro-${Date.now()}`
            })
        });
        const order = await orderResponse.json();
        if (!orderResponse.ok) {
            throw new Error(order.message || "Order creation failed.");
        }

        const checkout = new Razorpay({
            key: order.key_id || window.BILLING_PRO_CONFIG.razorpayKeyId,
            amount: order.amount,
            currency: order.currency,
            order_id: order.order_id,
            name: "Billing Pro",
            description: "Billing Pro Premium lifetime license",
            handler: async response => {
                modalStatus.textContent = "Verifying payment...";
                try {
                    const verifyResponse = await fetch(`${baseUrl}/api/verify-payment`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_signature: response.razorpay_signature,
                            customerEmail: document.getElementById("purchaseEmail").value.trim()
                        })
                    });
                    const verification = await verifyResponse.json();
                    if (!verifyResponse.ok || !verification.success) {
                        throw new Error(verification.message || "Payment verification failed.");
                    }
                    modalStatus.textContent =
                        `Payment verified. Open Billing Pro and restore license with payment ID ${verification.payment_id}.`;
                }
                catch (error) {
                    modalStatus.textContent = `Payment verification failed: ${error.message}`;
                }
            },
            modal: {
                ondismiss: () => {
                    modalStatus.textContent = "Payment cancelled.";
                }
            },
            theme: { color: "#155e9a" }
        });
        checkout.on("payment.failed", response => {
            modalStatus.textContent =
                `Payment failed: ${response.error?.description || "Please try again."}`;
        });
        checkout.open();
    }
    catch (error) {
        modalStatus.textContent = `Checkout error: ${error.message}`;
    }
});
