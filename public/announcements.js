document.addEventListener("DOMContentLoaded", async() => {
    let res = `
    <div id="announcements">
        <h2>Announcements (2/12/2026) </h2>
        <p><b>We are back! A revamp is now coming to the game.</b></p>
    </div>
     `
    document.getElementById("information").insertAdjacentHTML("afterend", res);
});