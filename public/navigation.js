(function(){
    function addStylesheet(href){
        if(document.querySelector(`link[href="${href}"]`)) return;
        const link=document.createElement("link");
        link.rel="stylesheet";
        link.href=href;
        document.head.appendChild(link);
    }

    addStylesheet("/vendor/boxicons/css/boxicons.min.css");
    addStylesheet("/navigation.css");

    function createLink(href,label,icon,active){
        return `<a class="bp-nav-link${active?" is-active":""}" href="${href}"><i class="bx ${icon}"></i><span>${label}</span></a>`;
    }

    function createDropdown(label,icon,items,path){
        const itemActive=items.some(item=>path.endsWith(item.href));
        return `
        <div class="bp-nav-item">
            <button class="bp-nav-dropdown-button${itemActive?" is-active":""}" type="button" aria-expanded="false">
                <i class="bx ${icon}"></i><span>${label}</span>
                <i class="bx bx-chevron-down bp-nav-dropdown-arrow"></i>
            </button>
            <div class="bp-nav-dropdown">
                ${items.map(item=>{
                    const active=path.endsWith(item.href);
                    return `<a class="${active?"is-active":""}" href="${item.href}"><i class="bx ${item.icon}"></i><span>${item.label}</span></a>`;
                }).join("")}
            </div>
        </div>`;
    }

    function initialize(){
        const path=location.pathname;
        const existing=document.querySelector("body>nav, body nav");
        const nav=document.createElement("nav");
        nav.className="bp-navigation";
        nav.setAttribute("aria-label","Primary navigation");
        nav.innerHTML=`
        <div class="bp-nav-shell">
            <a class="bp-nav-brand" href="/dashboard.html"><i class="bx bx-store-alt"></i><span>Billing Pro</span></a>
            <button class="bp-nav-toggle" type="button" aria-expanded="false" aria-label="Toggle navigation">
                <i class="bx bx-menu"></i>
            </button>
            <div class="bp-nav-links">
                ${createLink("/dashboard.html","Dashboard","bx-grid-alt",path.endsWith("/dashboard.html"))}
                ${createDropdown("Sales","bx-line-chart",[ 
                    {href:"/quotation-billing.html",label:"Quotation Billing",icon:"bx-note"},
                    {href:"/index.html",label:"Billing",icon:"bx-receipt"},
                    {href:"/invoices.html",label:"Invoices",icon:"bx-file"},
                    {href:"/customers.html",label:"Customers",icon:"bx-user"}
                ],path)}
                ${createDropdown("Procurement","bx-package",[ 
                    {href:"/products.html",label:"Products",icon:"bx-box"},
                    {href:"/purchasing.html",label:"Purchasing",icon:"bx-cart"}
                ],path)}
                ${createDropdown("Reports","bx-bar-chart-alt-2",[ 
                    {href:"/customer-balances.html",label:"Balances",icon:"bx-wallet"},
                    {href:"/sales-chart.html",label:"Sales Chart",icon:"bx-trending-up"}
                ],path)}
                ${createLink("/settings.html","Settings","bx-cog",path.endsWith("/settings.html"))}
            </div>
        </div>`;

        if(existing){
            existing.replaceWith(nav);
        }
        else{
            const container=document.body;
            container.insertBefore(nav,container.firstChild);
        }

        const shell=nav.querySelector(".bp-nav-shell");
        const toggle=nav.querySelector(".bp-nav-toggle");
        toggle.addEventListener("click",()=>{
            const open=shell.classList.toggle("is-open");
            toggle.setAttribute("aria-expanded",String(open));
        });

        nav.querySelectorAll(".bp-nav-dropdown-button").forEach(button=>{
            button.addEventListener("click",event=>{
                event.stopPropagation();
                const item=button.closest(".bp-nav-item");
                const opening=!item.classList.contains("is-open");
                nav.querySelectorAll(".bp-nav-item").forEach(other=>{
                    other.classList.remove("is-open");
                    const otherButton=other.querySelector(".bp-nav-dropdown-button");
                    if(otherButton) otherButton.setAttribute("aria-expanded","false");
                });
                if(opening){
                    item.classList.add("is-open");
                    button.setAttribute("aria-expanded","true");
                }
            });
        });

        document.addEventListener("click",event=>{
            if(!nav.contains(event.target)){
                nav.querySelectorAll(".bp-nav-item").forEach(item=>item.classList.remove("is-open"));
            }
        });

        document.addEventListener("keydown",event=>{
            if(event.key==="Escape"){
                nav.querySelectorAll(".bp-nav-item").forEach(item=>item.classList.remove("is-open"));
                shell.classList.remove("is-open");
                toggle.setAttribute("aria-expanded","false");
            }
        });
    }

    if(document.readyState==="loading"){
        document.addEventListener("DOMContentLoaded",initialize);
    }
    else{
        initialize();
    }
})();
