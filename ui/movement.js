export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const entering = new WeakMap()
export function appear(el) {
  if (!el?.animate || reduced()) return
  // A model task may hide its progress label before the previous transition
  // ends. Cancelling a native effect never commits styles onto a hidden node.
  entering.get(el)?.cancel()
  if (!el.getClientRects().length) return
  entering.set(
    el,
    el.animate(
      { opacity: [0.35, 1], transform: ['translateY(5px)', 'translateY(0px)'] },
      { duration: 210, easing: 'ease-out' },
    ),
  )
}
