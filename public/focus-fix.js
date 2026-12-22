(function(){
    function recoverInputFocus(){
        if(!document.body){
            return;
        }

        document.body.style.transform = "translateZ(0)";
        document.body.offsetHeight;
        document.body.style.transform = "";
    }

    window.recoverBillingInputFocus = recoverInputFocus;

    window.addEventListener("load", () => {
        setTimeout(recoverInputFocus, 50);
        setTimeout(recoverInputFocus, 300);
    });

    window.addEventListener("pageshow", () => {
        setTimeout(recoverInputFocus, 50);
    });
})();
