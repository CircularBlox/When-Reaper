const link = "https://reaperclone.onrender.com/";

async function fetchAnnouncements() {
  const res = await fetch(link + "announcements", {
    headers: {}
  });

  if(!res.ok){
    return {};
  }

  return await res.json();
}

document.addEventListener("DOMContentLoaded", async() => {
    let announcement = fetchAnnouncements();
    let res = null;
    if (announcement.text) {
        let time = announcement.timestamp;
        const date = time.toDate();
        let finalDate = date.toLocaleDateString("en-US");
          
        res = `
    <div id="announcements">
        <h2>Announcements (${finalDate}) </h2>
        <p><b>${announcement.text}</b></p>
    </div>
     `
    } else {
        res = `<div id="announcements">
        <h2>No Announcements!</h2>
    </div>`
    }
    
    document.getElementById("information").insertAdjacentHTML("afterend", res);
});