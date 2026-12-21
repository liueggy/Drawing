import { animate } from 'motion/mini'
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export function appear(el) {
  if (el && !reduced() && el.animate)
    animate(
      el,
      { opacity: [0.35, 1], transform: ['translateY(5px)', 'translateY(0px)'] },
      { duration: 0.21, ease: 'easeOut' },
    )
}
