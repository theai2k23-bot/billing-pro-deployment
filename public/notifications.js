(function(){
    if(window.BillingNotifications){
        return;
    }

    const typeDetails = {
        success:{title:"Success",icon:"✓",role:"status"},
        error:{title:"Error",icon:"!",role:"alert"},
        warning:{title:"Warning",icon:"!",role:"status"},
        info:{title:"Information",icon:"i",role:"status"}
    };
    const pendingConfirmations = new Map();
    let nextId = 0;

    const stack = document.createElement("section");
    stack.className = "bp-notification-stack";
    stack.setAttribute("aria-label","Notifications");
    stack.setAttribute("aria-live","polite");
    stack.setAttribute("aria-relevant","additions");
    document.body.appendChild(stack);

    function createElement(tag,className,text){
        const element = document.createElement(tag);
        element.className = className;
        if(text !== undefined){
            element.textContent = text;
        }
        return element;
    }

    function makeCard(type,message,confirmation){
        const details = typeDetails[type] || typeDetails.info;
        const card = createElement("article",`bp-notification bp-notification--${type}`);
        card.setAttribute("role",confirmation ? "alertdialog" : details.role);
        const titleId = `bp-notification-title-${++nextId}`;
        const messageId = `bp-notification-message-${nextId}`;
        const title = createElement("strong","bp-notification-title",confirmation ? "Please confirm" : details.title);
        title.id = titleId;
        const body = createElement("p","bp-notification-message",message);
        body.id = messageId;
        card.setAttribute("aria-labelledby",titleId);
        card.setAttribute("aria-describedby",messageId);
        if(confirmation){
            card.setAttribute("aria-modal","false");
        }

        const icon = createElement("span","bp-notification-icon",details.icon);
        icon.setAttribute("aria-hidden","true");
        const copy = createElement("div","bp-notification-copy");
        copy.append(title,body);

        const close = createElement("button","bp-notification-close","×");
        close.type = "button";
        close.setAttribute("aria-label",confirmation ? "Cancel confirmation" : "Dismiss notification");
        close.dataset.notificationClose = "";
        card.append(icon,copy,close);
        return {card,body};
    }

    function removeCard(card,restoreFocus){
        if(card.dataset.removing){
            return;
        }
        card.dataset.removing = "true";
        const shouldRestoreFocus = restoreFocus && card.contains(document.activeElement);
        if(shouldRestoreFocus && restoreFocus.isConnected){
            restoreFocus.focus();
        }
        card.classList.add("is-leaving");
        window.setTimeout(()=>{
            card.remove();
        },200);
    }

    function notify(type,message){
        const normalizedType = Object.prototype.hasOwnProperty.call(typeDetails,type) ? type : "info";
        const {card} = makeCard(normalizedType,String(message == null ? "" : message),false);
        const origin = document.activeElement;
        let timeout = null;
        let remaining = 5000;
        let startedAt;

        function pause(){
            if(timeout !== null){
                window.clearTimeout(timeout);
                timeout = null;
                remaining -= Date.now() - startedAt;
            }
        }

        function resume(){
            if(timeout === null && remaining > 0){
                startedAt = Date.now();
                timeout = window.setTimeout(()=>{
                    timeout = null;
                    removeCard(card,origin);
                },remaining);
            }
        }

        card.addEventListener("mouseenter",pause);
        card.addEventListener("mouseleave",resume);
        card.addEventListener("focusin",pause);
        card.addEventListener("focusout",resume);
        card._dismiss = ()=>{
            if(timeout !== null){
                window.clearTimeout(timeout);
                timeout = null;
            }
            removeCard(card,origin);
        };
        stack.appendChild(card);
        window.requestAnimationFrame(()=>card.classList.add("is-visible"));
        resume();
        return card;
    }

    function confirm(message,options){
        const settings = options || {};
        const {card} = makeCard("warning",String(message == null ? "" : message),true);
        const id = String(++nextId);
        const origin = document.activeElement;
        const actions = createElement("div","bp-notification-actions");
        const cancel = createElement("button","bp-notification-action",
            settings.cancelText || "Cancel");
        const accept = createElement("button","bp-notification-action bp-notification-action--primary",
            settings.confirmText || "Continue");
        cancel.type = accept.type = "button";
        cancel.dataset.confirmResult = "false";
        accept.dataset.confirmResult = "true";
        card.dataset.confirmationId = id;
        actions.append(cancel,accept);
        card.appendChild(actions);

        return new Promise(resolve=>{
            pendingConfirmations.set(id,{card,origin,resolve});
            stack.appendChild(card);
            window.requestAnimationFrame(()=>{
                card.classList.add("is-visible");
                cancel.focus();
            });
        });
    }

    function settleConfirmation(card,result){
        const id = card.dataset.confirmationId;
        const confirmation = pendingConfirmations.get(id);
        if(!confirmation){
            return;
        }
        pendingConfirmations.delete(id);
        const restoreFocus = card.contains(document.activeElement) ? confirmation.origin : null;
        removeCard(card,restoreFocus);
        confirmation.resolve(result);
    }

    stack.addEventListener("click",event=>{
        const button = event.target.closest("button");
        if(!button || !stack.contains(button)){
            return;
        }
        const card = button.closest(".bp-notification");
        if(!card){
            return;
        }
        if(button.hasAttribute("data-notification-close")){
            if(card.dataset.confirmationId){
                settleConfirmation(card,false);
            }
            else{
                card._dismiss();
            }
        }
        else if(button.hasAttribute("data-confirm-result")){
            settleConfirmation(card,button.dataset.confirmResult === "true");
        }
    });

    document.addEventListener("keydown",event=>{
        if(event.key !== "Escape" || pendingConfirmations.size === 0){
            return;
        }
        const latest = Array.from(pendingConfirmations.values()).pop();
        settleConfirmation(latest.card,false);
    });

    window.BillingNotifications = Object.freeze({notify,confirm});
})();
