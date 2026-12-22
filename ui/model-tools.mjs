export const tools = {
  format: 'drawing.model/1',
  title: 'string',
  parts: [
    { id: 'ASCII identifier', name: 'string', color: '#rrggbb', features: 'ordered operations, first add' },
  ],
  instances: [
    {
      part: 'id',
      at: [0, 0, 0],
      axis: 'X|Y|Z',
      angle: 'degrees',
      explode: 'optional [dx,dy,dz] for display',
      explodePath: 'optional equal-interval world offsets [[0,0,0],...], 2–64 waypoints; overrides explode for sequential separation',
    },
  ],
  features:
    'op add|cut|intersect with shape, optional axis angle then at. box size [w,d,h] radius optional, cylinder radius height (both centered XY from z=0), sphere radius centered at origin, slot length width height along X, loft sections [{center:[x,y,z],radius:r} or {center:[x,y,z],size:[w,d]}] in increasing Z with optional ruled boolean, extrude points [[x,y],...] height, revolve points [[radius,z],...] around Z. Do not duplicate closing point. Optional pattern {grid:[nx,ny],pitch:[dx,dy]} or {count,radius} centers around at. Edge finish {op:fillet|chamfer,z,size} all edges on XY plane z. One connected solid per part.',
  actions: ['part(index)', 'edit(part,feature,values)', 'motion(motion)', 'mates(mates)'],
  mates:
    'Optional list of up to 144 {base:0,target:1,axis:"Z",from:"max",to:"min",gap:0}. Zero-based instance ids. Target anchor = base anchor + signed gap in mm along world X/Y/Z. Anchors min|center|max of rotated bounds or origin. Assembly rest position only. Keep one fixed base per axis. mates action replaces entire list.',
  motion:
    'Optional {samples:2..61,tracks:[{index:zero-based instance,axis:X|Y|Z,angle:degrees,pivot:[x,y,z],travel:[dx,dy,dz]}]}. One track per moving instance, rotation about world pivot before translation.',
  limits: '16 parts, 48 instances, 48 features per part, 160 operations total, mm',
}
