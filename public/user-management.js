(function(){
    const notifications = window.BillingNotifications;
    if(!notifications){
        throw new Error("User Management requires the Billing Pro notification component.");
    }

    const addUserButton = document.getElementById("addUserButton");
    const backButton = document.getElementById("backToSettings");
    const userTable = document.getElementById("userTable");
    const dialog = document.getElementById("userDialog");
    const dialogTitle = document.getElementById("userDialogTitle");
    const closeButton = document.getElementById("closeUserDialog");
    const cancelButton = document.getElementById("cancelUserDialog");
    const form = document.getElementById("userForm");
    const usernameInput = document.getElementById("userName");
    const passwordInput = document.getElementById("userPassword");
    const passwordLabel = document.getElementById("userPasswordLabel");
    const passwordHelp = document.getElementById("userPasswordHelp");
    const roleField = document.getElementById("userRoleField");
    const roleSelect = document.getElementById("userRole");
    const saveButton = document.getElementById("saveUserButton");

    let users = [];
    let editingUserId = null;
    let returnFocusElement = null;
    let saving = false;

    function notify(type,message){
        notifications.notify(type,message);
    }

    function getErrorMessage(error,fallback){
        return error && typeof error.message === "string" && error.message
            ? error.message
            : fallback;
    }

    async function readResponse(response,fallback){
        let data;
        try{
            data = await response.json();
        }
        catch(error){
            throw new Error(fallback);
        }

        if(!response.ok || (data && data.success === false)){
            throw new Error(data && data.message ? data.message : fallback);
        }

        return data;
    }

    function appendCell(row,value){
        const cell = document.createElement("td");
        cell.textContent = String(value == null ? "" : value);
        row.appendChild(cell);
    }

    function makeActionButton(label,className,handler){
        const button = document.createElement("button");
        button.type = "button";
        button.className = `btn ${className}`;
        button.textContent = label;
        button.addEventListener("click",handler);
        return button;
    }

    function renderUsers(){
        userTable.replaceChildren();

        users.forEach(user=>{
            const row = document.createElement("tr");
            appendCell(row,user.id);
            appendCell(row,user.username);
            appendCell(row,user.role);

            const editCell = document.createElement("td");
            editCell.appendChild(makeActionButton(
                "Edit",
                "btn-warning",
                ()=>openUserDialog("edit",user)
            ));
            row.appendChild(editCell);

            const deleteCell = document.createElement("td");
            deleteCell.appendChild(makeActionButton(
                "Delete",
                "btn-danger",
                ()=>{ void deleteUser(user.id); }
            ));
            row.appendChild(deleteCell);

            userTable.appendChild(row);
        });
    }

    async function loadUsers(){
        const response = await fetch("/login/users");
        const result = await readResponse(response,"Could not load users.");
        if(!Array.isArray(result)){
            throw new Error("The server returned an invalid user list.");
        }

        users = result;
        renderUsers();
    }

    function openUserDialog(mode,user){
        if(saving){
            return;
        }

        editingUserId = mode === "edit" ? user.id : null;
        returnFocusElement = document.activeElement;
        dialogTitle.textContent = editingUserId === null ? "Add Staff" : "Edit User";
        usernameInput.value = editingUserId === null ? "" : String(user.username || "");
        passwordInput.value = "";
        roleSelect.value = editingUserId === null ? "staff" : user.role;
        roleField.hidden = editingUserId === null;
        passwordLabel.textContent = editingUserId === null ? "Password" : "New Password";
        passwordHelp.textContent = editingUserId === null
            ? "Use at least 8 characters."
            : "Enter a new password with at least 8 characters.";
        saveButton.textContent = editingUserId === null ? "Save" : "Save Changes";
        dialog.hidden = false;
        dialog.setAttribute("aria-hidden","false");
        dialog.classList.add("is-open");
        usernameInput.focus();
    }

    function closeUserDialog(restoreFocus){
        if(dialog.hidden){
            return;
        }

        dialog.classList.remove("is-open");
        dialog.hidden = true;
        dialog.setAttribute("aria-hidden","true");

        if(restoreFocus !== false &&
           returnFocusElement &&
           returnFocusElement.isConnected){
            returnFocusElement.focus();
        }
        returnFocusElement = null;
    }

    function validateForm(){
        const username = usernameInput.value.trim();
        const password = passwordInput.value;

        if(!username){
            notify("error","Enter a username.");
            usernameInput.focus();
            return null;
        }
        if(username.length > 50 || /[<>]/.test(username)){
            notify("error","Enter a valid username with no more than 50 characters.");
            usernameInput.focus();
            return null;
        }

        const duplicate = users.some(user=>
            String(user.username || "").trim().toLowerCase() === username.toLowerCase() &&
            (editingUserId === null || Number(user.id) !== Number(editingUserId))
        );
        if(duplicate){
            notify("error","A user with that username already exists.");
            usernameInput.focus();
            return null;
        }

        if(password.length < 8){
            notify("error","Password must be at least 8 characters.");
            passwordInput.focus();
            return null;
        }

        const role = editingUserId === null ? "staff" : roleSelect.value;
        if(!["admin","staff"].includes(role)){
            notify("error","Select a valid user role.");
            roleSelect.focus();
            return null;
        }

        usernameInput.value = username;
        return {username,password,role};
    }

    async function refreshUsersAfterSave(){
        try{
            await loadUsers();
        }
        catch(error){
            notify("warning",`Saved successfully, but the user list could not be refreshed. ${getErrorMessage(error,"")}`.trim());
        }

        if(addUserButton.isConnected){
            addUserButton.focus();
        }
    }

    async function saveUser(){
        if(saving){
            return;
        }

        const values = validateForm();
        if(!values){
            return;
        }

        const isEditing = editingUserId !== null;
        const url = isEditing ? "/login/update-user" : "/login/add-user";
        const payload = isEditing
            ? {id:editingUserId,...values}
            : values;

        saving = true;
        saveButton.disabled = true;
        form.setAttribute("aria-busy","true");

        try{
            const response = await fetch(url,{
                method:"POST",
                headers:{"Content-Type":"application/json"},
                body:JSON.stringify(payload)
            });
            const result = await readResponse(
                response,
                isEditing ? "Could not update the user." : "Could not add the user."
            );
            if(!result || result.success !== true){
                throw new Error(result && result.message
                    ? result.message
                    : isEditing ? "Could not update the user." : "Could not add the user.");
            }

            closeUserDialog(false);
            notify("success",isEditing ? "User updated successfully." : "Staff added successfully.");
            await refreshUsersAfterSave();
        }
        catch(error){
            notify("error",getErrorMessage(
                error,
                isEditing ? "Could not update the user." : "Could not add the user."
            ));
            if(!dialog.hidden){
                usernameInput.focus();
            }
        }
        finally{
            saving = false;
            saveButton.disabled = false;
            form.removeAttribute("aria-busy");
        }
    }

    async function deleteUser(id){
        const confirmed = await notifications.confirm(
            "Delete this user?",
            {confirmText:"Delete"}
        );
        if(!confirmed){
            return;
        }

        try{
            const response = await fetch(`/login/delete-user/${encodeURIComponent(id)}`,{
                method:"DELETE"
            });
            const result = await readResponse(response,"Could not delete the user.");
            if(!result || result.success !== true){
                throw new Error(result && result.message ? result.message : "Could not delete the user.");
            }

            notify("success","User deleted successfully.");
            await refreshUsersAfterSave();
        }
        catch(error){
            notify("error",getErrorMessage(error,"Could not delete the user."));
        }
    }

    addUserButton.addEventListener("click",()=>openUserDialog("add"));
    backButton.addEventListener("click",()=>window.location.assign("/settings.html"));
    closeButton.addEventListener("click",()=>closeUserDialog(true));
    cancelButton.addEventListener("click",()=>closeUserDialog(true));
    form.addEventListener("submit",event=>{
        event.preventDefault();
        void saveUser();
    });

    document.addEventListener("keydown",event=>{
        if(event.key === "Escape" && !dialog.hidden){
            event.preventDefault();
            event.stopPropagation();
            closeUserDialog(true);
        }
    });

    if(window.localStorage.getItem("role") !== "admin"){
        window.location.replace("/dashboard.html");
        return;
    }

    loadUsers().catch(error=>{
        notify("error",getErrorMessage(error,"Could not load users."));
    });
})();
