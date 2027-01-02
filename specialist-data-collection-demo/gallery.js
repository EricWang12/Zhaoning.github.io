"use strict";
const scene = document.getElementById("scene"), film = document.querySelector("#film video");
const STILLS = 30;   // pictures in a recording's preview.jpg, one above the other

const twinLink = twin => twin ? `<a class="twin" href="#${twin.id}">${twin.name} →</a>` : "";
document.querySelector("#real2sim-scenes .cards").innerHTML = REAL2SIM.map(({title, date, image, views, twin}) => `
  <section class="card">
    <img src="${image}" alt="">
    <h2>${title}</h2><small>${date}</small>
    ${views.map(({id, kind, name, line}) => `<a class="view ${kind}" href="#${id}"><b>${name}</b><span>${line}</span></a>`).join("")}
    ${twinLink(twin)}
  </section>`).join("");
document.querySelector("#gaussian-scenes .cards").innerHTML = GAUSSIAN.map(({id, title, date, length, twin}) => `
  <section class="card">
    <a class="recording" href="#${id}"><i style="background-image:url(${id}/preview.jpg)"></i><time>${length}</time><b>${title}</b><small>${date}</small></a>
    ${twinLink(twin)}
  </section>`).join("");

for (const link of document.querySelectorAll(".recording")) {   // moving over a preview runs through the recording
  const still = k => link.firstChild.style.backgroundPositionY = 100 * k / (STILLS - 1) + "%"; still(12);
  link.onpointermove = e => { const r = link.getBoundingClientRect(); still(Math.min(STILLS - 1, Math.max(0, Math.floor(STILLS * (e.clientX - r.left) / r.width)))); };
  link.onpointerleave = () => still(12);
}

// Every link of the page, by tab. A tab opens where it was left.
const VIEWS = {
  real2sim: REAL2SIM.flatMap(s => s.views.map(v => ({...v, title: s.title}))),
  gaussian: GAUSSIAN.map(r => ({...r, page: `replay.html?r=${r.id}&v=360`, film: `${r.id}/2d.mp4`}))
};
const left = {real2sim: VIEWS.real2sim[0], gaussian: VIEWS.gaussian[0]};
let open;

function show() {
  const hash = location.hash.slice(1), tab = Object.keys(VIEWS).find(t => t === hash || VIEWS[t].some(v => v.id === hash)) ?? "real2sim";
  const view = VIEWS[tab].find(v => v.id === hash) ?? left[tab];
  if (view === open) return;
  open = left[tab] = view;
  document.body.dataset.tab = tab;
  document.body.classList.remove("no-3d");
  scene.title = view.title;
  scene.contentWindow.location.replace(view.page);
  film.pause();
  film.controls = false;
  if (view.film) film.src = view.film; else film.removeAttribute("src");
  for (const link of document.querySelectorAll("nav a:not(.twin)")) {
    if (["#" + tab, "#" + view.id].includes(link.hash)) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  document.querySelector(`.scenes [href="#${view.id}"][aria-current]`).closest(".card").scrollIntoView({block: "nearest", inline: "center"});
}
addEventListener("hashchange", show);
show();

// A browser without WebGL still plays the camera film.
scene.addEventListener("replayerror", () => {
  document.body.classList.add("no-3d");
  film.controls = true;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) film.play().catch(() => {});
});

// The 3D replay keeps the time, the camera film follows it.
(function follow() {
  requestAnimationFrame(follow);
  const replay = scene.contentWindow.replay;
  if (film.controls || !replay || !film.readyState || film.seeking) return;
  const {time, speed, playing} = replay.state(), late = time - film.currentTime;
  const seek = Math.abs(late) > (playing ? .15 : .01);
  if (seek) film.currentTime = time;
  film.playbackRate = playing && !seek ? speed * (1 + late) : speed;
  if (playing && film.paused) film.play().catch(() => {}); else if (!playing && !film.paused) film.pause();
})();
