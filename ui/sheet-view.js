import Panzoom from '@panzoom/panzoom'

// Render the same immutable SVG as the download, isolated from the workspace DOM.
export function viewSheet(host, svg) {
  const image = new Image()
  image.alt = '实体三视图'
  image.draggable = false
  const url = URL.createObjectURL(svg)
  image.src = url
  host.append(image)
  const zoom = Panzoom(image, { minScale: 0.6, maxScale: 12, canvas: true, animate: false })
  host.addEventListener('wheel', zoom.zoomWithWheel, { passive: false })
  return {
    reset: () => zoom.reset({ animate: false }),
    dispose() {
      host.removeEventListener('wheel', zoom.zoomWithWheel)
      zoom.destroy()
      image.remove()
      URL.revokeObjectURL(url)
    },
  }
}
