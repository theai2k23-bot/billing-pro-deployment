(function(){
    const storageKey = "billingProTheme";

    function applyTheme(theme){
        const isDark = theme === "dark";

        document.documentElement.classList.toggle("dark-mode", isDark);

        if(document.body){
            document.body.classList.toggle("dark-mode", isDark);
        }

        const toggle =
            document.getElementById("darkModeToggle");

        if(toggle){
            toggle.checked = isDark;
        }
    }

    function createSwitch(){
        if(document.getElementById("darkModeControl")){
            return;
        }

        const control =
            document.createElement("label");

        control.id = "darkModeControl";
        control.className = "dark-mode-control";
        control.title = "Dark mode";

        control.innerHTML = `
            <span class="dark-mode-label">Dark</span>
            <input type="checkbox" id="darkModeToggle" aria-label="Dark mode">
            <span class="dark-mode-slider"></span>
        `;

        document.body.appendChild(control);

        document
            .getElementById("darkModeToggle")
            .addEventListener("change", event => {
                const theme =
                    event.target.checked ? "dark" : "light";

                localStorage.setItem(storageKey, theme);
                applyTheme(theme);
            });
    }

    const savedTheme =
        localStorage.getItem(storageKey) || "light";

    applyTheme(savedTheme);

    window.addEventListener("DOMContentLoaded", () => {
        createSwitch();
        applyTheme(localStorage.getItem(storageKey) || "light");
    });
})();
