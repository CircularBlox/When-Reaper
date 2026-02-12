import {checkAuthAndRedirect} from "./authcheck.js";
let user = await checkAuthAndRedirect();
const link = "https://reaperclone.onrender.com/";

async function fetchJSON(path,token){
    const idToken = token
    let res = await fetch(link+path,{
      headers:{
        Authorization: `Bearer ${idToken}`,
      },
    });
    return await res.json();
}

function makeHtml(element){
    const gamediv = document.createElement("div");
    const name = element.name
    gamediv.id = name.substring(4);

    const heading = document.createElement("h3");
    heading.textContent = "Game " + name;
    heading.id = name + "header";

    const desc = document.createElement("p");
    desc.textContent = element.description;
    desc.id = name + "desc";

    const linkgame = document.createElement("a");
    linkgame.href = link + name;
    linkgame.textContent = "Play here";
    linkgame.id = "linkto" + name;

    gamediv.appendChild(heading);
    gamediv.appendChild(desc);
    gamediv.appendChild(linkgame);

    if (element.running) {
        const current = document.getElementById("current");
        current.appendChild(gamediv);
        document.getElementById("defaultcur").style.display = "none";
    } else if (element.winner == "") {
        const upcoming = document.getElementById("upcoming");
        upcoming.appendChild(gamediv);
        document.getElementById("default").style.display = "none";
    }

    if (element.winner != "" && element.winner) {
        const famediv = document.createElement("div");
        famediv.id = "winnerof" + name;

        const linkfame = document.createElement("a");
        linkfame.href = link + name;

        let upperstr = name.charAt(0).toUpperCase() + name.substring(1, 4) + " " + name.slice(4);
        linkfame.textContent = upperstr + " - " + element.winner;
        linkfame.id = "linkto" + name;
        linkfame.href = link + name;

        famediv.appendChild(linkfame)

        const hof = document.getElementById("hof");
        hof.appendChild(famediv);
        document.getElementById("famedefault").style.display = "none";
    }
}

async function getGames(){
    let token = await user.getIdToken();
    let gamedata = await fetchJSON("games",token)
    for (let i = 0; i < gamedata.length; i++) {
        let element = gamedata[i];
        makeHtml(element);
    }
}

getGames();



