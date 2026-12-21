(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  document.querySelectorAll(".carousel").forEach((carousel) => {
    const track = carousel.querySelector(".carousel-track");
    const prev = carousel.querySelector(".carousel-prev");
    const next = carousel.querySelector(".carousel-next");

    if (!track || !prev || !next) return;

    const scrollBehavior = () => (reduceMotion.matches ? "auto" : "smooth");

    const updateButtons = () => {
      const maxScroll = track.scrollWidth - track.clientWidth;
      prev.disabled = track.scrollLeft <= 1;
      next.disabled = track.scrollLeft >= maxScroll - 1;
    };

    prev.addEventListener("click", () => {
      track.scrollBy({ left: -track.clientWidth, behavior: scrollBehavior() });
    });

    next.addEventListener("click", () => {
      track.scrollBy({ left: track.clientWidth, behavior: scrollBehavior() });
    });

    track.addEventListener("scroll", updateButtons, { passive: true });
    window.addEventListener("resize", updateButtons);
    window.addEventListener("load", updateButtons);
    updateButtons();
  });
})();
