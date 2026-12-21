import { readFileSync } from 'node:fs'

// The board uses the original paths. The theme maps the existing 24-unit
// glyph to GitHub's 98-unit artwork without replacing any interactive nodes.
const logos = JSON.parse(
  readFileSync(new URL('./providers.json', import.meta.url), 'utf8'),
)
export const branding = `
@media (forced-colors: none) {
  [data-slot="sidebar"] button[data-sidebar-row][aria-expanded] > span > svg.lucide-github {
    color: #08872b;
    stroke: none;
    fill: none;
    & > path:first-of-type {
      d: path("${logos.github.layers[0].d}");
      transform: translateY(0.245px) scale(0.244898);
      fill: currentColor;
    }
  }
  .dark [data-slot="sidebar"] button[data-sidebar-row][aria-expanded] > span > svg.lucide-github {
    color: #0fbf3e;
  }

  /* The GitLab silhouette scales with the native slot. Its three brand
     colors meet at the center of the lower facets. No external image URL. */
  @supports (clip-path: shape(from 0% 0%, line to 100% 100%, close)) {
    [data-slot="sidebar"] button[data-sidebar-row][aria-expanded] > span > svg.lucide-gitlab {
      stroke: none;
      fill: none;
      background: conic-gradient(at 50% 70.4%, #e24329 53deg, #fc6d26 53deg 127deg,
        #fca326 127deg 233deg, #fc6d26 233deg 307deg, #e24329 307deg);
      clip-path: shape(from 98.24% 39.98%,
        line to 84.51% 4.17%, curve to 77.74% 4.54% with 83.3% 1.1% / 78.6% 1.3%,
        line to 68.56% 32.62%, line to 31.44% 32.62%, line to 22.26% 4.54%,
        curve to 15.49% 4.17% with 21.4% 1.3% / 16.7% 1.1%,
        line to 1.76% 39.98%, curve to 10.14% 69.14% with -2.28% 50.48% / 1.16% 62.36%,
        line to 47.46% 97.22%, curve to 52.54% 97.22% with 49% 98.37% / 51% 98.37%,
        line to 89.86% 69.14%, curve to 98.24% 39.98% with 98.84% 62.36% / 102.28% 50.48%, close);
    }
  }
}
`
