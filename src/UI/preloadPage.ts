// Images only referenced from style.scss: the browser fetches them the first time they show
const CSS_IMAGES = [
  "/images/ui/needle.webp",
  "/images/senses/icon-ears.svg",
  "/images/senses/icon-mouth.svg",
  "/images/senses/icon-eyes.svg",
];
// Frames the page is painted with every overlay shown (html.is-preloading in style.scss)
const PAINT_FRAMES = 2;

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

// Everything the page would otherwise do the first time an overlay shows, done behind the
// loading screen:
// - fetch and decode every image of the page (title, banner, screamers...) and the CSS ones;
// - load every declared font (the browser only fetches one once some visible text uses it);
// - paint every overlay once (hands, screamers, banner, screens), so it is rasterized.
// A missing image only warns
export default async function preloadPage(): Promise<void> {
  const images: HTMLImageElement[] = [...document.images];
  for (const src of CSS_IMAGES) {
    const image = new Image();
    image.src = src;
    images.push(image);
  }
  const fonts: Promise<unknown>[] = [];
  document.fonts.forEach((font) => fonts.push(font.load()));
  await Promise.all([
    ...fonts,
    ...images.map((image) =>
      image.decode().catch(() => console.warn(`Could not load ${image.src}`))
    ),
  ]);

  const root = document.documentElement;
  root.classList.add("is-preloading");
  for (let i = 0; i < PAINT_FRAMES; i++) await nextFrame();
  root.classList.remove("is-preloading");
}
