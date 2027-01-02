"use strict";
// Everything the page shows. To add a scene, add an entry here.

// Scenes rebuilt as 3D models. `id` is the link (#id), `page` the folder that opens.
const LIVE = {kind: "live", name: "Live physics", line: "Simulated in your browser. Open the gripper, change the friction."};
const REPLAY = {kind: "replay", name: "Replay", line: "Plays the recorded motion, or a simulation saved earlier."};
const REAL2SIM = [
  {title: "Cable transfer", date: "Dec 30, 2026", image: "cable-transfer/focus-cable-transfer-cable.webp", views: [
    {id: "cable-transfer", page: "contact-lab/?at=lift", ...LIVE},
    {id: "cable-transfer-replay", page: "cable-transfer/", ...REPLAY}]},
  {title: "Bit exchange", date: "Dec 26, 2026", image: "bit-exchange/focus-bit-exchange-rack.webp", views: [
    {id: "bit-exchange", page: "bit-exchange/", ...REPLAY}],
    twin: {id: "2026-12-26-3", name: "See it as a Gaussian scan"}}
];

// Recordings in their Gaussian scan. `id` is both the link and the folder with preview.jpg, 2d.mp4, scene.png and motion.json.
const GAUSSIAN = [
  {id: "2026-12-26-3", title: "Bit exchange", date: "Dec 26", length: "1:29", twin: {id: "bit-exchange", name: "See it in Real2Sim"}},
  {id: "2026-12-26-2", title: "Two holders", date: "Dec 26", length: "1:09"},
  {id: "2026-12-26-1", title: "Single bit", date: "Dec 26", length: "0:33"},
  {id: "2026-12-20", title: "Tool sorting", date: "Dec 20", length: "1:01"},
  {id: "2026-12-15", title: "Clamp handoff", date: "Dec 15", length: "1:30"}
];
