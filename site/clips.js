// The guide's clips load and play only while they're on screen. This file is the site's only script.
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) target.play().catch(() => {});
    else target.pause();
  }
}, { threshold: 0.3 });
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) for (const clip of document.querySelectorAll('.clip.motion')) seen.observe(clip);
