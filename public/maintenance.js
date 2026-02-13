const link = "https://reaperclone.onrender.com/";
document.addEventListener("DOMContentLoaded", async() => {
    const response = await fetch(link + "maintenancedata");
    if (response.ok) {
        const data = await response.json();
        const start = new Date(data.start).toLocaleString();
        const end = new Date(data.end).toLocaleString();
        
        document.getElementById("maintenance-status").innerHTML = `
        <b>Maintenance started at ${start} and ends at ${end}.</b>
        <p>In the meantime, send this website to your friends!</p>
        `;
    }
});
  