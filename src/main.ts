import Experience from "./Experience/Experience";

const lightsMode = window.location.hash === "#lights";
const canvas = document.getElementById("canvas-3d") as HTMLCanvasElement;
document.body.classList.toggle("lights-mode", lightsMode);
new Experience(canvas, lightsMode);

window.addEventListener("hashchange", () => {
  if ((window.location.hash === "#lights") !== lightsMode)
    window.location.reload();
});
