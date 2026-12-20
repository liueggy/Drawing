// Generate ordinary, inspectable Rust sketch commands. Never write the document here.
export function panelPlan(text, extrude) {
  const [title, ...fields] = text.split(/[,，;；]/)
  const start = title.match(
    /^(?:绘制|创建|生成|画)?(\d+(?:\.\d+)?)[x×*](\d+(?:\.\d+)?)(?:mm|毫米)?(?:的)?安装板$/i,
  )
  if (!start) return
  const [width, height] = start.slice(1).map(Number)
  const options = new Map()
  for (const field of fields) {
    const match = field.match(
      /^(孔径|孔边距|边距|开窗)(\d+(?:\.\d+)?)(?:[x×*](\d+(?:\.\d+)?))?(?:mm|毫米)?$/i,
    )
    if (!match || (match[1] === '开窗') !== !!match[3])
      throw Error('示例参数：孔径 4 mm，边距 8 mm，开窗 54 × 28 mm。')
    const key = match[1].replace('孔边距', '边距')
    if (options.has(key)) throw Error('请只指定一次' + key + '。')
    options.set(key, match.slice(2).map(Number))
  }
  const [diameter] = options.get('孔径') ?? [3.2]
  const [inset] = options.get('边距') ?? [7]
  const [a, b] = options.get('开窗') ?? [0, 0]
  const r = diameter / 2
  const dx = width / 2 - inset,
    dy = height / 2 - inset
  const radius = extrude?.radius ?? 0
  if (
    ![width, height, diameter, inset, a, b, radius].every((n) => Number.isFinite(n) && n <= 100000) ||
    Math.min(width, height) <= 2 * radius ||
    r < 0.01 ||
    Math.min(inset, dx, dy) <= r ||
    (radius > inset && Math.SQRT2 * (radius - inset) + r >= radius)
  )
    throw Error('安装孔超出板面或发生重叠，请检查板宽、孔径、孔心边距和圆角。')
  if (
    options.has('开窗') &&
    (Math.min(a, b) < 0.01 ||
      a >= width ||
      b >= height ||
      Math.hypot(Math.max(0, dx - a / 2), Math.max(0, dy - b / 2)) <= r ||
      (radius > 0 &&
        Math.hypot(Math.max(0, radius - (width - a) / 2), Math.max(0, radius - (height - b) / 2)) >= radius))
  )
    throw Error('开窗与安装孔或外轮廓相交，请缩小窗口。')
  const steps = [{ label: '新建安装板副本', command: { op: 'clear' } }]
  function add(label, entity) {
    steps.push({ label, command: { op: 'add', entity } })
  }
  add('轮廓 ' + width + ' × ' + height + ' mm', {
    kind: 'rect',
    layer: 0,
    x: -width / 2,
    y: -height / 2,
    a: width,
    b: height,
  })
  for (const [x, y] of [
    [-dx, dy],
    [dx, dy],
    [dx, -dy],
    [-dx, -dy],
  ])
    add('安装孔 ' + (steps.length - 1) + ' · Ø' + diameter + ' mm', {
      kind: 'circle',
      layer: 1,
      x,
      y,
      a: r,
      b: 0,
    })
  if (a) add('居中开窗 ' + a + ' × ' + b + ' mm', { kind: 'rect', layer: 1, x: -a / 2, y: -b / 2, a, b })
  const plan = { format: 'drawing.plan/1', title: width + ' × ' + height + ' 安装板', steps }
  return extrude ? { plan, extrude, expectedSize: [width, height, extrude.thickness] } : { plan }
}
