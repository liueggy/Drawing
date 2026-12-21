// Read upward circular rims with descending side walls. An upward boss on the
// same plane is also an inner wire, so check edge adjacency before labelling it.
export function openings(solid, [min]) {
  const candidates = new Map(),
    sideFaces = []
  for (const face of solid.faces) {
    const [a, b] = face.boundingBox.bounds
    if (b[2] - a[2] > 1e-4) {
      sideFaces.push({ face, max: b[2] })
      continue
    }
    if (face.geomType !== 'PLANE' || face.normalAt().toTuple()[2] < 0.99999) continue
    for (const wire of face.innerWires()) {
      const edges = wire.edges
      if (edges.length !== 1 || edges[0].geomType !== 'CIRCLE' || !edges[0].isClosed) continue
      const edge = edges[0]
      const [x, y, z] = edge.boundingBox.center
      const entry = {
        x: +(x - min[0]).toFixed(4),
        y: +(y - min[1]).toFixed(4),
        z: +(z - min[2]).toFixed(4),
        diameter: +(edge.length / Math.PI).toFixed(4),
      }
      const bucket = candidates.get(edge.hashCode) ?? []
      bucket.push({ edge, z, entry })
      candidates.set(edge.hashCode, bucket)
    }
  }
  if (!candidates.size) return []
  const holes = new Map()
  for (const { face, max } of sideFaces) {
    for (const side of face.edges) {
      const rim = candidates
        .get(side.hashCode)
        ?.find((c) => c.edge.isSame(side) && Math.abs(c.z - max) < 1e-4)
      if (!rim) continue
      const { entry } = rim,
        key = [entry.x, entry.y].join()
      if (!holes.has(key) || holes.get(key).z < entry.z) holes.set(key, entry)
    }
  }
  return Array.from(holes.values()).sort((a, b) => a.y - b.y || a.x - b.x)
}
export function holeCSV(holes) {
  return (
    [
      'id,x_mm,y_mm,z_mm,opening_diameter_mm',
      ...holes.map((h, i) => ['H' + (i + 1), h.x, h.y, h.z, h.diameter].join(',')),
    ].join('\r\n') + '\r\n'
  )
}
